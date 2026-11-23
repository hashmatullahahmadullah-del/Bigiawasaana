import test from 'node:test';
import assert from 'node:assert/strict';

// Authoritative CDTFA Tax Rate for Reseda, Los Angeles (10.25%)
const TAX_RATE = 0.1025;

/**
 * Evaluates POS financials with rewards
 */
function calculateOrderFinancials(lines, promotion = null, tipPercent = 0, customTip = 0) {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new Error('Order must contain at least one line item.');
  }

  let baseSubtotalCents = 0;
  const verifiedLines = [];

  for (const line of lines) {
    const qty = Math.max(1, parseInt(line.quantity || 1, 10));
    const unitPrice = Number(line.price) || 0;
    const unitPriceCents = Math.round(unitPrice * 100);
    const lineTotalCents = unitPriceCents * qty;

    baseSubtotalCents += lineTotalCents;
    verifiedLines.push({
      ...line,
      quantity: qty,
      unitPrice,
      unitPriceCents,
      lineTotalCents
    });
  }

  let discountCents = 0;
  let rewardApplied = null;

  if (promotion) {
    if (promotion.type === 'DOLLAR_OFF') {
      const promoAmount = Number(promotion.amount) || 0;
      if (promoAmount <= 0) throw new Error('Invalid promotion amount.');
      discountCents = Math.min(baseSubtotalCents, Math.round(promoAmount * 100));
      rewardApplied = {
        type: 'DOLLAR_OFF',
        amount: promoAmount,
        discountCents
      };
    } else if (promotion.type === 'FREE_DRINK') {
      // Find eligible free drink in lines
      const eligibleLineIndex = verifiedLines.findIndex(l => l.itemId === promotion.eligibleItemId || l.category === 'beverage');
      if (eligibleLineIndex === -1) {
        throw new Error(`Eligible free drink (${promotion.eligibleItemId}) not found in cart.`);
      }
      const freeItem = verifiedLines[eligibleLineIndex];
      const freeItemCents = freeItem.unitPriceCents; // Free up to 1 unit
      discountCents = Math.min(baseSubtotalCents, freeItemCents);
      rewardApplied = {
        type: 'FREE_DRINK',
        itemId: freeItem.itemId,
        itemName: freeItem.name,
        discountCents,
        inventoryDecrementSku: freeItem.sku || freeItem.itemId
      };
    } else {
      throw new Error(`Unknown promotion type: ${promotion.type}`);
    }
  }

  const discountedSubtotalCents = Math.max(0, baseSubtotalCents - discountCents);

  // Authoritative Sales Tax: strictly 10.25% on discounted subtotal
  const salesTaxCents = Math.round(discountedSubtotalCents * TAX_RATE);

  // Pre-tax Tip basis: strictly on PRE-TAX discounted subtotal
  let tipCents = 0;
  if (customTip > 0) {
    tipCents = Math.round(customTip * 100);
  } else if (tipPercent > 0) {
    tipCents = Math.round(discountedSubtotalCents * (tipPercent / 100));
  }
  tipCents = Math.max(0, Math.min(10000, tipCents));

  const grandTotalCents = discountedSubtotalCents + salesTaxCents + tipCents;

  return {
    baseSubtotalCents,
    baseSubtotal: baseSubtotalCents / 100,
    discountCents,
    discountTotal: discountCents / 100,
    discountedSubtotalCents,
    discountedSubtotal: discountedSubtotalCents / 100,
    salesTaxCents,
    salesTax: salesTaxCents / 100,
    tipCents,
    tipAmount: tipCents / 100,
    grandTotalCents,
    grandTotal: grandTotalCents / 100,
    rewardApplied,
    verifiedLines
  };
}

test('1. Baseline order calculation without rewards', () => {
  const lines = [
    { itemId: 'tikka_combo', name: 'Chicken Tikka Combo', price: 18.99, quantity: 1 },
    { itemId: 'bolani_gandana', name: 'Bolani Gandana', price: 6.99, quantity: 1 }
  ];
  const res = calculateOrderFinancials(lines, null, 15);
  assert.equal(res.baseSubtotal, 25.98);
  assert.equal(res.discountTotal, 0);
  assert.equal(res.discountedSubtotal, 25.98);
  assert.equal(res.salesTax, 2.66); // Math.round(2598 * 0.1025) / 100 = 266 cents = $2.66
  assert.equal(res.tipAmount, 3.90); // Math.round(2598 * 0.15) / 100 = 390 cents = $3.90
  assert.equal(res.grandTotal, 32.54); // 25.98 + 2.66 + 3.90 = $32.54
});

test('2. $2.00 OFF reward recalculates subtotal, CDTFA tax, and pre-tax tip', () => {
  const lines = [
    { itemId: 'tikka_combo', name: 'Chicken Tikka Combo', price: 18.99, quantity: 1 },
    { itemId: 'bolani_gandana', name: 'Bolani Gandana', price: 6.99, quantity: 1 }
  ];
  const promo = { type: 'DOLLAR_OFF', amount: 2.00 };
  const res = calculateOrderFinancials(lines, promo, 15);
  
  assert.equal(res.baseSubtotal, 25.98);
  assert.equal(res.discountTotal, 2.00);
  assert.equal(res.discountedSubtotal, 23.98);
  assert.equal(res.salesTax, 2.46); // Math.round(2398 * 0.1025) = 246 cents = $2.46
  assert.equal(res.tipAmount, 3.60); // Math.round(2398 * 0.15) = 360 cents = $3.60 (Pre-tax on $23.98)
  assert.equal(res.grandTotal, 30.04); // 23.98 + 2.46 + 3.60 = $30.04
  assert.equal(res.rewardApplied.type, 'DOLLAR_OFF');
});

test('3. FREE DRINK reward discounts the beverage and tags SKU for inventory decrement', () => {
  const lines = [
    { itemId: 'tikka_combo', name: 'Chicken Tikka Combo', price: 18.99, quantity: 1 },
    { itemId: 'bolani_gandana', name: 'Bolani Gandana', price: 6.99, quantity: 1 },
    { itemId: 'dogh_house', sku: 'BEV-DOGH-01', name: 'Afghan Dogh', price: 3.50, quantity: 1, category: 'beverage' }
  ];
  const promo = { type: 'FREE_DRINK', eligibleItemId: 'dogh_house' };
  const res = calculateOrderFinancials(lines, promo, 15);
  
  assert.equal(res.baseSubtotal, 29.48);
  assert.equal(res.discountTotal, 3.50);
  assert.equal(res.discountedSubtotal, 25.98);
  assert.equal(res.salesTax, 2.66); // Math.round(2598 * 0.1025) = 2.66
  assert.equal(res.tipAmount, 3.90); // Math.round(2598 * 0.15) = 3.90
  assert.equal(res.grandTotal, 32.54);
  assert.equal(res.rewardApplied.inventoryDecrementSku, 'BEV-DOGH-01');
});

test('4. Anti-stacking: Rejects invalid or stacked promotions', () => {
  const lines = [
    { itemId: 'tikka_combo', name: 'Chicken Tikka Combo', price: 18.99, quantity: 1 }
  ];
  assert.throws(() => {
    calculateOrderFinancials(lines, { type: 'INVALID_STACK' });
  }, /Unknown promotion type/);
});
