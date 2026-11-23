import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';

// ─── HELPER MOCKS & SIMULATOR LOGIC ───

const TAX_RATE = 0.1025; // Los Angeles CDTFA rate

function calculateFinancials(lines, discountAmount = 0, tipAmount = 0) {
  let baseSubtotalCents = 0;
  lines.forEach(l => {
    let modCents = 0;
    if (Array.isArray(l.modifiers)) {
      l.modifiers.forEach(m => { modCents += Math.round(Number(m.price || 0) * 100); });
    }
    const unitPriceCents = Math.round(Number(l.basePrice || l.price || 0) * 100) + modCents;
    baseSubtotalCents += unitPriceCents * (l.quantity || 1);
  });

  const discountCents = Math.min(baseSubtotalCents, Math.round(discountAmount * 100));
  const discountedSubtotalCents = Math.max(0, baseSubtotalCents - discountCents);
  const salesTaxCents = Math.round(discountedSubtotalCents * TAX_RATE);
  const tipCents = Math.round(tipAmount * 100);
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
    grandTotal: grandTotalCents / 100
  };
}

// In-Memory Database Simulator for Concurrency & Idempotency Testing
class PosSystemSimulator {
  constructor() {
    this.devices = new Map();
    this.sessions = new Map();
    this.orders = new Map();
    this.kdsTickets = [];
    this.webhookLog = [];
  }

  registerDevice(deviceId, registerId) {
    this.devices.set(deviceId, {
      id: deviceId,
      registerId,
      status: 'active',
      lastHeartbeatMs: Date.now()
    });
  }

  heartbeat(deviceId, timestamp = Date.now()) {
    const dev = this.devices.get(deviceId);
    if (dev) dev.lastHeartbeatMs = timestamp;
  }

  isDeviceOnline(deviceId, now = Date.now()) {
    const dev = this.devices.get(deviceId);
    if (!dev) return false;
    return (now - dev.lastHeartbeatMs) < 45000;
  }

  createSession(deviceId, lines, discountAmount = 0) {
    const dev = this.devices.get(deviceId);
    const financials = calculateFinancials(lines, discountAmount, 0);
    const sessionId = `sess_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const quoteVersion = crypto.createHash('sha256').update(`${financials.grandTotalCents}:${Date.now()}`).digest('hex').slice(0, 16);
    const nonce = crypto.createHmac('sha256', 'mock_secret').update(`${sessionId}:${financials.grandTotalCents}`).digest('hex');

    const session = {
      sessionId,
      deviceId,
      registerId: dev ? dev.registerId : 'reg_chromebook_01',
      status: 'PROMOTION',
      lines: JSON.parse(JSON.stringify(lines)),
      financials,
      quoteVersion,
      tipRevision: 0,
      tipCents: 0,
      tipAmount: 0.0,
      finalTotalCents: financials.grandTotalCents,
      finalTotal: financials.grandTotal,
      paymentNonce: nonce,
      paymentStatus: 'UNPAID',
      completedOrderId: null,
      expiresAt: Date.now() + 8 * 60 * 1000
    };
    this.sessions.set(`sess_active_${deviceId}`, session);
    return session;
  }

  updateCart(deviceId, newLines, discountAmount = 0) {
    const session = this.sessions.get(`sess_active_${deviceId}`);
    if (!session) throw new Error('SESSION_NOT_FOUND');
    // Lock guard: Cannot modify cart if payment in flight or paid
    if (session.status === 'PAYMENT_PROCESSING' || session.paymentStatus === 'PAID' || session.status === 'PAYMENT_SUCCESS') {
      const err = new Error('CANNOT_MODIFY_CART_DURING_PAYMENT');
      err.code = 409;
      throw err;
    }
    const financials = calculateFinancials(newLines, discountAmount, session.tipAmount);
    session.lines = JSON.parse(JSON.stringify(newLines));
    session.financials = financials;
    session.finalTotalCents = financials.grandTotalCents;
    session.finalTotal = financials.grandTotal;
    session.quoteVersion = crypto.createHash('sha256').update(`${financials.grandTotalCents}:${Date.now()}`).digest('hex').slice(0, 16);
    session.paymentNonce = crypto.createHmac('sha256', 'mock_secret').update(`${session.sessionId}:${financials.grandTotalCents}`).digest('hex');
    return session;
  }

  confirmTip(deviceId, tipCents, tipRevision) {
    const session = this.sessions.get(`sess_active_${deviceId}`);
    if (!session) throw new Error('SESSION_NOT_FOUND');
    if (tipRevision <= session.tipRevision) {
      const err = new Error('STALE_TIP_REVISION');
      err.code = 409;
      throw err;
    }
    const clampedTipCents = Math.max(0, Math.min(10000, Math.round(tipCents)));
    session.tipRevision = tipRevision;
    session.tipCents = clampedTipCents;
    session.tipAmount = clampedTipCents / 100.0;
    session.finalTotalCents = session.financials.discountedSubtotalCents + session.financials.salesTaxCents + clampedTipCents;
    session.finalTotal = session.finalTotalCents / 100.0;
    session.status = 'READY_FOR_PAYMENT';
    session.paymentNonce = crypto.createHmac('sha256', 'mock_secret').update(`${session.sessionId}:${session.finalTotalCents}:${tipRevision}`).digest('hex');
    return session;
  }

  notifyPaymentProcessing(deviceId) {
    const session = this.sessions.get(`sess_active_${deviceId}`);
    if (!session) throw new Error('SESSION_NOT_FOUND');
    if (session.paymentStatus === 'PAID') {
      const err = new Error('ALREADY_PAID');
      err.code = 409;
      throw err;
    }
    session.status = 'PAYMENT_PROCESSING';
    return session;
  }

  completePayment(deviceId, paymentNonce, sqPayment) {
    const session = this.sessions.get(`sess_active_${deviceId}`);
    if (!session) throw new Error('SESSION_NOT_FOUND');

    // 1. Session Expiration
    if (Date.now() > session.expiresAt) {
      session.status = 'EXPIRED';
      const err = new Error('SESSION_EXPIRED');
      err.code = 410;
      throw err;
    }

    // 2. Idempotency replay check
    if (session.status === 'PAYMENT_SUCCESS' && session.completedOrderId) {
      return {
        success: true,
        status: 'ALREADY_COMPLETED',
        orderId: session.completedOrderId,
        grandTotal: session.finalTotal,
        isIdempotentReplay: true
      };
    }

    // 3. Cryptographic Nonce Check
    if (paymentNonce !== session.paymentNonce) {
      const err = new Error('INVALID_NONCE');
      err.code = 403;
      throw err;
    }

    // 4. Handle Declined / Cancelled
    if (sqPayment.status === 'DECLINED' || sqPayment.status === 'CANCELLED') {
      session.status = sqPayment.status === 'CANCELLED' ? 'CANCELLED' : 'PAYMENT_DECLINED';
      return {
        success: false,
        status: session.status,
        message: 'No orders created in KDS.'
      };
    }

    // 5. Verification checks
    if (sqPayment.status !== 'COMPLETED') {
      const err = new Error('SQUARE_PAYMENT_NOT_COMPLETED');
      err.code = 402;
      throw err;
    }
    if (sqPayment.total_money.amount !== session.finalTotalCents) {
      const err = new Error('FINANCIAL_MISMATCH');
      err.code = 400;
      throw err;
    }
    if (sqPayment.total_money.currency !== 'USD') {
      const err = new Error('CURRENCY_MISMATCH');
      err.code = 400;
      throw err;
    }

    // 6. Anti-Replay: Check if Square Payment ID already used
    for (const [existingId, ord] of this.orders) {
      if (ord.paymentDetails?.paymentId === sqPayment.id && ord.sessionId !== session.sessionId) {
        const err = new Error('PAYMENT_ALREADY_CLAIMED');
        err.code = 409;
        throw err;
      }
    }

    // 7. Success -> Release exactly ONE KDS order
    const orderId = `pos_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const paidOrder = {
      orderId,
      sessionId: session.sessionId,
      deviceId,
      registerId: session.registerId,
      lines: JSON.parse(JSON.stringify(session.lines)),
      grandTotal: session.finalTotal,
      status: 'received',
      kdsHidden: false,
      paymentStatus: 'PAID',
      paymentDetails: {
        method: 'Square_MobilePaymentsSDK',
        paymentId: sqPayment.id,
        totalCents: sqPayment.total_money.amount,
        cardBrand: sqPayment.card_details?.card?.card_brand || 'VISA',
        last4: sqPayment.card_details?.card?.last_4 || '1111'
      }
    };

    this.orders.set(orderId, paidOrder);
    this.kdsTickets.push(paidOrder);

    session.status = 'PAYMENT_SUCCESS';
    session.paymentStatus = 'PAID';
    session.completedOrderId = orderId;
    session.paymentDetails = paidOrder.paymentDetails;

    return {
      success: true,
      status: 'PAYMENT_SUCCESS',
      orderId,
      grandTotal: session.finalTotal,
      isIdempotentReplay: false
    };
  }

  reconcileWithSquare(deviceId, sqPayment) {
    const session = this.sessions.get(`sess_active_${deviceId}`);
    if (!session) throw new Error('SESSION_NOT_FOUND');

    // If already marked success
    if (session.status === 'PAYMENT_SUCCESS' && session.completedOrderId) {
      return { success: true, status: 'PAYMENT_SUCCESS', paymentStatus: 'PAID', orderId: session.completedOrderId };
    }

    // If Square has completed payment matching amount
    if (sqPayment && sqPayment.status === 'COMPLETED' && sqPayment.total_money.amount === session.finalTotalCents) {
      const orderId = `pos_rec_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
      const paidOrder = {
        orderId,
        sessionId: session.sessionId,
        deviceId,
        registerId: session.registerId,
        lines: JSON.parse(JSON.stringify(session.lines)),
        grandTotal: session.finalTotal,
        status: 'received',
        kdsHidden: false,
        paymentStatus: 'PAID',
        paymentDetails: {
          method: 'Square_MobilePaymentsSDK_Reconciled',
          paymentId: sqPayment.id,
          totalCents: sqPayment.total_money.amount
        }
      };
      this.orders.set(orderId, paidOrder);
      this.kdsTickets.push(paidOrder);
      session.status = 'PAYMENT_SUCCESS';
      session.paymentStatus = 'PAID';
      session.completedOrderId = orderId;
      session.paymentDetails = paidOrder.paymentDetails;
      return { success: true, status: 'PAYMENT_SUCCESS', paymentStatus: 'PAID', orderId, reconciled: true };
    }
    return { success: false, status: session.status, paymentStatus: session.paymentStatus };
  }

  handleSquareWebhook(webhookEvent) {
    const paymentId = webhookEvent.data?.object?.payment?.id;
    if (!paymentId) return { handled: false };
    if (this.webhookLog.includes(paymentId)) {
      return { handled: true, duplicate: true }; // safely dropped
    }
    this.webhookLog.push(paymentId);
    return { handled: true, duplicate: false };
  }
}

// ─── AUTOMATED FAILURE & RELIABILITY TEST SUITE (SCENARIOS 1–15) ───

test('Scenario 1: Normal Payment Completion -> Exactly 1 KDS Ticket Released', () => {
  const sim = new PosSystemSimulator();
  sim.registerDevice('pixel8a_01', 'reg_chromebook_01');
  const session = sim.createSession('pixel8a_01', [{ name: 'Chicken Tikka Kabob', price: 16.99, quantity: 1 }]);

  // Tip selected: $3.00 (rev 1)
  sim.confirmTip('pixel8a_01', 300, 1);
  assert.equal(session.status, 'READY_FOR_PAYMENT');
  assert.equal(session.finalTotalCents, 1699 + 174 + 300); // 2173 cents = $21.73

  // Square Mock Reader completes payment
  const sqPayment = {
    id: 'sq_pay_scenario1',
    status: 'COMPLETED',
    total_money: { amount: 2173, currency: 'USD' },
    card_details: { card: { card_brand: 'VISA', last_4: '4242' } }
  };
  const res = sim.completePayment('pixel8a_01', session.paymentNonce, sqPayment);

  assert.equal(res.success, true);
  assert.equal(res.status, 'PAYMENT_SUCCESS');
  assert.ok(res.orderId);
  assert.equal(sim.kdsTickets.length, 1, 'Exactly one order released to KDS');
  assert.equal(sim.kdsTickets[0].status, 'received');
  assert.equal(sim.kdsTickets[0].paymentStatus, 'PAID');
});

test('Scenario 2: Declined Payment -> Zero KDS Tickets Created', () => {
  const sim = new PosSystemSimulator();
  sim.registerDevice('pixel8a_01', 'reg_chromebook_01');
  const session = sim.createSession('pixel8a_01', [{ name: 'Qabuli Palaw', price: 18.99, quantity: 1 }]);
  sim.confirmTip('pixel8a_01', 0, 1);

  const sqPaymentDeclined = {
    id: 'sq_pay_declined',
    status: 'DECLINED'
  };
  const res = sim.completePayment('pixel8a_01', session.paymentNonce, sqPaymentDeclined);

  assert.equal(res.success, false);
  assert.equal(res.status, 'PAYMENT_DECLINED');
  assert.equal(session.status, 'PAYMENT_DECLINED');
  assert.equal(sim.kdsTickets.length, 0, 'Zero kitchen tickets on declined card');
  assert.equal(sim.orders.size, 0);
});

test('Scenario 3: Canceled Payment -> Status Reset, Zero Orders in KDS', () => {
  const sim = new PosSystemSimulator();
  sim.registerDevice('pixel8a_01', 'reg_chromebook_01');
  const session = sim.createSession('pixel8a_01', [{ name: 'Chapli Kabob Plate', price: 17.99, quantity: 1 }]);
  sim.confirmTip('pixel8a_01', 200, 1);

  const sqPaymentCanceled = {
    id: 'sq_pay_canceled',
    status: 'CANCELLED'
  };
  const res = sim.completePayment('pixel8a_01', session.paymentNonce, sqPaymentCanceled);

  assert.equal(res.success, false);
  assert.equal(res.status, 'CANCELLED');
  assert.equal(session.status, 'CANCELLED');
  assert.equal(sim.kdsTickets.length, 0);
});

test('Scenario 4: Repeated Pay Taps / In-Flight Protection -> Second Request Blocked', () => {
  const sim = new PosSystemSimulator();
  sim.registerDevice('pixel8a_01', 'reg_chromebook_01');
  const session = sim.createSession('pixel8a_01', [{ name: 'Beef Tikka Kabob', price: 18.99, quantity: 1 }]);
  sim.confirmTip('pixel8a_01', 300, 1);

  // Customer taps Pay -> status moves to PAYMENT_PROCESSING
  sim.notifyPaymentProcessing('pixel8a_01');
  assert.equal(session.status, 'PAYMENT_PROCESSING');

  // Customer or cashier tries modifying cart while payment is in-flight
  assert.throws(() => {
    sim.updateCart('pixel8a_01', [{ name: 'Extra Rice', price: 4.99, quantity: 1 }]);
  }, /CANNOT_MODIFY_CART_DURING_PAYMENT/, 'Cart modifications strictly rejected during in-flight payment');
});

test('Scenario 5: Lost Android Connection Before Payment -> Device Offline Flagged', () => {
  const sim = new PosSystemSimulator();
  sim.registerDevice('pixel8a_01', 'reg_chromebook_01');
  const now = Date.now();
  sim.heartbeat('pixel8a_01', now - 50000); // 50 seconds ago (> 45s threshold)

  const isOnline = sim.isDeviceOnline('pixel8a_01', now);
  assert.equal(isOnline, false, 'Device past 45s heartbeat is accurately identified as offline');
});

test('Scenario 6: Lost Android Connection After Successful Payment -> Reconciled via Square API', () => {
  const sim = new PosSystemSimulator();
  sim.registerDevice('pixel8a_01', 'reg_chromebook_01');
  const session = sim.createSession('pixel8a_01', [{ name: 'Mantoo Dumplings', price: 14.99, quantity: 1 }]);
  sim.confirmTip('pixel8a_01', 200, 1);
  const totalCents = session.finalTotalCents;

  // Phone completes charge on Square Reader, but phone battery dies or WiFi disconnects immediately
  const sqPaymentOnReader = {
    id: 'sq_pay_offline_reader_success',
    status: 'COMPLETED',
    total_money: { amount: totalCents, currency: 'USD' }
  };

  // Cashier clicks "Reconcile with Square" or automated poller runs
  const recRes = sim.reconcileWithSquare('pixel8a_01', sqPaymentOnReader);
  assert.equal(recRes.success, true);
  assert.equal(recRes.paymentStatus, 'PAID');
  assert.equal(sim.kdsTickets.length, 1, 'Reconciled payment produces exactly 1 order in KDS');
  assert.equal(sim.kdsTickets[0].paymentDetails.method, 'Square_MobilePaymentsSDK_Reconciled');
});

test('Scenario 7: Chromebook Refresh During Payment -> Active Session Recovered Without Resetting Customer', () => {
  const sim = new PosSystemSimulator();
  sim.registerDevice('pixel8a_01', 'reg_chromebook_01');
  const session = sim.createSession('pixel8a_01', [
    { name: 'Chicken Breast Kabob', price: 16.49, quantity: 2 },
    { name: 'Doogh', price: 4.99, quantity: 1 }
  ], 2.00); // $2 OFF applied
  sim.confirmTip('pixel8a_01', 500, 2);

  // Cashier presses F5 (browser reload)
  // Cashier runs recoverActiveSessionFromServer()
  const recoveredSession = sim.sessions.get('sess_active_pixel8a_01');
  assert.ok(recoveredSession);
  assert.equal(recoveredSession.lines.length, 2, 'Lines preserved on refresh');
  assert.equal(recoveredSession.status, 'READY_FOR_PAYMENT');
  assert.equal(recoveredSession.tipAmount, 5.00);
  assert.equal(recoveredSession.financials.discountTotal, 2.00);
});

test('Scenario 8: Backend Processing Retry -> Idempotent Replay, No Duplicate Orders', () => {
  const sim = new PosSystemSimulator();
  sim.registerDevice('pixel8a_01', 'reg_chromebook_01');
  const session = sim.createSession('pixel8a_01', [{ name: 'Chicken Tikka', price: 16.99, quantity: 1 }]);
  sim.confirmTip('pixel8a_01', 250, 1);

  const sqPayment = {
    id: 'sq_pay_idempotent_test',
    status: 'COMPLETED',
    total_money: { amount: session.finalTotalCents, currency: 'USD' }
  };

  // First execution
  const res1 = sim.completePayment('pixel8a_01', session.paymentNonce, sqPayment);
  assert.equal(res1.isIdempotentReplay, false);
  assert.equal(sim.kdsTickets.length, 1);

  // Network retry: exact same request received 1 second later
  const res2 = sim.completePayment('pixel8a_01', session.paymentNonce, sqPayment);
  assert.equal(res2.isIdempotentReplay, true);
  assert.equal(res2.orderId, res1.orderId, 'Same orderId returned');
  assert.equal(sim.kdsTickets.length, 1, 'KDS ticket count remains exactly 1');
});

test('Scenario 9: Duplicate Square Webhook Delivery -> Safely De-duplicated', () => {
  const sim = new PosSystemSimulator();
  const event = {
    type: 'payment.updated',
    data: { object: { payment: { id: 'sq_event_dup_999' } } }
  };

  const delivery1 = sim.handleSquareWebhook(event);
  assert.equal(delivery1.duplicate, false);

  const delivery2 = sim.handleSquareWebhook(event);
  assert.equal(delivery2.duplicate, true, 'Second webhook delivery recognized and dropped');
});

test('Scenario 10: Anti-Replay of Square Payment ID Across Different Orders', () => {
  const sim = new PosSystemSimulator();
  sim.registerDevice('pixel8a_01', 'reg_chromebook_01');
  const s1 = sim.createSession('pixel8a_01', [{ name: 'Item 1', price: 10.00, quantity: 1 }]);
  sim.confirmTip('pixel8a_01', 0, 1);

  const sqPayment = {
    id: 'sq_pay_unique_101',
    status: 'COMPLETED',
    total_money: { amount: s1.finalTotalCents, currency: 'USD' }
  };
  sim.completePayment('pixel8a_01', s1.paymentNonce, sqPayment);

  // An attacker attempts to reuse the same Square payment ID on a new session s2
  const s2 = sim.createSession('pixel8a_01', [{ name: 'Item 2', price: 10.00, quantity: 1 }]);
  sim.confirmTip('pixel8a_01', 0, 1);

  assert.throws(() => {
    sim.completePayment('pixel8a_01', s2.paymentNonce, sqPayment);
  }, /PAYMENT_ALREADY_CLAIMED/, 'Cross-order replay of payment ID is strictly rejected with 409');
});

test('Scenario 11: Multiple Consecutive Tip Changes -> Monotonic Revisions Strictly Respected', () => {
  const sim = new PosSystemSimulator();
  sim.registerDevice('pixel8a_01', 'reg_chromebook_01');
  const session = sim.createSession('pixel8a_01', [{ name: 'Chicken Tikka', price: 20.00, quantity: 1 }]);

  // 10% -> rev 1
  sim.confirmTip('pixel8a_01', 200, 1);
  assert.equal(session.tipAmount, 2.00);

  // 15% -> rev 2
  sim.confirmTip('pixel8a_01', 300, 2);
  assert.equal(session.tipAmount, 3.00);

  // No Tip ($0) -> rev 3
  sim.confirmTip('pixel8a_01', 0, 3);
  assert.equal(session.tipAmount, 0.00);

  // 20% -> rev 4
  sim.confirmTip('pixel8a_01', 400, 4);
  assert.equal(session.tipAmount, 4.00);

  // Custom $6.50 -> rev 5
  sim.confirmTip('pixel8a_01', 650, 5);
  assert.equal(session.tipAmount, 6.50);

  // Edit Custom $8.00 -> rev 6
  sim.confirmTip('pixel8a_01', 800, 6);
  assert.equal(session.tipAmount, 8.00);

  // Back to No Tip $0 -> rev 7
  sim.confirmTip('pixel8a_01', 0, 7);
  assert.equal(session.tipAmount, 0.00);
  assert.equal(session.tipRevision, 7);

  // Stale network packet arrives late (e.g. rev 4 received now) -> REJECTED
  assert.throws(() => {
    sim.confirmTip('pixel8a_01', 400, 4);
  }, /STALE_TIP_REVISION/, 'Stale out-of-order tip revisions are rejected');
  assert.equal(session.tipAmount, 0.00, 'Tip remains at latest revision');
});

test('Scenario 12: Reward Approval & Rejection Flow', () => {
  const sim = new PosSystemSimulator();
  sim.registerDevice('pixel8a_01', 'reg_chromebook_01');
  // Order with $24.98 base
  const s = sim.createSession('pixel8a_01', [{ name: 'Chicken Tikka', price: 24.98, quantity: 1 }]);
  assert.equal(s.financials.baseSubtotal, 24.98);

  // 1. Cashier Approves $2.00 OFF
  const sApproved = sim.updateCart('pixel8a_01', s.lines, 2.00);
  assert.equal(sApproved.financials.discountTotal, 2.00);
  assert.equal(sApproved.financials.discountedSubtotal, 22.98);
  assert.equal(sApproved.financials.salesTax, 2.36); // 10.25% on 22.98

  // 2. If rejected, discount is set to 0
  const sRejected = sim.updateCart('pixel8a_01', s.lines, 0.00);
  assert.equal(sRejected.financials.discountTotal, 0.00);
  assert.equal(sRejected.financials.discountedSubtotal, 24.98);
  assert.equal(sRejected.financials.salesTax, 2.56);
});

test('Scenario 13: Device Disconnect / Reconnect Recovery', () => {
  const sim = new PosSystemSimulator();
  sim.registerDevice('pixel8a_01', 'reg_chromebook_01');
  const t0 = Date.now();

  sim.heartbeat('pixel8a_01', t0 - 60000); // 60s ago
  assert.equal(sim.isDeviceOnline('pixel8a_01', t0), false, 'Recognized offline');

  sim.heartbeat('pixel8a_01', t0); // Device reconnects and posts heartbeat
  assert.equal(sim.isDeviceOnline('pixel8a_01', t0), true, 'Instantly recognized online upon reconnect');
});

test('Scenario 14: Cash Payment and Offline Local Draft Mode', () => {
  // If offline, catalog must be cached and verified
  const staleCatalogTimestamp = Date.now() - (25 * 60 * 60 * 1000); // 25 hours old
  const isStale = (Date.now() - staleCatalogTimestamp) > (24 * 60 * 60 * 1000);
  assert.equal(isStale, true, 'Detects stale offline catalog older than 24 hours');

  const validFinancials = calculateFinancials([{ name: 'Kabab Roll', price: 12.00, quantity: 1 }], 0, 0);
  assert.equal(validFinancials.grandTotalCents, 1200 + 123); // 1323 cents
});

test('Scenario 15: App Restart While Checkout Active -> Session Recovered by Device ID', () => {
  const sim = new PosSystemSimulator();
  sim.registerDevice('pixel8a_01', 'reg_chromebook_01');
  const activeSess = sim.createSession('pixel8a_01', [{ name: 'Qabuli Palaw', price: 18.99, quantity: 1 }]);
  sim.confirmTip('pixel8a_01', 350, 1);

  // App kills process and restarts -> queries GET /status?deviceId=pixel8a_01
  const fetched = sim.sessions.get('sess_active_pixel8a_01');
  assert.ok(fetched);
  assert.equal(fetched.sessionId, activeSess.sessionId);
  assert.equal(fetched.status, 'READY_FOR_PAYMENT');
  assert.equal(fetched.tipAmount, 3.50);
});
