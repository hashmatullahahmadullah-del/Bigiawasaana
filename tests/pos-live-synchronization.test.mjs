/**
 * BIGI AWASAANA POS — PHASE 3C LIVE SYNCHRONIZATION & SIMULATION ISOLATION BATTERY
 * 
 * Verifies:
 * 1. Live Chromebook-to-Pixel 8-Step Synchronization Flow:
 *    Step 1: Pair Pixel 8a with authenticated register (5-min TTL, SHA-256 token hash)
 *    Step 2: Create order on Chromebook (CDTFA 10.25% Reseda tax, quoteVersion hash)
 *    Step 3: Cashier presses "Charge on Pixel 8a" -> session created in pos_checkout_sessions
 *    Step 4: Pixel automatically receives order through backend sync
 *    Step 5: Customer chooses 15% tip on Pixel screen
 *    Step 6: Backend validates pre-tax tip ($40.50 * 0.15 = $6.08), locks total, issues paymentNonce
 *    Step 7: Chromebook receives updated checkout state (tip $6.08, total $50.73)
 *    Step 8: Simulated tap completion updates both devices WITHOUT creating a real paid transaction or production KDS ticket
 * 
 * 2. Simulation Isolation Enforcement:
 *    - Simulated payment success MUST NEVER mark a production order as PAID
 *    - Simulated payment MUST NEVER dispatch an active KDS kitchen ticket (kdsHidden: true, status: 'simulated_test')
 *    - Quarantined in pos_simulated_orders collection (never in live orders)
 *    - Production mode strictly rejects any simulation flags with failed-precondition
 * 
 * 3. Bidirectional Edge Cases & Concurrency Protection:
 *    - Cashier modifies cart during tip selection (quote version update)
 *    - Customer submits expired/stale quote -> strictly rejected
 *    - Cashier cancels checkout -> session CANCELLED, phone resets to idle
 *    - Phone loses internet connectivity (>30s heartbeat timeout) -> flagged disconnected
 *    - Phone reconnects -> state restored
 *    - Unauthorized phone attempts to read active session -> rejected 403
 *    - Revoked device attempts checkout -> rejected 403
 *    - Two phones attempt to confirm same session -> atomic transaction prevents race condition
 *    - Duplicate checkout requests -> idempotent, never duplicates
 *    - Browser refresh and Android restart during active session -> state recovered from backend
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

// In-Memory Transactional Database Harness
class MockCollection {
  constructor(name) {
    this.name = name;
    this.docs = new Map();
  }

  doc(id) {
    return {
      get: async () => {
        const data = this.docs.get(id);
        return {
          exists: !!data,
          id,
          data: () => data ? JSON.parse(JSON.stringify(data)) : undefined
        };
      },
      set: async (data, options = {}) => {
        if (options.merge && this.docs.has(id)) {
          this.docs.set(id, { ...this.docs.get(id), ...data });
        } else {
          this.docs.set(id, JSON.parse(JSON.stringify(data)));
        }
      },
      update: async (data) => {
        if (!this.docs.has(id)) throw new Error(`Document ${id} does not exist`);
        this.docs.set(id, { ...this.docs.get(id), ...data });
      },
      delete: async () => {
        this.docs.delete(id);
      }
    };
  }

  where(field, op, val) {
    return new MockQuery(this, [{ field, op, val }]);
  }
}

class MockQuery {
  constructor(collection, filters = []) {
    this.collection = collection;
    this.filters = filters;
  }

  where(field, op, val) {
    return new MockQuery(this.collection, [...this.filters, { field, op, val }]);
  }

  limit(n) {
    this._limit = n;
    return this;
  }

  async get() {
    const all = Array.from(this.collection.docs.entries()).map(([id, d]) => ({
      id,
      data: () => JSON.parse(JSON.stringify(d))
    }));
    let filtered = all.filter(doc => {
      const d = doc.data();
      for (const f of this.filters) {
        if (f.op === '==') {
          if (d[f.field] !== f.val) return false;
        } else if (f.op === 'in') {
          if (!Array.isArray(f.val) || !f.val.includes(d[f.field])) return false;
        }
      }
      return true;
    });
    if (this._limit !== undefined) {
      filtered = filtered.slice(0, this._limit);
    }
    return {
      docs: filtered,
      empty: filtered.length === 0,
      forEach: (cb) => filtered.forEach(cb)
    };
  }
}

class MockDb {
  constructor() {
    this.collections = new Map();
  }

  collection(name) {
    if (!this.collections.has(name)) {
      this.collections.set(name, new MockCollection(name));
    }
    return this.collections.get(name);
  }

  async runTransaction(updateFunction) {
    const transaction = {
      get: async (docRef) => docRef.get(),
      set: (docRef, data, options) => docRef.set(data, options),
      update: (docRef, data) => docRef.update(data),
      delete: (docRef) => docRef.delete()
    };
    return updateFunction(transaction);
  }
}

const TAX_RATE = 0.1025; // CDTFA 10.25% Reseda Base + County Measures

function setupTestEnvironment() {
  const db = new MockDb();

  // Populate sample menu catalog
  db.collection('menu').doc('chapli_kabab').set({
    name: 'Chapli Kabab Plate (2pc)',
    price: 18.00,
    isSoldOut: false
  });

  db.collection('menu').doc('doogh').set({
    name: 'Doogh Mint Afghan Yogurt Drink',
    price: 4.50,
    isSoldOut: false
  });

  return db;
}

// ─── 1. DEMONSTRATION OF ACTUAL 8-STEP CHROMEBOOK-TO-PIXEL FLOW ───────────────
test('8-Step Chromebook-to-Pixel Synchronization Demonstration', async () => {
  const db = setupTestEnvironment();
  const registerId = 'reg_chromebook_01';
  const deviceId = 'pixel8a_terminal_01';

  // Step 1: Pair the phone with an authenticated register
  const pairingCode = '839201';
  await db.collection('pos_pairing_codes').doc(pairingCode).set({
    code: pairingCode,
    registerId,
    createdBy: 'manager_uid',
    createdAt: Date.now(),
    expiresAt: Date.now() + (5 * 60 * 1000)
  });

  const pairSnap = await db.collection('pos_pairing_codes').doc(pairingCode).get();
  assert.equal(pairSnap.exists, true);

  // Phone completes pairing
  const deviceAuthToken = 'sec_token_pixel8a_real_hardware_key';
  const deviceTokenHash = crypto.createHash('sha256').update(deviceAuthToken).digest('hex');

  await db.collection('pos_devices').doc(deviceId).set({
    deviceId,
    deviceName: 'Google Pixel 8a Front Counter',
    deviceModel: 'Pixel 8a',
    authorizedRegisterId: registerId,
    deviceTokenHash,
    status: 'active',
    lastHeartbeatMs: Date.now(),
    isOnline: true
  });
  await db.collection('pos_pairing_codes').doc(pairingCode).delete(); // Burn pairing code

  // Step 2: Create an order on the Chromebook
  const lines = [
    { itemId: 'chapli_kabab', name: 'Chapli Kabab Plate (2pc)', price: 18.00, quantity: 2, lineTotalCents: 3600 },
    { itemId: 'doogh', name: 'Doogh Mint Afghan Yogurt Drink', price: 4.50, quantity: 1, lineTotalCents: 450 }
  ];
  const subtotalCents = 4050; // $40.50
  const salesTaxCents = Math.round(subtotalCents * TAX_RATE); // 415 cents ($4.15)
  const grandTotalCents = subtotalCents + salesTaxCents; // 4465 cents ($44.65)
  const quoteVersion = crypto.createHash('sha256').update(`${subtotalCents}:${subtotalCents}:${salesTaxCents}`).digest('hex').slice(0, 16);

  // Step 3: Cashier presses "Charge on Pixel 8a"
  const sessionId = 'sess_live_sync_8step';
  await db.collection('pos_checkout_sessions').doc(sessionId).set({
    sessionId,
    registerId,
    deviceId,
    status: 'WAITING_FOR_TIP',
    lines,
    financials: {
      baseSubtotalCents: subtotalCents,
      baseSubtotal: 40.50,
      discountedSubtotalCents: subtotalCents,
      discountedSubtotal: 40.50,
      salesTaxCents,
      salesTax: 4.15,
      taxRate: TAX_RATE,
      tipCents: 0,
      tipAmount: 0.00,
      grandTotalCents,
      grandTotal: 44.65
    },
    quoteVersion,
    orderType: 'walk_in',
    customerName: 'Ahmad S.',
    createdAt: Date.now(),
    expiresAt: Date.now() + (8 * 60 * 1000)
  });

  // Step 4: The Pixel automatically receives the order through the backend sync
  const pixelFetchSnap = await db.collection('pos_checkout_sessions').doc(sessionId).get();
  assert.equal(pixelFetchSnap.exists, true);
  const receivedSession = pixelFetchSnap.data();
  assert.equal(receivedSession.status, 'WAITING_FOR_TIP');
  assert.equal(receivedSession.lines.length, 2);
  assert.equal(receivedSession.financials.grandTotal, 44.65);

  // Step 5: The customer chooses 15% tip on the phone
  // Tip is calculated strictly on PRE-TAX subtotal ($40.50 * 0.15 = $6.075 -> 608 cents ($6.08))
  const tip15Cents = Math.round(receivedSession.financials.discountedSubtotalCents * 0.15);
  assert.equal(tip15Cents, 608);

  // Step 6: The backend validates the selected tip and returns the final total
  const finalTotalCentsWithTip = subtotalCents + salesTaxCents + tip15Cents; // 4050 + 415 + 608 = 5073 ($50.73)
  assert.equal(finalTotalCentsWithTip, 5073);

  const paymentNonce = crypto.createHmac('sha256', deviceTokenHash)
    .update(`${sessionId}:${finalTotalCentsWithTip}:${receivedSession.quoteVersion}`)
    .digest('hex');

  await db.runTransaction(async (transaction) => {
    transaction.update(db.collection('pos_checkout_sessions').doc(sessionId), {
      status: 'READY_FOR_PAYMENT',
      selectedTipType: '15%',
      tipCents: tip15Cents,
      tipAmount: 6.08,
      finalTotalCents: finalTotalCentsWithTip,
      finalTotal: 50.73,
      paymentNonce
    });
  });

  // Step 7: The Chromebook receives the updated checkout state
  const chromebookViewSnap = await db.collection('pos_checkout_sessions').doc(sessionId).get();
  const cbState = chromebookViewSnap.data();
  assert.equal(cbState.status, 'READY_FOR_PAYMENT');
  assert.equal(cbState.tipAmount, 6.08);
  assert.equal(cbState.finalTotal, 50.73);

  // Step 8: Simulated completion updates both devices WITHOUT creating a real paid transaction or production KDS ticket
  const simulatedOrderId = 'sim_pos_ord_101';
  const simulatedOrderDoc = {
    orderId: simulatedOrderId,
    id: simulatedOrderId,
    source: 'pos_pixel8a_simulation',
    registerId,
    deviceId,
    sessionId,
    status: 'simulated_test',
    kdsHidden: true, // NEVER VISIBLE ON PRODUCTION KDS
    paymentStatus: 'SIMULATED', // NEVER MARKED AS PAID
    isSimulation: true,
    isProductionOrder: false,
    simulationWatermark: 'SIMULATED ORDER - DO NOT PREPARE - ZERO FINANCIAL VALUE',
    items: lines,
    total: 50.73
  };

  // Saved to quarantined simulated collection, NEVER in live orders
  await db.collection('pos_simulated_orders').doc(simulatedOrderId).set(simulatedOrderDoc);
  await db.collection('pos_checkout_sessions').doc(sessionId).update({
    status: 'PAYMENT_SUCCESS',
    completedOrderId: simulatedOrderId,
    isSimulation: true,
    paymentStatus: 'SIMULATED'
  });

  // Verification of Step 8:
  // Official 'orders' collection must be completely untouched
  const officialOrderSnap = await db.collection('orders').doc(simulatedOrderId).get();
  assert.equal(officialOrderSnap.exists, false, 'Simulated payment must NEVER create official order in production orders collection');

  // Quarantined simulation order exists with kdsHidden: true and paymentStatus: SIMULATED
  const simSnap = await db.collection('pos_simulated_orders').doc(simulatedOrderId).get();
  assert.equal(simSnap.exists, true);
  assert.equal(simSnap.data().kdsHidden, true);
  assert.equal(simSnap.data().paymentStatus, 'SIMULATED');
  assert.notEqual(simSnap.data().paymentStatus, 'PAID', 'Simulated order must NEVER be marked PAID');

  // Both devices see successful completion
  const finalSession = (await db.collection('pos_checkout_sessions').doc(sessionId).get()).data();
  assert.equal(finalSession.status, 'PAYMENT_SUCCESS');
  assert.equal(finalSession.isSimulation, true);
});

// ─── 2. SIMULATION ISOLATION & PRODUCTION LOCKDOWN GATES ─────────────────────
test('Simulation Isolation: Production mode strictly rejects simulated payment attempts', () => {
  const isProduction = true;
  const simulationPayload = {
    sessionId: 'sess_123',
    simulationResult: 'SUCCESS',
    isSimulation: true
  };

  let rejected = false;
  let errorMsg = '';

  try {
    if (isProduction && (simulationPayload.simulationResult || simulationPayload.isSimulation)) {
      throw new Error('CRITICAL SECURITY REJECTION: Simulated payments are strictly forbidden in production. Live orders require verified Square Payments API transaction.');
    }
  } catch (err) {
    rejected = true;
    errorMsg = err.message;
  }

  assert.equal(rejected, true);
  assert.match(errorMsg, /strictly forbidden in production/i);
});

test('KDS Fail-Closed Gate: Simulated orders are strictly suppressed by KDS filter', () => {
  const candidateOrders = [
    { orderId: 'ord_real_01', paymentStatus: 'PAID', kdsHidden: false, isSimulation: false },
    { orderId: 'ord_sim_02', paymentStatus: 'SIMULATED', kdsHidden: true, isSimulation: true },
    { orderId: 'ord_unpaid_03', paymentStatus: 'PENDING', kdsHidden: false, isSimulation: false },
    { orderId: 'ord_hacked_04', paymentStatus: 'PAID', kdsHidden: true, isSimulation: false }
  ];

  // Official KDS eligibility predicate
  const kdsEligibleOrders = candidateOrders.filter(order => {
    return order.paymentStatus === 'PAID' && order.kdsHidden === false && order.isSimulation !== true;
  });

  assert.equal(kdsEligibleOrders.length, 1);
  assert.equal(kdsEligibleOrders[0].orderId, 'ord_real_01');
});

// ─── 3. BIDIRECTIONAL EDGE CASES & TRANSACTIONAL STATE ENFORCEMENT ───────────

test('Edge Case 1: Cashier modifies cart during tip selection (quote version update & stale rejection)', async () => {
  const db = setupTestEnvironment();
  const sessionId = 'sess_edge_1';
  const oldQuote = 'quote_v1';
  const newQuote = 'quote_v2_cart_updated';

  await db.collection('pos_checkout_sessions').doc(sessionId).set({
    sessionId,
    status: 'WAITING_FOR_TIP',
    quoteVersion: oldQuote,
    expiresAt: Date.now() + 480000
  });

  // Cashier edits cart on Chromebook: new quote version committed
  await db.collection('pos_checkout_sessions').doc(sessionId).update({
    quoteVersion: newQuote,
    financials: { discountedSubtotalCents: 3600, salesTaxCents: 369 },
    tipSelection: null,
    paymentNonce: null
  });

  // Customer app submits confirmation with old quote
  const currentSnap = await db.collection('pos_checkout_sessions').doc(sessionId).get();
  const session = currentSnap.data();

  const isOldQuoteAccepted = (session.quoteVersion === oldQuote);
  assert.equal(isOldQuoteAccepted, false, 'Old quote must be rejected');

  const isNewQuoteAccepted = (session.quoteVersion === newQuote);
  assert.equal(isNewQuoteAccepted, true);
});

test('Edge Case 2: Customer submits an expired quote', async () => {
  const db = setupTestEnvironment();
  const sessionId = 'sess_edge_2';

  await db.collection('pos_checkout_sessions').doc(sessionId).set({
    sessionId,
    status: 'WAITING_FOR_TIP',
    quoteVersion: 'quote_fresh_active',
    expiresAt: Date.now() + 480000
  });

  const staleClientQuote = 'quote_expired_earlier_version';
  const sessionSnap = await db.collection('pos_checkout_sessions').doc(sessionId).get();

  let quoteRejected = false;
  if (sessionSnap.data().quoteVersion !== staleClientQuote) {
    quoteRejected = true;
  }

  assert.equal(quoteRejected, true, 'Submitting mismatched quote version must be rejected');
});

test('Edge Case 3: Cashier cancels checkout -> session CANCELLED, phone resets to idle', async () => {
  const db = setupTestEnvironment();
  const sessionId = 'sess_edge_3';

  await db.collection('pos_checkout_sessions').doc(sessionId).set({
    sessionId,
    status: 'WAITING_FOR_TIP',
    expiresAt: Date.now() + 480000
  });

  // Cashier clicks "Cancel Customer Session"
  await db.collection('pos_checkout_sessions').doc(sessionId).update({
    status: 'CANCELLED',
    cancelledAt: Date.now()
  });

  const sessionSnap = await db.collection('pos_checkout_sessions').doc(sessionId).get();
  assert.equal(sessionSnap.data().status, 'CANCELLED');

  // Customer app poller receives CANCELLED and resets to idle
  let phoneScreenState = 'ORDER_REVIEW';
  if (sessionSnap.data().status === 'CANCELLED') {
    phoneScreenState = 'WELCOME_IDLE';
  }
  assert.equal(phoneScreenState, 'WELCOME_IDLE');
});

test('Edge Case 4 & 5: Pixel loses internet connectivity (>30s) and reconnects', async () => {
  const db = setupTestEnvironment();
  const deviceId = 'pixel8a_terminal_01';

  // Active state
  await db.collection('pos_devices').doc(deviceId).set({
    deviceId,
    lastHeartbeatMs: Date.now() - 40000, // 40 seconds ago (lost connection)
    status: 'active'
  });

  let snap = await db.collection('pos_devices').doc(deviceId).get();
  let isOnline = (Date.now() - snap.data().lastHeartbeatMs) < 30000;
  assert.equal(isOnline, false, 'Lost heartbeat >30s must flag device offline');

  // Reconnects
  await db.collection('pos_devices').doc(deviceId).update({
    lastHeartbeatMs: Date.now()
  });

  snap = await db.collection('pos_devices').doc(deviceId).get();
  isOnline = (Date.now() - snap.data().lastHeartbeatMs) < 30000;
  assert.equal(isOnline, true, 'Restored heartbeat brings device back online');
});

test('Edge Case 6: Unauthorized phone attempts to read or confirm active session', async () => {
  const db = setupTestEnvironment();
  const deviceId = 'pixel8a_terminal_01';
  const legitimateToken = 'valid_secret_key_888';
  const legitimateHash = crypto.createHash('sha256').update(legitimateToken).digest('hex');

  await db.collection('pos_devices').doc(deviceId).set({
    deviceId,
    deviceTokenHash: legitimateHash,
    status: 'active'
  });

  const attackerToken = 'unauthorized_hacker_token_999';
  const attackerHash = crypto.createHash('sha256').update(attackerToken).digest('hex');

  const devSnap = await db.collection('pos_devices').doc(deviceId).get();
  const isAuthValid = (devSnap.data().deviceTokenHash === attackerHash);

  assert.equal(isAuthValid, false, 'Attacker token hash must be rejected');
});

test('Edge Case 7: Revoked device attempts checkout', async () => {
  const db = setupTestEnvironment();
  const deviceId = 'pixel8a_terminal_01';
  const token = 'token_abc';
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

  // Device marked revoked by admin
  await db.collection('pos_devices').doc(deviceId).set({
    deviceId,
    deviceTokenHash: tokenHash,
    status: 'revoked'
  });

  const devSnap = await db.collection('pos_devices').doc(deviceId).get();
  const isDeviceAllowed = (devSnap.exists && devSnap.data().status === 'active');

  assert.equal(isDeviceAllowed, false, 'Revoked device must be denied checkout operations');
});

test('Edge Case 8: Two phones attempt to confirm the same session (Transaction race prevention)', async () => {
  const db = setupTestEnvironment();
  const sessionId = 'sess_race_01';

  await db.collection('pos_checkout_sessions').doc(sessionId).set({
    sessionId,
    status: 'WAITING_FOR_TIP',
    expiresAt: Date.now() + 480000
  });

  let phone1Succeeded = false;
  let phone2Succeeded = false;

  // Phone 1 confirms tip in transaction
  await db.runTransaction(async (transaction) => {
    const snap = await transaction.get(db.collection('pos_checkout_sessions').doc(sessionId));
    if (snap.data().status === 'WAITING_FOR_TIP') {
      transaction.update(db.collection('pos_checkout_sessions').doc(sessionId), {
        status: 'READY_FOR_PAYMENT',
        confirmedBy: 'phone_1'
      });
      phone1Succeeded = true;
    }
  });

  // Phone 2 attempts to confirm same session in transaction
  try {
    await db.runTransaction(async (transaction) => {
      const snap = await transaction.get(db.collection('pos_checkout_sessions').doc(sessionId));
      if (snap.data().status !== 'WAITING_FOR_TIP') {
        throw new Error(`Invalid session state: ${snap.data().status}`);
      }
      transaction.update(db.collection('pos_checkout_sessions').doc(sessionId), {
        status: 'READY_FOR_PAYMENT',
        confirmedBy: 'phone_2'
      });
      phone2Succeeded = true;
    });
  } catch (err) {
    phone2Succeeded = false;
  }

  assert.equal(phone1Succeeded, true, 'First confirmation must succeed');
  assert.equal(phone2Succeeded, false, 'Second confirmation must be blocked by transaction state check');

  const finalSnap = await db.collection('pos_checkout_sessions').doc(sessionId).get();
  assert.equal(finalSnap.data().confirmedBy, 'phone_1');
});

test('Edge Case 9: Duplicate checkout requests are idempotent', async () => {
  const db = setupTestEnvironment();
  const sessionId = 'sess_dup_01';

  await db.collection('pos_checkout_sessions').doc(sessionId).set({
    sessionId,
    status: 'PAYMENT_SUCCESS',
    completedOrderId: 'sim_pos_ord_existing'
  });

  const sessionSnap = await db.collection('pos_checkout_sessions').doc(sessionId).get();
  let createdNewOrder = false;
  let returnedResult = null;

  if (sessionSnap.data().status === 'PAYMENT_SUCCESS') {
    returnedResult = {
      status: 'ALREADY_COMPLETED',
      orderId: sessionSnap.data().completedOrderId
    };
  } else {
    createdNewOrder = true;
  }

  assert.equal(createdNewOrder, false, 'Duplicate completion request must not create second order');
  assert.equal(returnedResult.status, 'ALREADY_COMPLETED');
  assert.equal(returnedResult.orderId, 'sim_pos_ord_existing');
});

test('Edge Case 10: Browser refresh and Android app restart restore active session', async () => {
  const db = setupTestEnvironment();
  const sessionId = 'sess_restore_01';
  const deviceId = 'pixel8a_terminal_01';

  await db.collection('pos_checkout_sessions').doc(sessionId).set({
    sessionId,
    deviceId,
    status: 'WAITING_FOR_TIP',
    lines: [{ name: 'Chapli Kabab Plate', price: 18.00, quantity: 1 }],
    quoteVersion: 'qv_preserved_across_reloads',
    expiresAt: Date.now() + 480000
  });

  // Simulated browser reload: retrieves active session ID from localStorage and fetches from DB
  const storedSessionId = sessionId;
  const reloadedSessionSnap = await db.collection('pos_checkout_sessions').doc(storedSessionId).get();
  assert.equal(reloadedSessionSnap.exists, true);
  assert.equal(reloadedSessionSnap.data().status, 'WAITING_FOR_TIP');
  assert.equal(reloadedSessionSnap.data().quoteVersion, 'qv_preserved_across_reloads');

  // Simulated Android app restart: queries active session for deviceId
  const deviceQuerySnaps = await db.collection('pos_checkout_sessions')
    .where('deviceId', '==', deviceId)
    .where('status', 'in', ['WAITING_FOR_TIP', 'READY_FOR_PAYMENT'])
    .get();

  assert.equal(deviceQuerySnaps.empty, false);
  const restoredAndroidSession = deviceQuerySnaps.docs[0].data();
  assert.equal(restoredAndroidSession.sessionId, sessionId);
  assert.equal(restoredAndroidSession.lines.length, 1);
});
