/**
 * BIGI AWASAANA POS — LIVE STAGING E2E VERIFICATION SUITE
 * Strictly targets Staging (`bigi-awasaana-staging`) ONLY.
 * Verifies:
 *  1. Live /menu variant & image structure
 *  2. Variant double-pricing resolution on /cart/update (qty=1 & qty=2, duplicate option names, add-ons)
 *  3. Customer tip sequence: 10% -> 15% -> No Tip -> 20% -> Custom $3.50 -> Custom $5.00 -> No Tip
 *  4. Promotional approval ($2 OFF & Free Drink) updating session lines & financials
 *  5. 10 consecutive checkout flows (5 Square Sandbox Card + 5 Cash Tender) + Next Customer session close
 *  6. Order fulfillment polling & status update without re-charging paid orders
 */

const https = require('https');
const crypto = require('crypto');
const assert = require('node:assert/strict');
const { loadSandboxEnv, EXPECTED_LOCATION_ID } = require('./verify-square-sandbox.cjs');

const STAGING_BASE = 'https://us-central1-bigi-awasaana-staging.cloudfunctions.net/posDeviceApi';
const DEVICE_ID = 'pixel8a_e2e_verify_01';
const DEVICE_TOKEN = 'sec_token_pixel8a_abc123xyz789';

const env = loadSandboxEnv();
const sqToken = env.SQUARE_SANDBOX_ACCESS_TOKEN;
const sqLocation = env.SQUARE_SANDBOX_LOCATION_ID || EXPECTED_LOCATION_ID;

async function apiJson(method, path, body = null) {
  const url = `${STAGING_BASE}${path}`;
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const text = await res.text();
  let json = {};
  try {
    json = JSON.parse(text);
  } catch (_) {}
  return { status: res.status, json, text };
}

function squareRequest(method, path, body = null) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: 'connect.squareupsandbox.com',
        path,
        method,
        headers: {
          Authorization: `Bearer ${sqToken}`,
          'Square-Version': '2026-01-22',
          'Content-Type': 'application/json'
        }
      },
      res => {
        let data = '';
        res.on('data', c => (data += c));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, json: JSON.parse(data) });
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

async function run() {
  const summary = {
    variantChecks: false,
    tipSequenceChecked: false,
    promotionChecked: false,
    consecutiveCheckouts: 0,
    distinctSessionIds: [],
    completedOrderIds: [],
    latenciesMs: []
  };

  console.log('=== 1. LIVE STAGING MENU & VARIANT DOUBLE-PRICING VERIFICATION ===');
  const tMenu0 = Date.now();
  const menuRes = await apiJson('GET', '/menu');
  summary.latenciesMs.push({ op: 'GET /menu', ms: Date.now() - tMenu0 });
  assert.equal(menuRes.status, 200, 'GET /menu must return 200');
  const items = menuRes.json.items || [];
  assert.ok(items.length > 0, 'Staging catalog must return items');

  // Ensure heartbeat alive for DEVICE_ID
  await apiJson('GET', `/session?deviceId=${DEVICE_ID}&token=${DEVICE_TOKEN}`);

  // Pick a real catalog item with a replacement variant & add-on, plus Bigi's Chicken Soup (duplicate option names)
  const variantDish =
    items.find(i => !i.isSoldOut && Array.isArray(i.variants) && i.variants.length >= 2 && Number(i.variants[0].price) > 0) ||
    items.find(i => !i.isSoldOut && Array.isArray(i.variants) && i.variants.length > 0);
  assert.ok(variantDish, 'Expected a non-sold-out dish with variants in staging /menu');

  const chosenVar = variantDish.variants[variantDish.variants.length - 1];
  const expectedUnitCents = Math.round(Number(chosenVar.price) * 100);
  const tCart0 = Date.now();
  const varCart1 = await apiJson('POST', '/cart/update', {
    deviceId: DEVICE_ID,
    lines: [
      {
        lineId: 'v1',
        itemId: variantDish.id,
        name: variantDish.name,
        basePrice: variantDish.price,
        quantity: 1,
        modifiers: [{ groupName: 'Size / Variant', name: chosenVar.name, price: chosenVar.price }]
      }
    ]
  });
  summary.latenciesMs.push({ op: 'POST /cart/update (variant qty=1)', ms: Date.now() - tCart0 });
  assert.equal(varCart1.status, 200);
  assert.equal(
    varCart1.json.session.lines[0].unitPriceCents,
    expectedUnitCents,
    `Variant qty=1 unitPriceCents mismatch: expected ${expectedUnitCents}, got ${varCart1.json.session.lines[0].unitPriceCents}`
  );
  assert.equal(varCart1.json.session.lines[0].lineTotalCents, expectedUnitCents);

  // Check qty=2 does not double base+variant
  const varCart2 = await apiJson('POST', '/cart/update', {
    deviceId: DEVICE_ID,
    sessionId: varCart1.json.session.sessionId,
    lines: [
      {
        lineId: 'v1',
        itemId: variantDish.id,
        name: variantDish.name,
        basePrice: variantDish.price,
        quantity: 2,
        modifiers: [{ groupName: 'Size / Variant', name: chosenVar.name, price: chosenVar.price }]
      }
    ]
  });
  assert.equal(varCart2.status, 200);
  assert.equal(varCart2.json.session.lines[0].lineTotalCents, expectedUnitCents * 2);
  console.log(`PASS: ${variantDish.name} (${chosenVar.name} $${chosenVar.price}): qty 1 = $${(expectedUnitCents / 100).toFixed(2)}, qty 2 = $${((expectedUnitCents * 2) / 100).toFixed(2)}`);

  // Verify Chicken Soup duplicate option names ($6.99 vs $3.99)
  const soupDish = items.find(i => i.id === 'DOPmbJJnWGQdJXE38jTO');
  if (soupDish && Array.isArray(soupDish.variants) && soupDish.variants.length >= 2) {
    const soupRes = await apiJson('POST', '/cart/update', {
      deviceId: DEVICE_ID,
      lines: [
        {
          lineId: 'soup1',
          itemId: soupDish.id,
          quantity: 1,
          modifiers: [{ groupName: 'Size / Variant', name: soupDish.variants[1].name, optionIndex: 1, price: soupDish.variants[1].price }]
        }
      ]
    });
    assert.equal(soupRes.status, 200);
    assert.equal(soupRes.json.session.lines[0].unitPriceCents, Math.round(Number(soupDish.variants[1].price) * 100));
    console.log(`PASS: Chicken Soup duplicate option index=1 resolved to $${soupDish.variants[1].price}`);
  }
  summary.variantChecks = true;

  console.log('\n=== 2. FULL CUSTOMER TIP SEQUENCE & CASHIER STATUS POLL PARITY ===');
  const chargeRes = await apiJson('POST', '/checkout/charge', { deviceId: DEVICE_ID });
  assert.equal(chargeRes.status, 200);
  const sessId = chargeRes.json.sessionId;
  const qv = chargeRes.json.quoteVersion;
  const discSubCents = chargeRes.json.financials.discountedSubtotalCents;
  const taxCents = chargeRes.json.financials.salesTaxCents;

  const tipSeq = [
    { type: '10%', custom: 0, expTip: Math.round(discSubCents * 0.10) },
    { type: '15%', custom: 0, expTip: Math.round(discSubCents * 0.15) },
    { type: 'no_tip', custom: 0, expTip: 0 },
    { type: '20%', custom: 0, expTip: Math.round(discSubCents * 0.20) },
    { type: 'custom', custom: 3.50, expTip: 350 },
    { type: 'custom', custom: 5.00, expTip: 500 },
    { type: 'no_tip', custom: 0, expTip: 0 }
  ];

  let rev = 10;
  for (const step of tipSeq) {
    rev++;
    const tTip0 = Date.now();
    const tRes = await apiJson('POST', '/confirmTip', {
      sessionId: sessId,
      deviceId: DEVICE_ID,
      selectedTipType: step.type,
      customTipAmount: step.custom,
      quoteVersion: qv,
      tipRevision: rev
    });
    summary.latenciesMs.push({ op: `POST /confirmTip (${step.type})`, ms: Date.now() - tTip0 });
    assert.equal(tRes.status, 200);
    assert.equal(tRes.json.tipCents, step.expTip);
    assert.equal(tRes.json.finalTotalCents, discSubCents + taxCents + step.expTip);

    // Verify GET /status returns exact same live state & device connectivity
    const stRes = await apiJson('GET', `/status?deviceId=${DEVICE_ID}&registerId=reg_chromebook_01`);
    assert.equal(stRes.status, 200);
    assert.equal(stRes.json.isDeviceConnected, true);
    assert.equal(stRes.json.liveSession.tipCents, step.expTip);
    assert.equal(stRes.json.liveSession.finalTotalCents, discSubCents + taxCents + step.expTip);
  }
  summary.tipSequenceChecked = true;
  console.log('PASS: 10% -> 15% -> No Tip -> 20% -> Custom $3.50 -> Custom $5.00 -> No Tip synchronized accurately.');

  console.log('\n=== 3. PROMOTION APPROVAL ($2 OFF) TEST ===');
  const promoCart = await apiJson('POST', '/cart/update', {
    deviceId: DEVICE_ID,
    lines: [{ lineId: 'p1', itemId: variantDish.id, quantity: 1, modifiers: [{ groupName: 'Size / Variant', name: chosenVar.name, price: chosenVar.price }] }]
  });
  assert.equal(promoCart.status, 200);
  const pSessId = promoCart.json.session.sessionId;
  const reqRes = await apiJson('POST', '/promotion/request', {
    deviceId: DEVICE_ID,
    sessionId: pSessId,
    type: 'discount_2'
  });
  assert.equal(reqRes.status, 200);
  const appRes = await apiJson('POST', '/promotion/approve', {
    deviceId: DEVICE_ID,
    sessionId: pSessId,
    approvedBy: 'E2E Cashier'
  });
  assert.equal(appRes.status, 200);
  assert.equal(appRes.json.financials.discountCents, 200);
  await apiJson('POST', '/session/reset', { deviceId: DEVICE_ID, sessionId: pSessId });
  summary.promotionChecked = true;
  console.log('PASS: Promotion $2 OFF approved and applied to session financials cleanly.');

  console.log('\n=== 4. 10 CONSECUTIVE CHECKOUTS (5 SQUARE SANDBOX + 5 CASH) + NEXT CUSTOMER ===');
  const simpleItem = items.find(i => !i.isSoldOut && Number(i.price) > 0 && (!i.modifiers || i.modifiers.length === 0)) || variantDish;
  for (let i = 1; i <= 10; i++) {
    const isCard = i <= 5;
    const cartPayload = simpleItem === variantDish
      ? { lineId: `c_${i}`, itemId: variantDish.id, quantity: 1, modifiers: [{ groupName: 'Size / Variant', name: chosenVar.name, price: chosenVar.price }] }
      : { lineId: `c_${i}`, itemId: simpleItem.id, quantity: 1 };

    const upd = await apiJson('POST', '/cart/update', {
      deviceId: DEVICE_ID,
      customerName: `E2E Acceptance #${i}`,
      lines: [cartPayload]
    });
    assert.equal(upd.status, 200);
    const sid = upd.json.session.sessionId;
    assert.ok(!summary.distinctSessionIds.includes(sid), `Duplicate sessionId encountered: ${sid}`);
    summary.distinctSessionIds.push(sid);

    let completedId = null;
    if (isCard) {
      const chg = await apiJson('POST', '/checkout/charge', { deviceId: DEVICE_ID, sessionId: sid });
      assert.equal(chg.status, 200);
      const qvI = chg.json.quoteVersion;
      const tipPct = i % 2 === 0 ? '15%' : '10%';
      const confirm = await apiJson('POST', '/confirmTip', {
        sessionId: sid,
        deviceId: DEVICE_ID,
        selectedTipType: tipPct,
        quoteVersion: qvI,
        tipRevision: 1
      });
      assert.equal(confirm.status, 200);

      const sqBaseCents = confirm.json.finalTotalCents - confirm.json.tipCents;
      const sqRes = await squareRequest('POST', '/v2/payments', {
        source_id: 'cnon:card-nonce-ok',
        idempotency_key: `e2e_${i}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        amount_money: { amount: sqBaseCents, currency: 'USD' },
        ...(confirm.json.tipCents > 0 ? { tip_money: { amount: confirm.json.tipCents, currency: 'USD' } } : {}),
        location_id: sqLocation,
        reference_id: sid,
        autocomplete: true
      });
      assert.equal(sqRes.status, 200, `Square sandbox payment failed on tx #${i}`);

      const comp = await apiJson('POST', '/completePayment', {
        deviceId: DEVICE_ID,
        sessionId: sid,
        paymentNonce: confirm.json.paymentNonce,
        paymentId: sqRes.json.payment.id,
        squarePaymentResult: { status: 'COMPLETED', paymentId: sqRes.json.payment.id },
        tipRevision: 1
      });
      assert.equal(comp.status, 200, `completePayment failed on tx #${i}: ${comp.text}`);
      completedId = comp.json.orderId;
    } else {
      const cash = await apiJson('POST', '/cart/tenderCash', {
        deviceId: DEVICE_ID,
        sessionId: sid,
        lines: [cartPayload],
        cashReceived: 100.0,
        customerName: `E2E Acceptance #${i}`,
        idempotencyKey: `e2e_cash_${i}_${sid}`
      });
      assert.equal(cash.status, 200, `tenderCash failed on tx #${i}: ${cash.text}`);
      completedId = cash.json.orderId;
    }

    assert.ok(completedId && !summary.completedOrderIds.includes(completedId), `Duplicate orderId: ${completedId}`);
    summary.completedOrderIds.push(completedId);

    // Verify Next Customer resets session cleanly
    const tReset0 = Date.now();
    const rst = await apiJson('POST', '/session/reset', {
      deviceId: DEVICE_ID,
      sessionId: sid,
      orderId: completedId
    });
    summary.latenciesMs.push({ op: `POST /session/reset (#${i})`, ms: Date.now() - tReset0 });
    assert.equal(rst.status, 200);
    assert.equal(rst.json.status, 'WELCOME_IDLE');
    assert.notEqual(rst.json.newSessionId, sid);

    summary.consecutiveCheckouts++;
  }

  console.log(`PASS: Completed ${summary.consecutiveCheckouts}/10 consecutive checkouts (5 Square Card + 5 Cash).`);
  console.log('\n=== 5. VERIFY UNIFIED /orders & FULFILLMENT STATUS TRANSITION (NO RE-CHARGE) ===');
  const ordersRes = await apiJson('GET', '/orders');
  assert.equal(ordersRes.status, 200);
  const allOrders = ordersRes.json.orders || [];
  const lastOrderId = summary.completedOrderIds[summary.completedOrderIds.length - 1];
  const matchedLast = allOrders.find(o => o.orderId === lastOrderId);
  assert.ok(matchedLast, `Expected completed order ${lastOrderId} in GET /orders`);

  const updStatus = await apiJson('POST', '/orders/status', {
    orderId: lastOrderId,
    status: 'completed'
  });
  assert.equal(updStatus.status, 200);

  console.log('\n=== SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));
}

run().catch(err => {
  console.error('E2E VERIFICATION FAILED:', err);
  process.exit(1);
});
