import { test, before, beforeEach, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds
} from '@firebase/rules-unit-testing';

// Mock implementation of verifyKdsPin server-side logic matching functions/auth.js
class MockAuthService {
  constructor(storedPin) {
    this.storedPin = storedPin;
    this.failedAttempts = new Map();
    this.MAX_ATTEMPTS = 5;
    this.LOCKOUT_MS = 15 * 60 * 1000;
  }

  verifyPin(pin, callerIp, authUid) {
    const record = this.failedAttempts.get(callerIp);
    if (record && record.lockedUntil && Date.now() < record.lockedUntil) {
      return { status: 429, error: 'Too many failed attempts. Please wait 15 minutes.' };
    }

    if (!pin || typeof pin !== 'string') {
      return { status: 400, error: 'Missing or invalid PIN.' };
    }

    const bufA = Buffer.from(String(pin));
    const bufB = Buffer.from(String(this.storedPin));
    const isMatch = bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);

    if (isMatch) {
      this.failedAttempts.delete(callerIp);
      return {
        status: 200,
        success: true,
        claims: authUid ? { kds: true } : null
      };
    } else {
      const rec = this.failedAttempts.get(callerIp) || { count: 0, lockedUntil: null };
      rec.count += 1;
      if (rec.count >= this.MAX_ATTEMPTS) {
        rec.lockedUntil = Date.now() + this.LOCKOUT_MS;
      }
      this.failedAttempts.set(callerIp, rec);
      return { status: 200, success: false, remainingAttempts: Math.max(0, this.MAX_ATTEMPTS - rec.count) };
    }
  }
}

describe('KDS Complete Authentication and Authorization Lifecycle', () => {
  let testEnv;
  const PROJECT_ID = 'bigi-kds-lifecycle';
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  const STORED_KDS_PIN = '749201';
  const authService = new MockAuthService(STORED_KDS_PIN);

  async function seedTestOrder() {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('settings').doc('kds').set({
        pin: STORED_KDS_PIN,
        updatedAt: new Date().toISOString()
      });
      await db.collection('orders').doc('order_test_kds_1').set({
        orderNumber: 'BA-2026-9001',
        status: 'pending',
        kdsHidden: false,
        total: 45.50,
        customerName: 'Ahmad Khan',
        customerPhone: '+18185550199',
        customerEmail: 'ahmad@example.com',
        accessToken: 'secure_access_token_123',
        createdAt: new Date().toISOString()
      });
    });
  }

  before(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules,
        host: '127.0.0.1',
        port: 8080
      }
    });
  });

  beforeEach(async () => {
    await seedTestOrder();
  });

  after(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  // ─── 1. SERVER-SIDE PIN VERIFICATION TESTS ───────────────────────
  test('KDS Auth Step 1: Correct PIN returns success and issues kds custom claim', () => {
    const res = authService.verifyPin(STORED_KDS_PIN, '192.168.1.100', 'kds_device_uid_1');
    assert.equal(res.status, 200);
    assert.equal(res.success, true);
    assert.deepEqual(res.claims, { kds: true });
  });

  test('KDS Auth Step 2: Incorrect PIN returns failure and does not issue kds claim', () => {
    const res = authService.verifyPin('000000', '192.168.1.101', 'kds_device_uid_2');
    assert.equal(res.status, 200);
    assert.equal(res.success, false);
    assert.equal(res.claims, undefined);
  });

  test('KDS Auth Step 3: Brute force protection locks terminal after 5 failed attempts', () => {
    const attackerIp = '192.168.1.200';
    for (let i = 0; i < 4; i++) {
      const res = authService.verifyPin(`11111${i}`, attackerIp, 'attacker');
      assert.equal(res.success, false);
    }
    // 5th failed attempt triggers lockout
    const fifthRes = authService.verifyPin('111115', attackerIp, 'attacker');
    assert.equal(fifthRes.success, false);

    // 6th attempt is rejected with 429 lockout even if correct PIN is provided
    const lockedRes = authService.verifyPin(STORED_KDS_PIN, attackerIp, 'attacker');
    assert.equal(lockedRes.status, 429);
    assert.match(lockedRes.error, /Too many failed attempts/i);
  });

  // ─── 2. CLIENT-SIDE PIN DISCLOSURE PROTECTION ───────────────────
  test('KDS Security: Client cannot read settings/kds directly (anonymous/unauthenticated)', async () => {
    const anonCtx = testEnv.authenticatedContext('anon_user_1', {});
    const db = anonCtx.firestore();
    await assertFails(db.collection('settings').doc('kds').get());
  });

  test('KDS Security: Authenticated KDS client cannot read settings/kds directly (Admin only)', async () => {
    const kdsCtx = testEnv.authenticatedContext('kds_device_1', { kds: true });
    const db = kdsCtx.firestore();
    await assertFails(db.collection('settings').doc('kds').get());
  });

  // ─── 3. AUTHORIZED KDS ACCESS ────────────────────────────────────
  test('Authorized KDS Access: KDS token can read and list orders', async () => {
    const kdsCtx = testEnv.authenticatedContext('kds_device_1', { kds: true });
    const db = kdsCtx.firestore();
    await assertSucceeds(db.collection('orders').doc('order_test_kds_1').get());
    await assertSucceeds(db.collection('orders').get());
  });

  test('Authorized KDS Access: KDS token can advance order status from pending to preparing', async () => {
    const kdsCtx = testEnv.authenticatedContext('kds_device_1', { kds: true });
    const db = kdsCtx.firestore();
    await assertSucceeds(
      db.collection('orders').doc('order_test_kds_1').update({
        status: 'preparing',
        updatedAt: new Date().toISOString()
      })
    );
  });

  test('Authorized KDS Access: KDS token can set kdsHidden to true', async () => {
    const kdsCtx = testEnv.authenticatedContext('kds_device_1', { kds: true });
    const db = kdsCtx.firestore();
    await assertSucceeds(
      db.collection('orders').doc('order_test_kds_1').update({
        kdsHidden: true,
        updatedAt: new Date().toISOString()
      })
    );
  });

  // ─── 4. UNAUTHORIZED ACCESS REJECTION ───────────────────────────
  test('Unauthorized Access Rejection: Unauthenticated client cannot read or list orders', async () => {
    const unauthCtx = testEnv.unauthenticatedContext();
    const db = unauthCtx.firestore();
    await assertFails(db.collection('orders').doc('order_test_kds_1').get());
    await assertFails(db.collection('orders').get());
  });

  test('Unauthorized Access Rejection: Anonymous user without kds claim cannot read orders', async () => {
    const anonCtx = testEnv.authenticatedContext('anon_kitchen_screen', {});
    const db = anonCtx.firestore();
    await assertFails(db.collection('orders').doc('order_test_kds_1').get());
    await assertFails(db.collection('orders').get());
  });

  test('Unauthorized Access Rejection: Customer user cannot update order status', async () => {
    const customerCtx = testEnv.authenticatedContext('customer_bob', { email: 'bob@example.com' });
    const db = customerCtx.firestore();
    await assertFails(
      db.collection('orders').doc('order_test_kds_1').update({
        status: 'completed'
      })
    );
  });

  // ─── 5. PRIVILEGE CONFINEMENT (TAMPER RESISTANCE) ─────────────────
  test('KDS Tamper Resistance: KDS token CANNOT modify order price or total', async () => {
    const kdsCtx = testEnv.authenticatedContext('kds_device_1', { kds: true });
    const db = kdsCtx.firestore();
    await assertFails(
      db.collection('orders').doc('order_test_kds_1').update({
        status: 'ready',
        total: 0.00
      })
    );
  });

  test('KDS Tamper Resistance: KDS token CANNOT modify customer PII or access tokens', async () => {
    const kdsCtx = testEnv.authenticatedContext('kds_device_1', { kds: true });
    const db = kdsCtx.firestore();
    await assertFails(
      db.collection('orders').doc('order_test_kds_1').update({
        status: 'ready',
        customerPhone: '+19999999999',
        accessToken: 'hacked_token'
      })
    );
  });

  test('KDS Confinement: KDS token CANNOT read administrative collections (employees, expenses, payroll)', async () => {
    const kdsCtx = testEnv.authenticatedContext('kds_device_1', { kds: true });
    const db = kdsCtx.firestore();
    await assertFails(db.collection('employees').get());
    await assertFails(db.collection('expenses').get());
    await assertFails(db.collection('payroll').get());
    await assertFails(db.collection('catering_agreements').get());
  });
});
