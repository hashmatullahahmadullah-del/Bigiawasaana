/**
 * BIGI AWASAANA — Comprehensive Firestore Security Rules Integration Test Suite
 * Executed against the live Firebase Local Emulator with official firestore.rules
 */

import { readFileSync } from 'fs';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';
import { describe, it, before, after, beforeEach } from 'node:test';

const PROJECT_ID = 'bigi-awasaana-7b3ce';

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const [host, portStr] = emulatorHost.split(':');
const port = parseInt(portStr || '8080', 10);

describe('Live Firestore Security Rules: Access Control & Data Isolation Suite', () => {
  let testEnv;

  before(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: readFileSync('firestore.rules', 'utf8'),
        host,
        port,
      },
    });
  });

  after(async () => {
    if (testEnv) await testEnv.cleanup();
  });

  beforeEach(async () => {
    if (!testEnv) return;
    await testEnv.clearFirestore();

    // Seed test fixtures using privileged admin context
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      
      // Settings fixtures
      await setDoc(doc(db, 'settings/kds'), { pin: '123456', updatedAt: new Date() });
      await setDoc(doc(db, 'settings/pickupConfig'), { enabled: true });

      // Orders fixtures
      await setDoc(doc(db, 'orders/ord_test_1'), {
        id: 'ord_test_1',
        customerId: 'auth_customer_123',
        customerName: 'Ahmad Khan',
        customerPhone: '8185551234',
        customerEmail: 'ahmad@example.com',
        cardBrand: 'VISA',
        cardLast4: '4242',
        total: 25.00,
        subtotalCents: 2200,
        taxCents: 226,
        totalCents: 2426,
        status: 'pending',
        kdsHidden: false,
        accessToken: 'tok_abc_123',
        createdAt: new Date(),
        updatedAt: new Date()
      });

      // Inventory fixtures
      await setDoc(doc(db, 'inventory/inv_meat_1'), {
        name: 'Halal Beef Ribeye',
        stockQuantity: 45,
        unit: 'lbs'
      });

      // Employee & Payroll fixtures
      await setDoc(doc(db, 'payroll_employees/emp_cook_1'), {
        fullName: 'Zubair Ahmad',
        pin: '1234',
        hourlyRate: 22.50,
        status: 'active'
      });
      await setDoc(doc(db, 'payroll_timecards/tc_001'), {
        employeeId: 'emp_cook_1',
        totalHours: 8
      });

      // Administrative Expense fixtures
      await setDoc(doc(db, 'expenses/exp_001'), {
        vendor: 'Restaurant Depot',
        amount: 350.25,
        category: 'Food Supplies'
      });

      // Customer Records fixtures
      await setDoc(doc(db, 'customers/8185551234'), {
        fullName: 'Ahmad Khan',
        email: 'ahmad@example.com',
        totalSpendCents: 15000
      });
    });
  });

  // ─────────────────────────────────────────────────────────────────
  // 1. ORDERS ACCESS CONTROL
  // ─────────────────────────────────────────────────────────────────
  it('1. Direct client creation of orders is FORBIDDEN for all users', async () => {
    const unauthedDb = testEnv.unauthenticatedContext().firestore();
    const customerDb = testEnv.authenticatedContext('auth_customer_123').firestore();
    const adminDb = testEnv.authenticatedContext('admin_uid', { email: 'bigiawasaana@gmail.com' }).firestore();

    const newOrder = { total: 10.00, customerName: 'Direct Attempt', status: 'pending' };
    await assertFails(setDoc(doc(unauthedDb, 'orders/forged_1'), newOrder));
    await assertFails(setDoc(doc(customerDb, 'orders/forged_2'), newOrder));
    await assertFails(setDoc(doc(adminDb, 'orders/forged_3'), newOrder));
  });

  it('2. Unauthorized user cannot read orders list', async () => {
    const unauthedDb = testEnv.unauthenticatedContext().firestore();
    const attackerDb = testEnv.authenticatedContext('attacker_uid').firestore();

    await assertFails(getDoc(doc(unauthedDb, 'orders/ord_test_1')));
    await assertFails(getDoc(doc(attackerDb, 'orders/ord_test_1')));
  });

  it('3. Authenticated customer can only read their own order', async () => {
    const ownerDb = testEnv.authenticatedContext('auth_customer_123').firestore();
    const otherCustomerDb = testEnv.authenticatedContext('other_customer_999').firestore();

    await assertSucceeds(getDoc(doc(ownerDb, 'orders/ord_test_1')));
    await assertFails(getDoc(doc(otherCustomerDb, 'orders/ord_test_1')));
  });

  it('4. Admin and KDS can read orders', async () => {
    const adminDb = testEnv.authenticatedContext('admin_uid', { email: 'bigiawasaana@gmail.com' }).firestore();
    const kdsDb = testEnv.authenticatedContext('kds_screen_1', { kds: true }).firestore();

    await assertSucceeds(getDoc(doc(adminDb, 'orders/ord_test_1')));
    await assertSucceeds(getDoc(doc(kdsDb, 'orders/ord_test_1')));
  });

  // ─────────────────────────────────────────────────────────────────
  // 2. KDS STATUS UPDATES & TAMPERING PREVENTION
  // ─────────────────────────────────────────────────────────────────
  it('5. Allows KDS user to transition status pending -> preparing', async () => {
    const kdsDb = testEnv.authenticatedContext('kds_screen_1', { kds: true }).firestore();
    await assertSucceeds(updateDoc(doc(kdsDb, 'orders/ord_test_1'), {
      status: 'preparing',
      updatedAt: new Date()
    }));
  });

  it('6. Allows KDS user to toggle kdsHidden: true (order dismissal)', async () => {
    const kdsDb = testEnv.authenticatedContext('kds_screen_1', { kds: true }).firestore();
    await assertSucceeds(updateDoc(doc(kdsDb, 'orders/ord_test_1'), {
      kdsHidden: true,
      updatedAt: new Date()
    }));
  });

  it('7. DENIES KDS user from modifying total, prices, or payment fields', async () => {
    const kdsDb = testEnv.authenticatedContext('kds_screen_1', { kds: true }).firestore();
    await assertFails(updateDoc(doc(kdsDb, 'orders/ord_test_1'), {
      total: 0.00,
      status: 'preparing'
    }));
    await assertFails(updateDoc(doc(kdsDb, 'orders/ord_test_1'), {
      cardLast4: '0000',
      status: 'preparing'
    }));
  });

  it('8. DENIES KDS user from modifying customer phone or email', async () => {
    const kdsDb = testEnv.authenticatedContext('kds_screen_1', { kds: true }).firestore();
    await assertFails(updateDoc(doc(kdsDb, 'orders/ord_test_1'), {
      customerPhone: '0000000000',
      status: 'preparing'
    }));
    await assertFails(updateDoc(doc(kdsDb, 'orders/ord_test_1'), {
      customerEmail: 'hacked@attacker.com',
      status: 'preparing'
    }));
  });

  it('9. DENIES KDS user from modifying accessToken', async () => {
    const kdsDb = testEnv.authenticatedContext('kds_screen_1', { kds: true }).firestore();
    await assertFails(updateDoc(doc(kdsDb, 'orders/ord_test_1'), {
      accessToken: 'forged_token',
      status: 'preparing'
    }));
  });

  // ─────────────────────────────────────────────────────────────────
  // 3. INVENTORY DATA ISOLATION
  // ─────────────────────────────────────────────────────────────────
  it('10. DENIES unauthorized users from accessing or modifying inventory', async () => {
    const unauthedDb = testEnv.unauthenticatedContext().firestore();
    const customerDb = testEnv.authenticatedContext('auth_customer_123').firestore();
    const kdsDb = testEnv.authenticatedContext('kds_screen_1', { kds: true }).firestore();

    await assertFails(getDoc(doc(unauthedDb, 'inventory/inv_meat_1')));
    await assertFails(getDoc(doc(customerDb, 'inventory/inv_meat_1')));
    await assertFails(getDoc(doc(kdsDb, 'inventory/inv_meat_1')));

    await assertFails(setDoc(doc(unauthedDb, 'inventory/fake_inv'), { name: 'Fake Item' }));
    await assertFails(deleteDoc(doc(customerDb, 'inventory/inv_meat_1')));
  });

  it('11. Allows verified admin full access to inventory', async () => {
    const adminDb = testEnv.authenticatedContext('admin_uid', { email: 'bigiawasaana@gmail.com' }).firestore();

    await assertSucceeds(getDoc(doc(adminDb, 'inventory/inv_meat_1')));
    await assertSucceeds(updateDoc(doc(adminDb, 'inventory/inv_meat_1'), { stockQuantity: 50 }));
  });

  // ─────────────────────────────────────────────────────────────────
  // 4. EMPLOYEE & PAYROLL DATA ISOLATION
  // ─────────────────────────────────────────────────────────────────
  it('12. DENIES unauthorized users from accessing employee records or paystubs', async () => {
    const unauthedDb = testEnv.unauthenticatedContext().firestore();
    const customerDb = testEnv.authenticatedContext('auth_customer_123').firestore();
    const kdsDb = testEnv.authenticatedContext('kds_screen_1', { kds: true }).firestore();

    await assertFails(getDoc(doc(unauthedDb, 'payroll_employees/emp_cook_1')));
    await assertFails(getDoc(doc(customerDb, 'payroll_employees/emp_cook_1')));
    await assertFails(getDoc(doc(kdsDb, 'payroll_employees/emp_cook_1')));

    await assertFails(getDoc(doc(unauthedDb, 'payroll_timecards/tc_001')));
    await assertFails(updateDoc(doc(customerDb, 'payroll_employees/emp_cook_1'), { hourlyRate: 99.00 }));
  });

  it('13. Allows verified admin access to payroll and employee records', async () => {
    const adminDb = testEnv.authenticatedContext('admin_uid', { email: 'bigiawasaana@gmail.com' }).firestore();

    await assertSucceeds(getDoc(doc(adminDb, 'payroll_employees/emp_cook_1')));
    await assertSucceeds(updateDoc(doc(adminDb, 'payroll_employees/emp_cook_1'), { hourlyRate: 23.00 }));
  });

  // ─────────────────────────────────────────────────────────────────
  // 5. ADMINISTRATIVE EXPENSES & CUSTOMER PII ISOLATION
  // ─────────────────────────────────────────────────────────────────
  it('14. DENIES unauthorized users from reading or writing expenses', async () => {
    const unauthedDb = testEnv.unauthenticatedContext().firestore();
    const customerDb = testEnv.authenticatedContext('auth_customer_123').firestore();

    await assertFails(getDoc(doc(unauthedDb, 'expenses/exp_001')));
    await assertFails(setDoc(doc(customerDb, 'expenses/fake_exp'), { amount: 100 }));
  });

  it('15. DENIES unauthorized users from accessing customer database', async () => {
    const unauthedDb = testEnv.unauthenticatedContext().firestore();
    const otherCustomerDb = testEnv.authenticatedContext('auth_customer_999').firestore();

    await assertFails(getDoc(doc(unauthedDb, 'customers/8185551234')));
    await assertFails(getDoc(doc(otherCustomerDb, 'customers/8185551234')));
  });

  it('16. Public settings read rules are strictly enforced', async () => {
    const unauthedDb = testEnv.unauthenticatedContext().firestore();

    // Public pickupConfig is allowed
    await assertSucceeds(getDoc(doc(unauthedDb, 'settings/pickupConfig')));
    // Sensitive kds PIN settings is denied
    await assertFails(getDoc(doc(unauthedDb, 'settings/kds')));
  });

  it('17. DENIES unauthorized users from reading or writing pos_drafts; allows verified admin', async () => {
    const unauthedDb = testEnv.unauthenticatedContext().firestore();
    const customerDb = testEnv.authenticatedContext('auth_customer_123').firestore();
    const kdsDb = testEnv.authenticatedContext('kds_screen_1', { kds: true }).firestore();
    const adminDb = testEnv.authenticatedContext('admin_uid', { email: 'bigiawasaana@gmail.com' }).firestore();

    // Unauthorized access denied
    await assertFails(getDoc(doc(unauthedDb, 'pos_drafts/draft_001')));
    await assertFails(getDoc(doc(customerDb, 'pos_drafts/draft_001')));
    await assertFails(getDoc(doc(kdsDb, 'pos_drafts/draft_001')));
    await assertFails(setDoc(doc(unauthedDb, 'pos_drafts/fake_draft'), { customerName: 'Attacker' }));
    await assertFails(setDoc(doc(customerDb, 'pos_drafts/fake_draft'), { customerName: 'Attacker' }));

    // Admin access allowed
    await assertSucceeds(setDoc(doc(adminDb, 'pos_drafts/draft_001'), { customerName: 'VIP Guest', status: 'held' }));
    await assertSucceeds(getDoc(doc(adminDb, 'pos_drafts/draft_001')));
  });
});
