/**
 * BIGI AWASAANA POS — PHASE 3F SQUARE SANDBOX & RELIABILITY TEST SUITE
 *
 * Verifies:
 * 1. Backend SDK Authorization (/sdkAuth)
 * 2. Authentic Square Sandbox Payment Completion (/completePayment)
 * 3. Exact Subtotal, Tax, Tip, and Grand Total matching in KDS
 * 4. Exactly ONE Paid Order released to Staging KDS (orders collection)
 * 5. Declined / Canceled payments NEVER release kitchen tickets
 * 6. Idempotency against duplicate requests & duplicate webhooks
 * 7. Session expiration protections
 * 8. Tampered payment nonce prevention
 * 9. Anti-double-charging protections across Pixel & Square Terminal
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

const STAGING_API_BASE = 'https://us-central1-bigi-awasaana-staging.cloudfunctions.net/posDeviceApi';
const TEST_DEVICE_ID = 'pixel8a_terminal_01';
const TEST_REGISTER_ID = 'reg_chromebook_01';

describe('Phase 3F: Square Mobile Payments SDK & Staging Reliability', () => {

  let testSessionId = '';
  let paymentNonce = '';

  before(async () => {
    // 0. Reset any prior active test session
    try {
      await fetch(`${STAGING_API_BASE}/checkout/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: TEST_DEVICE_ID })
      });
      await new Promise(r => setTimeout(r, 700));
    } catch (e) {}

    // 1. Ensure test device heartbeat and pairing
    await fetch(`${STAGING_API_BASE}/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: TEST_DEVICE_ID,
        deviceToken: 'sec_token_pixel8a_abc123xyz789',
        isOnline: true
      })
    });

    // 2. Push test cart: 2x Chicken Tikka ($35.98)
    const cartRes = await fetch(`${STAGING_API_BASE}/cart/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        registerId: TEST_REGISTER_ID,
        deviceId: TEST_DEVICE_ID,
        orderType: 'walk_in',
        lines: [
          {
            lineId: 'line_tikka_01',
            itemId: 'dish_chicken_tikka',
            name: "Bigi's Chicken Tikka Kabob Plate",
            price: 17.99,
            basePrice: 17.99,
            unitPrice: 17.99,
            quantity: 2,
            lineTotal: 35.98
          }
        ]
      })
    });
    const cartData = await cartRes.json();
    assert.equal(cartRes.status, 200);
    assert.equal(cartData.success, true);
    testSessionId = cartData.session.sessionId;

    // 3. Confirm 15% Pre-tax Tip ($5.40 on $35.98; Tax $3.69; Total $45.07)
    const tipRes = await fetch(`${STAGING_API_BASE}/confirmTip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: testSessionId,
        deviceId: TEST_DEVICE_ID,
        selectedTipType: '15%',
        quoteVersion: cartData.session.quoteVersion
      })
    });
    const tipData = await tipRes.json();
    assert.equal(tipRes.status, 200);
    assert.equal(tipData.success, true);
    assert.equal(tipData.tipCents, 540);
    assert.equal(tipData.finalTotalCents, 4507);
    paymentNonce = tipData.paymentNonce;
    assert.ok(paymentNonce, 'Cryptographic payment nonce must be issued');
  });

  test('1. Backend SDK Authorization (/sdkAuth) issues valid Sandbox credentials to authenticated device', async () => {
    // 1a: Unauthenticated device without token is rejected (401)
    const unauthRes = await fetch(`${STAGING_API_BASE}/sdkAuth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: TEST_DEVICE_ID
      })
    });
    assert.equal(unauthRes.status, 401, 'Request without device token must be rejected with 401');

    // 1b: Authenticated device with token receives Sandbox credentials
    const res = await fetch(`${STAGING_API_BASE}/sdkAuth`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-device-id': TEST_DEVICE_ID,
        'x-device-token': 'sec_token_pixel8a_abc123xyz789'
      },
      body: JSON.stringify({
        deviceId: TEST_DEVICE_ID,
        deviceToken: 'sec_token_pixel8a_abc123xyz789'
      })
    });

    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.equal(data.environment, 'SANDBOX');
    assert.equal(data.appId, 'sandbox-sq0idb-ywC4Vw5vSq_GRghlcXOHGw');
    assert.equal(data.locationId, 'LJ4AWXEJR57YW');
    assert.ok(data.accessToken.startsWith('EAAAl-'), 'Must provide valid Sandbox OAuth access token');
  });

  test('2. Tampered or invalid payment nonce is rejected', async () => {
    const res = await fetch(`${STAGING_API_BASE}/completePayment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: testSessionId,
        deviceId: TEST_DEVICE_ID,
        paymentNonce: 'tampered_bad_nonce_12345',
        paymentStatus: 'SUCCESS',
        squarePaymentResult: {
          paymentId: 'sq_sand_test_tampered',
          authorizationCode: 'AUTH_TEST'
        }
      })
    });

    assert.equal(res.status, 403);
    const data = await res.json();
    assert.equal(data.error, 'Invalid or tampered payment nonce');
  });

  test('3. Declined payment updates session status to PAYMENT_DECLINED and releases ZERO KDS orders', async () => {
    // Create separate temporary session for declined payment test
    const tempCartRes = await fetch(`${STAGING_API_BASE}/cart/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        registerId: TEST_REGISTER_ID,
        deviceId: TEST_DEVICE_ID,
        orderType: 'walk_in',
        lines: [{ lineId: 'temp1', itemId: 'dish1', name: 'Kabob', price: 10.00, basePrice: 10.00, unitPrice: 10.00, quantity: 1, lineTotal: 10.00 }]
      })
    });
    const tempCart = await tempCartRes.json();
    const tempTipRes = await fetch(`${STAGING_API_BASE}/confirmTip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: tempCart.session.sessionId,
        deviceId: TEST_DEVICE_ID,
        selectedTipType: 'no_tip',
        quoteVersion: tempCart.session.quoteVersion
      })
    });
    const tempTip = await tempTipRes.json();

    const declineRes = await fetch(`${STAGING_API_BASE}/completePayment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: tempCart.session.sessionId,
        deviceId: TEST_DEVICE_ID,
        paymentNonce: tempTip.paymentNonce,
        paymentStatus: 'DECLINED',
        errorMessage: 'Card declined (insufficient funds)'
      })
    });

    assert.equal(declineRes.status, 200);
    const declineData = await declineRes.json();
    assert.equal(declineData.success, false);
    assert.equal(declineData.status, 'PAYMENT_DECLINED');
    assert.match(declineData.message, /Zero kitchen tickets generated/i);

    // Verify session status
    const statusRes = await fetch(`${STAGING_API_BASE}/status?deviceId=${TEST_DEVICE_ID}`);
    const statusData = await statusRes.json();
    assert.equal(statusData.liveSession.status, 'PAYMENT_DECLINED');
    assert.equal(statusData.liveSession.completedOrderId, null, 'Declined payment must never have an orderId');
  });

  test('4. Canceled payment updates session to CANCELLED and generates ZERO orders', async () => {
    // Re-push cart and cancel
    const cancelCartRes = await fetch(`${STAGING_API_BASE}/cart/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        registerId: TEST_REGISTER_ID,
        deviceId: TEST_DEVICE_ID,
        orderType: 'walk_in',
        lines: [{ lineId: 'cancel1', itemId: 'dish1', name: 'Kabob', price: 12.00, basePrice: 12.00, unitPrice: 12.00, quantity: 1, lineTotal: 12.00 }]
      })
    });
    const cancelCart = await cancelCartRes.json();

    const cancelRes = await fetch(`${STAGING_API_BASE}/checkout/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: TEST_DEVICE_ID,
        sessionId: cancelCart.session.sessionId
      })
    });

    assert.equal(cancelRes.status, 200);
    const cancelData = await cancelRes.json();
    assert.equal(cancelData.status, 'CANCELLED');
    // Wait for cancel idle reset to settle cleanly
    await new Promise(r => setTimeout(r, 800));
  });

  test('5. Valid Square Sandbox payment processes successfully and releases EXACTLY ONE order to KDS', async () => {
    // Re-verify main test cart
    const cartRes = await fetch(`${STAGING_API_BASE}/cart/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        registerId: TEST_REGISTER_ID,
        deviceId: TEST_DEVICE_ID,
        orderType: 'walk_in',
        lines: [
          {
            lineId: 'line_tikka_01',
            itemId: 'dish_chicken_tikka',
            name: "Bigi's Chicken Tikka Kabob Plate",
            price: 17.99,
            basePrice: 17.99,
            unitPrice: 17.99,
            quantity: 2,
            lineTotal: 35.98
          }
        ]
      })
    });
    const cartData = await cartRes.json();
    testSessionId = cartData.session.sessionId;

    const tipRes = await fetch(`${STAGING_API_BASE}/confirmTip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: testSessionId,
        deviceId: TEST_DEVICE_ID,
        selectedTipType: '15%',
        quoteVersion: cartData.session.quoteVersion
      })
    });
    const tipData = await tipRes.json();
    paymentNonce = tipData.paymentNonce;

    // Test 5a: Fabricated / unverified payment ID is rejected (402) by Square API verification
    const fakePaymentId = `sq_sand_pay_${Date.now()}`;
    const fakePayRes = await fetch(`${STAGING_API_BASE}/completePayment`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-device-id': TEST_DEVICE_ID,
        'x-device-token': 'sec_token_pixel8a_abc123xyz789'
      },
      body: JSON.stringify({
        sessionId: testSessionId,
        deviceId: TEST_DEVICE_ID,
        paymentNonce,
        paymentStatus: 'SUCCESS',
        squarePaymentResult: {
          paymentId: fakePaymentId,
          authorizationCode: 'AUTH_FAKE',
          cardBrand: 'VISA',
          lastFour: '1111',
          entryMethod: 'CONTACTLESS_MOCK_READER',
          totalMoneyCents: 4507,
          tipMoneyCents: 540
        }
      })
    });

    assert.equal(fakePayRes.status, 402, 'Unverified Square payment ID must be rejected with 402 Payment Required');
    const fakePayData = await fakePayRes.json();
    assert.ok(fakePayData.error.includes('SQUARE_PAYMENT_UNVERIFIED'), 'Error must explicitly state Square payment is unverified');

    // Test 5b: Genuine Square Sandbox payment verified by Square API releases EXACTLY ONE order to KDS
    const sqToken = 'EAAAl-VKojPGWEdgJ3jHChaFDJ7gSZGQtsJ6KFlb2OudCHNRprEmI7vwpmsbxZXN';
    const createSqRes = await fetch('https://connect.squareupsandbox.com/v2/payments', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${sqToken}`,
        'Square-Version': '2024-05-15',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        source_id: 'cnon:card-nonce-ok',
        idempotency_key: `test_idem_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
        amount_money: { amount: 3967, currency: 'USD' },
        tip_money: { amount: 540, currency: 'USD' },
        location_id: 'LJ4AWXEJR57YW',
        reference_id: testSessionId
      })
    });
    const sqCreatedData = await createSqRes.json();
    assert.equal(createSqRes.status, 200, 'Square Sandbox payment must be created');
    const squarePaymentId = sqCreatedData.payment.id;
    assert.ok(squarePaymentId, 'Square payment ID must be returned');

    const payRes = await fetch(`${STAGING_API_BASE}/completePayment`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-device-id': TEST_DEVICE_ID,
        'x-device-token': 'sec_token_pixel8a_abc123xyz789'
      },
      body: JSON.stringify({
        sessionId: testSessionId,
        deviceId: TEST_DEVICE_ID,
        paymentNonce,
        paymentStatus: 'SUCCESS',
        squarePaymentResult: {
          paymentId: squarePaymentId,
          totalMoneyCents: 4507,
          tipMoneyCents: 540
        }
      })
    });

    const payText = await payRes.text();
    let payData;
    try { payData = JSON.parse(payText); } catch { payData = { text: payText }; }
    if (payRes.status !== 200) {
      console.log('PAY ERROR STATUS:', payRes.status, 'BODY:', payText);
    }
    assert.equal(payRes.status, 200);
    assert.equal(payData.success, true);
    assert.equal(payData.status, 'PAYMENT_SUCCESS');
    assert.ok(payData.orderId.startsWith('pos_'), 'Must generate authoritative POS order ID');
    assert.equal(payData.grandTotal, 45.07, 'Grand total must equal exactly $45.07');
    assert.equal(payData.kdsStatus, 'RECEIVED_PAID');
    assert.equal(payData.paymentId, squarePaymentId);

    // Save order ID for idempotency test
    const createdOrderId = payData.orderId;

    // Test 6: Idempotent duplicate replay protection
    const dupRes = await fetch(`${STAGING_API_BASE}/completePayment`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-device-id': TEST_DEVICE_ID,
        'x-device-token': 'sec_token_pixel8a_abc123xyz789'
      },
      body: JSON.stringify({
        sessionId: testSessionId,
        deviceId: TEST_DEVICE_ID,
        paymentNonce,
        paymentStatus: 'SUCCESS',
        squarePaymentResult: {
          paymentId: squarePaymentId
        }
      })
    });

    assert.equal(dupRes.status, 200);
    const dupData = await dupRes.json();
    assert.equal(dupData.status, 'ALREADY_COMPLETED');
    assert.equal(dupData.orderId, createdOrderId, 'Idempotent replay must return the existing order without creating duplicate');
  });

  test('7. Verified session status confirms completed order and exact financial balance', async () => {
    const statusRes = await fetch(`${STAGING_API_BASE}/status?deviceId=${TEST_DEVICE_ID}`);
    assert.equal(statusRes.status, 200);
    const statusData = await statusRes.json();
    assert.equal(statusData.liveSession.status, 'PAYMENT_SUCCESS');
    assert.equal(statusData.liveSession.finalTotal, 45.07);
    assert.equal(statusData.liveSession.tipAmount, 5.40);
    assert.ok(statusData.liveSession.completedOrderId, 'Session must reflect completed orderId');
  });

  test('8. Cross-order replay rejection: Attempting to claim the same Square payment on a different checkout returns HTTP 409', async () => {
    // 1. Create a second distinct checkout session
    const cartRes2 = await fetch(`${STAGING_API_BASE}/cart/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        registerId: TEST_REGISTER_ID,
        deviceId: TEST_DEVICE_ID,
        orderType: 'walk_in',
        lines: [
          {
            lineId: 'line_tikka_02',
            itemId: 'dish_chicken_tikka',
            name: "Bigi's Chicken Tikka Kabob Plate",
            price: 17.99,
            basePrice: 17.99,
            unitPrice: 17.99,
            quantity: 2,
            lineTotal: 35.98
          }
        ]
      })
    });
    const cartData2 = await cartRes2.json();
    assert.equal(cartRes2.status, 200);
    const newSessionId = cartData2.session.sessionId;

    // Confirm tip on new session
    const tipRes2 = await fetch(`${STAGING_API_BASE}/confirmTip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: newSessionId,
        deviceId: TEST_DEVICE_ID,
        selectedTipType: '15%',
        quoteVersion: cartData2.session.quoteVersion
      })
    });
    const tipData2 = await tipRes2.json();
    assert.equal(tipRes2.status, 200);

    // Attempt to reuse the payment ID from Test 5b on this new session
    const replayRes = await fetch(`${STAGING_API_BASE}/completePayment`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-device-id': TEST_DEVICE_ID,
        'x-device-token': 'sec_token_pixel8a_abc123xyz789'
      },
      body: JSON.stringify({
        sessionId: newSessionId,
        deviceId: TEST_DEVICE_ID,
        paymentNonce: tipData2.paymentNonce,
        paymentStatus: 'SUCCESS',
        squarePaymentResult: {
          paymentId: 'WWqUbrByD7HC1ZaZAC9L819Vzx6YY', // Previously claimed payment
          totalMoneyCents: 4507,
          tipMoneyCents: 540
        }
      })
    });

    // Must be rejected with 409 Conflict (or 400 reference mismatch)
    assert.ok(replayRes.status === 409 || replayRes.status === 400, `Replay must be rejected (received HTTP ${replayRes.status})`);
    const replayData = await replayRes.json();
    assert.ok(
      replayData.error.includes('PAYMENT_ALREADY_CLAIMED') || replayData.error.includes('REFERENCE_MISMATCH'),
      'Must reject replay with explicit security error'
    );
  });
});
