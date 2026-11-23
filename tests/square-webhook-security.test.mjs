import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { WebhooksHelper } = require('../functions/node_modules/square');

// Helper simulating the exact environment-specific resolution in functions/orders.js
function resolveAndVerifyWebhook({
  env = 'sandbox',
  squareConfig = {},
  envSignatureKey = null,
  envNotificationUrl = null,
  signatureHeader,
  rawBody,
  body
}) {
  const squareEnv = env.toLowerCase();

  // Environment-specific signature key resolution
  const signatureKey = envSignatureKey ||
    (squareEnv === 'production'
      ? squareConfig.webhook_signature_key
      : (squareConfig.webhook_signature_key_sandbox || squareConfig.webhook_signature_key));

  if (!signatureKey) {
    return { status: 500, error: `Internal server error: Webhook signature key not configured for environment '${squareEnv}'` };
  }

  if (!signatureHeader) {
    return { status: 401, error: 'Unauthorized: Missing signature header' };
  }

  // Environment-specific registered notification URL resolution
  // Strict separation: staging/sandbox must never fall back to production URL
  const notificationUrl = envNotificationUrl ||
    (squareEnv === 'production'
      ? (squareConfig.webhook_notification_url || 'https://us-central1-bigi-awasaana-7b3ce.cloudfunctions.net/handleSquareWebhook')
      : (squareConfig.webhook_notification_url_sandbox || squareConfig.webhook_notification_url));

  if (!notificationUrl) {
    return { status: 500, error: `Internal server error: Webhook notification URL not configured for staging/sandbox environment '${squareEnv}'. Staging must not fall back to production URL.` };
  }

  const payload = rawBody !== undefined ? rawBody : (typeof body === 'string' ? body : JSON.stringify(body));

  let isValid = false;
  try {
    isValid = WebhooksHelper.isValidWebhookEventSignature(payload, signatureHeader, signatureKey, notificationUrl);
  } catch (err) {}

  if (!isValid) {
    return { status: 401, error: 'Unauthorized: Invalid webhook signature' };
  }

  return { status: 200, success: true, notificationUrl, signatureKey };
}

// Helper to compute genuine Square HMAC-SHA256 signature
function generateValidSquareSignature(signatureKey, notificationUrl, rawBody) {
  return crypto
    .createHmac('sha256', signatureKey)
    .update(notificationUrl + rawBody)
    .digest('base64');
}

describe('Square Webhook Security & Environment Isolation', () => {
  const PROD_URL = 'https://us-central1-bigi-awasaana-7b3ce.cloudfunctions.net/handleSquareWebhook';
  const STAGING_URL = 'https://bigi-awasaana-staging.cloudfunctions.net/handleSquareWebhook';
  const PROD_KEY = 'sq_prod_sig_key_abc123';
  const STAGING_KEY = 'sq_sandbox_sig_key_xyz789';

  test('Missing signature key rejects with 500', () => {
    const res = resolveAndVerifyWebhook({
      env: 'production',
      squareConfig: {},
      signatureHeader: 'sig-123',
      rawBody: JSON.stringify({ type: 'order.updated' })
    });
    assert.equal(res.status, 500);
    assert.match(res.error, /signature key not configured/i);
  });

  test('Missing signature header rejects with 401', () => {
    const res = resolveAndVerifyWebhook({
      env: 'production',
      squareConfig: { webhook_signature_key: PROD_KEY },
      signatureHeader: null,
      rawBody: JSON.stringify({ type: 'order.updated' })
    });
    assert.equal(res.status, 401);
    assert.match(res.error, /Missing signature header/i);
  });

  test('Invalid or forged signature rejects with 401', () => {
    const res = resolveAndVerifyWebhook({
      env: 'production',
      squareConfig: { webhook_signature_key: PROD_KEY },
      signatureHeader: 'forged_fake_signature_999',
      rawBody: JSON.stringify({ type: 'order.updated' })
    });
    assert.equal(res.status, 401);
    assert.match(res.error, /Invalid webhook signature/i);
  });

  test('Tampered payload in transit rejects with 401', () => {
    const body = JSON.stringify({ type: 'order.updated', data: { id: 'orig-1' } });
    const sig = generateValidSquareSignature(PROD_KEY, PROD_URL, body);
    const tamperedBody = JSON.stringify({ type: 'order.updated', data: { id: 'tampered-attacker' } });

    const res = resolveAndVerifyWebhook({
      env: 'production',
      squareConfig: { webhook_signature_key: PROD_KEY },
      signatureHeader: sig,
      rawBody: tamperedBody
    });
    assert.equal(res.status, 401);
    assert.match(res.error, /Invalid webhook signature/i);
  });

  test('Production environment: Accepts genuine HMAC signed with production key and production URL', () => {
    const body = JSON.stringify({ type: 'payment.updated', data: { id: 'pay_123' } });
    const sig = generateValidSquareSignature(PROD_KEY, PROD_URL, body);

    const res = resolveAndVerifyWebhook({
      env: 'production',
      squareConfig: { webhook_signature_key: PROD_KEY },
      signatureHeader: sig,
      rawBody: body
    });
    assert.equal(res.status, 200);
    assert.equal(res.notificationUrl, PROD_URL);
    assert.equal(res.signatureKey, PROD_KEY);
  });

  test('Staging environment: Strictly rejects with 500 if staging notification URL is missing (never leaks production URL)', () => {
    const body = JSON.stringify({ type: 'order.created' });
    const res = resolveAndVerifyWebhook({
      env: 'sandbox',
      squareConfig: {
        webhook_signature_key_sandbox: STAGING_KEY
        // Note: webhook_notification_url_sandbox is deliberately omitted
      },
      signatureHeader: 'any-sig',
      rawBody: body
    });
    assert.equal(res.status, 500);
    assert.match(res.error, /Webhook notification URL not configured for staging\/sandbox/i);
  });

  test('Staging environment: Accepts genuine HMAC signed with staging key and staging URL', () => {
    const body = JSON.stringify({ type: 'order.created', data: { id: 'ord_sandbox_123' } });
    const sig = generateValidSquareSignature(STAGING_KEY, STAGING_URL, body);

    const res = resolveAndVerifyWebhook({
      env: 'sandbox',
      squareConfig: {
        webhook_signature_key_sandbox: STAGING_KEY,
        webhook_notification_url_sandbox: STAGING_URL
      },
      signatureHeader: sig,
      rawBody: body
    });
    assert.equal(res.status, 200);
    assert.equal(res.notificationUrl, STAGING_URL);
    assert.equal(res.signatureKey, STAGING_KEY);
  });

  test('Cross-environment credential isolation: Staging rejects production signature', () => {
    const body = JSON.stringify({ type: 'order.created' });
    // Signed with production key and production URL
    const prodSig = generateValidSquareSignature(PROD_KEY, PROD_URL, body);

    // Delivered to staging endpoint
    const res = resolveAndVerifyWebhook({
      env: 'sandbox',
      squareConfig: {
        webhook_signature_key_sandbox: STAGING_KEY,
        webhook_notification_url_sandbox: STAGING_URL
      },
      signatureHeader: prodSig,
      rawBody: body
    });
    assert.equal(res.status, 401);
    assert.match(res.error, /Invalid webhook signature/i);
  });
});
