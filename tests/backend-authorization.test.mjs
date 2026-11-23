import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { isAdminContext, ADMIN_EMAILS } = require('../functions/shared');

// Simulate the server-side assertAdmin function used across payroll, catering, orders
function assertAdmin(context) {
  if (!context?.auth) {
    const err = new Error('Authentication required.');
    err.code = 'unauthenticated';
    throw err;
  }
  const email = (context.auth.token?.email || '').toLowerCase().trim();
  const isAdminClaim = context.auth.token?.admin === true;
  const isEmailVerified = context.auth.token?.email_verified === true;
  const isAllowlistedEmail = isEmailVerified && ADMIN_EMAILS.includes(email);

  if (!isAdminClaim && !isAllowlistedEmail) {
    const err = new Error('Administrative privileges required.');
    err.code = 'permission-denied';
    throw err;
  }
  return true;
}

test('Backend Authorization: Unauthenticated context is strictly rejected', () => {
  assert.throws(
    () => assertAdmin(null),
    (err) => err.code === 'unauthenticated',
    'Must throw unauthenticated when context is null'
  );

  assert.throws(
    () => assertAdmin({}),
    (err) => err.code === 'unauthenticated',
    'Must throw unauthenticated when auth object is missing'
  );

  assert.equal(isAdminContext(null), false);
  assert.equal(isAdminContext({}), false);
});

test('Backend Authorization: Authenticated non-admin customer is strictly rejected', () => {
  const customerContext = {
    auth: {
      uid: 'customer-user-12345',
      token: {
        email: 'customer@gmail.com',
        email_verified: true,
        admin: false
      }
    }
  };

  assert.throws(
    () => assertAdmin(customerContext),
    (err) => err.code === 'permission-denied',
    'Must throw permission-denied for customer account'
  );
  assert.equal(isAdminContext(customerContext), false);
});

test('Backend Authorization: Attacker attempting email spoofing without verification is rejected', () => {
  const spoofedContext = {
    auth: {
      uid: 'attacker-uid',
      token: {
        email: 'bigiawasaana@gmail.com', // Admin email string
        email_verified: false,           // BUT email is unverified
        admin: false
      }
    }
  };

  assert.throws(
    () => assertAdmin(spoofedContext),
    (err) => err.code === 'permission-denied',
    'Unverified email matching admin address must be rejected'
  );
  assert.equal(isAdminContext(spoofedContext), false);
});

test('Backend Authorization: Verified owner email is granted admin access', () => {
  ADMIN_EMAILS.forEach(email => {
    const validContext = {
      auth: {
        uid: 'owner-uid',
        token: {
          email,
          email_verified: true,
          admin: false
        }
      }
    };

    assert.equal(assertAdmin(validContext), true);
    assert.equal(isAdminContext(validContext), true);
  });
});

test('Backend Authorization: Custom admin claim (admin: true) is granted admin access', () => {
  const customClaimContext = {
    auth: {
      uid: 'service-admin-uid',
      token: {
        email: 'lead-manager@bigiawasaana.com',
        email_verified: true,
        admin: true
      }
    }
  };

  assert.equal(assertAdmin(customClaimContext), true);
  assert.equal(isAdminContext(customClaimContext), true);
});

test('Backend Authorization: KDS token claim cannot execute admin payroll or refund operations', () => {
  const kdsContext = {
    auth: {
      uid: 'kds-screen-uid',
      token: {
        kds: true,
        admin: false,
        email: 'kds@trailer.local',
        email_verified: false
      }
    }
  };

  assert.throws(
    () => assertAdmin(kdsContext),
    (err) => err.code === 'permission-denied',
    'KDS terminal credentials cannot execute general admin operations'
  );
  assert.equal(isAdminContext(kdsContext), false);
});
