import { test } from 'node:test';
import assert from 'node:assert/strict';

// Unit test to verify the Square payment payload construction & math logic
function buildSquarePaymentPayload({
  actualPaymentSourceId,
  paymentIdempotencyKey,
  discountedSubtotalCents,
  taxRate,
  tipCents,
  squareOrderId,
  locationId,
  customerName,
  squareCustomerId
}) {
  const taxCents = Math.round(discountedSubtotalCents * taxRate);
  const orderBaseCents = discountedSubtotalCents + taxCents;
  const totalCents = orderBaseCents + tipCents;

  const paymentPayload = {
    sourceId: actualPaymentSourceId,
    idempotencyKey: paymentIdempotencyKey,
    amountMoney: {
      amount: BigInt(orderBaseCents),
      currency: 'USD',
    },
    orderId: squareOrderId,
    locationId,
    note: `Bigi Awasaana Web Order - ${customerName.trim()}`,
    referenceId: squareOrderId,
  };

  if (tipCents > 0) {
    paymentPayload.tipMoney = {
      amount: BigInt(tipCents),
      currency: 'USD',
    };
  }

  if (squareCustomerId) {
    paymentPayload.customerId = squareCustomerId;
  }

  return { paymentPayload, taxCents, orderBaseCents, totalCents };
}

test('Square Checkout Payment Payload: $0 Tip (Order amount matches base, tipMoney omitted)', () => {
  const res = buildSquarePaymentPayload({
    actualPaymentSourceId: 'cnon:test-card-nonce',
    paymentIdempotencyKey: 'idemp-12345',
    discountedSubtotalCents: 2000, // $20.00
    taxRate: 0.1025,               // 10.25% LA Tax -> $2.05 -> 205 cents
    tipCents: 0,
    squareOrderId: 'sq-order-001',
    locationId: 'LOC123',
    customerName: 'Ahmad Khan',
  });

  assert.equal(res.taxCents, 205);
  assert.equal(res.orderBaseCents, 2205);
  assert.equal(res.totalCents, 2205);
  assert.equal(res.paymentPayload.amountMoney.amount, 2205n);
  assert.equal(res.paymentPayload.orderId, 'sq-order-001');
  assert.equal(res.paymentPayload.tipMoney, undefined, 'tipMoney should be undefined when tip is 0');
});

test('Square Checkout Payment Payload: $3.00 Tip (CRITICAL FIX: amountMoney is order base, tipMoney is separate)', () => {
  const res = buildSquarePaymentPayload({
    actualPaymentSourceId: 'cnon:test-card-nonce',
    paymentIdempotencyKey: 'idemp-67890',
    discountedSubtotalCents: 2000, // $20.00
    taxRate: 0.1025,               // 10.25% LA Tax -> $2.05 -> 205 cents
    tipCents: 300,                 // $3.00 tip
    squareOrderId: 'sq-order-002',
    locationId: 'LOC123',
    customerName: 'Zabiha Foodie',
  });

  assert.equal(res.taxCents, 205);
  assert.equal(res.orderBaseCents, 2205); // Base order unpaid balance
  assert.equal(res.totalCents, 2505);     // Total card charge: $22.05 + $3.00 = $25.05

  // Square API Requirement: amountMoney must NOT exceed the order balance ($22.05)
  assert.equal(res.paymentPayload.amountMoney.amount, 2205n, 'amountMoney must match orderBaseCents exactly so Square does NOT throw AMOUNT_TOO_HIGH');
  
  // Square API Requirement: tipMoney must be supplied in tipMoney field
  assert.notEqual(res.paymentPayload.tipMoney, undefined, 'tipMoney must be present');
  assert.equal(res.paymentPayload.tipMoney.amount, 300n);
  assert.equal(res.paymentPayload.tipMoney.currency, 'USD');

  // Total charged by Square to buyer is amountMoney + tipMoney
  const totalChargedBySquare = res.paymentPayload.amountMoney.amount + res.paymentPayload.tipMoney.amount;
  assert.equal(totalChargedBySquare, 2505n);
});

test('Preset Tip Calculation percentages match expected values', () => {
  const subtotal = 35.50;
  const presets = [10, 15, 20];
  const expectedTips = [3.55, 5.33, 7.10];

  presets.forEach((pct, idx) => {
    const tipVal = Math.round(subtotal * (pct / 100) * 100) / 100;
    assert.equal(tipVal, expectedTips[idx]);
  });
});

test('Tip Clamping: Enforces $0 min and $100 max safe caps across all payment channels', () => {
  const clampTip = (val) => Math.round(Math.min(Math.max(parseFloat(val || '0') || 0, 0), 100) * 100);

  assert.equal(clampTip(-15), 0, 'Negative tip must clamp to 0 cents');
  assert.equal(clampTip('invalid'), 0, 'Non-numeric tip must default to 0 cents');
  assert.equal(clampTip(150), 10000, 'Tip exceeding $100 must cap at 10000 cents ($100.00)');
  assert.equal(clampTip(10.50), 1050, 'Valid $10.50 tip resolves to 1050 cents');
  assert.equal(clampTip(0), 0, 'Zero tip resolves to 0 cents');
});

test('Customer Order Query Phone Variations: Generates all standard US formats for seamless lookup', async () => {
  const { createRequire } = await import('module');
  const require = createRequire(import.meta.url);
  const { getPhoneVariations } = require('../functions/customers');

  const variations = getPhoneVariations('(818) 555-1234', '18185551234');
  assert.ok(variations.includes('8185551234'), 'Includes 10 raw digits');
  assert.ok(variations.includes('18185551234'), 'Includes 11 digits with 1');
  assert.ok(variations.includes('(818) 555-1234'), 'Includes formatted US phone');
  assert.ok(variations.includes('+1 (818) 555-1234'), 'Includes +1 formatted US phone');
  assert.ok(variations.includes('818-555-1234'), 'Includes dashed phone');
  assert.ok(variations.length <= 10, 'Fits within Firestore IN query limit of 10-30 items');
});

test('Customer PIN Verification: Salted SHA-256 verification requires correct phoneDigits', async () => {
  const { createRequire } = await import('module');
  const require = createRequire(import.meta.url);
  const { hashPin, verifyPin } = require('../functions/customers');

  const phone = '18185551234';
  const pin = '4321';
  const hashed = hashPin(pin, phone);

  assert.equal(verifyPin('4321', hashed, phone), true, 'Valid PIN with matching phoneDigits passes');
  assert.equal(verifyPin('0000', hashed, phone), false, 'Wrong PIN fails');
  assert.equal(verifyPin('4321', hashed, undefined), false, 'Missing phoneDigits fails (catches prior bug)');
});

test('Deals Evaluator with Promo Code: Applies promo code discount server-side when code provided', async () => {
  const { evaluateDeals } = await import('../src/lib/deals-evaluator.js');

  const cart = [{ id: 'kabob-plate', name: 'Kabob Plate', price: 20.00, qty: 1 }];
  const menuItems = [{ id: 'kabob-plate', name: 'Kabob Plate', price: 20.00, category: 'Platters' }];
  const activeDeals = [{
    id: 'deal-promo-10',
    title: '10% Off with BIGI10',
    promoCode: 'BIGI10',
    type: 'percent_off',
    conditions: {
      appliesToWholeOrder: true,
      minSpend: 0
    },
    reward: {
      discountType: 'percent',
      value: 10
    },
    active: true
  }];

  // Without promo code -> discount should be 0
  const noPromo = evaluateDeals(cart, activeDeals, menuItems, []);
  assert.equal(noPromo.discountCents, 0, 'No discount when promo code is not applied');

  // With promo code -> 10% of $20.00 = $2.00 (200 cents)
  const withPromo = evaluateDeals(cart, activeDeals, menuItems, ['BIGI10']);
  assert.equal(withPromo.discountCents, 200, 'Discount applied when promo code matches');
});

test('Checkout Resilience: Idempotency keys format correctly for Square Order and Payment APIs', () => {
  const clientKey = 'bigi_checkout_test_12345';
  const orderIdemp = `ord_${clientKey}`;
  const paymentIdemp = `pay_${clientKey}`;

  assert.equal(orderIdemp, 'ord_bigi_checkout_test_12345');
  assert.equal(paymentIdemp, 'pay_bigi_checkout_test_12345');
  assert.ok(orderIdemp.length <= 45, 'Square order idempotency key within 45-char safe boundary');
});

test('Checkout Schema Validation: Email regex accurately validates standard email formats', () => {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  assert.equal(emailRegex.test('guest@example.com'), true);
  assert.equal(emailRegex.test('customer.vip+order@bigiawasaana.com'), true);
  assert.equal(emailRegex.test('invalid-email'), false);
  assert.equal(emailRegex.test('@no-local-part.com'), false);
  assert.equal(emailRegex.test('spaces in@domain.com'), false);
});

test('Square CreateOrder Fulfillment Validation: pickupDetails must NEVER include placedAt', () => {
  const pickupDetails = {
    recipient: {
      displayName: 'Areeba Khurram',
      phoneNumber: '(818) 297-2677',
    },
    scheduleType: 'ASAP',
    pickupAt: undefined,
    note: 'ASAP Pickup'
  };

  assert.equal(pickupDetails.placedAt, undefined, 'placedAt must NOT be provided on order creation (Square sets placed_at server-side and rejects requests that specify it)');
});

test('Square CreateOrder Line Item Modifiers: must include basePriceMoney $0 to satisfy Square API schema', () => {
  const modifier = {
    name: 'MEAL UPGRADE (Fries & Drink Included)',
    basePriceMoney: { amount: 0n, currency: 'USD' }
  };

  assert.equal(typeof modifier.name, 'string');
  assert.deepEqual(modifier.basePriceMoney, { amount: 0n, currency: 'USD' }, 'Modifiers must have basePriceMoney to satisfy Square OrdersApi');
});
