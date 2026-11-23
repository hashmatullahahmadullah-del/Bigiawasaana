/**
 * Masks an email for safe logging (e.g. j***e@example.com).
 */
function maskEmail(email) {
  if (!email || typeof email !== 'string') return 'anonymous';
  const parts = email.split('@');
  if (parts.length !== 2) return '***';
  const name = parts[0];
  const domain = parts[1];
  const maskedName = name.length <= 2 ? name[0] + '*' : name[0] + '***' + name[name.length - 1];
  return `${maskedName}@${domain}`;
}

const { functions, admin, db } = require('./shared');
const nodemailer = require('nodemailer');
const {
  generateOrderReceiptEmail,
  generateOrderCancelledRefundedEmail,
  generateRestaurantOrderAlertEmail,
  formatPickupDetails
} = require('./emailTemplate');

/**
 * Creates and returns an authenticated Nodemailer transporter for Gmail.
 */
function getTransporter() {
  let gmailEmail = process.env.GMAIL_EMAIL;
  let gmailPassword = process.env.GMAIL_PASSWORD;

  try {
    if (functions.config().gmail) {
      gmailEmail = functions.config().gmail.email || gmailEmail;
      gmailPassword = functions.config().gmail.password || gmailPassword;
    }
  } catch (e) {
    /* ignore config error */
  }

  if (!gmailEmail || !gmailPassword) {
    console.error('Missing Gmail credentials. Ensure functions:config:set gmail.email and gmail.password are configured.');
    return null;
  }

  return nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: gmailEmail,
      pass: gmailPassword,
    },
  });
}

// ─────────────────────────────────────────────────────────────────
// Food Orders: onOrderCreatedEmail
// ─────────────────────────────────────────────────────────────────
exports.onOrderCreatedEmail = functions.firestore
  .document('orders/{orderId}')
  .onCreate(async (snap, context) => {
    const orderId = context.params.orderId;
    const order = snap.data();
    if (!order) return null;

    const transporter = getTransporter();
    if (!transporter) return null;

    const shortId = orderId.length > 8 ? orderId.slice(-6).toUpperCase() : orderId.toUpperCase();
    const customerEmail = (order.customerEmail || '').trim();
    const adminEmail = 'bigiawasaanallc@gmail.com';
    const senderEmail = `"Bigi Awasaana" <${adminEmail}>`;

    // 1. Send receipt to customer if customerEmail is provided
    if (customerEmail && customerEmail.includes('@')) {
      const customerMailOptions = {
        from: senderEmail,
        to: customerEmail,
        replyTo: adminEmail,
        subject: `Your Bigi Awasaana Order Receipt #${shortId}`,
        html: generateOrderReceiptEmail({ ...order, id: orderId }),
      };

      try {
        await transporter.sendMail(customerMailOptions);
        console.log(`Order receipt email sent to customer (${maskEmail(customerEmail)}) for order ${orderId}`);
      } catch (err) {
        console.error(`Failed to send order receipt email to ${maskEmail(customerEmail)}:`, err);
      }
    } else {
      console.log(`No valid customer email for order ${orderId}, skipping customer receipt email.`);
    }

    // 2. Send instant kitchen/manager alert to restaurant
    const total = typeof order.total === 'number' ? `${order.total.toFixed(2)}` : (order.totalCents ? `${(order.totalCents / 100).toFixed(2)}` : '$0.00');
    
    const isScheduled = (order.pickup?.type === 'scheduled' || order.pickup?.pickupType === 'scheduled' || order.status === 'scheduled');
    let schedTag = '';
    if (isScheduled) {
      const pInfo = formatPickupDetails(order);
      schedTag = ` [SCHEDULED: ${pInfo.timeFormatted}]`;
    } else {
      const waitStr = order.waitRangeText || (order.estimatedWaitMinutes ? `~${order.estimatedWaitMinutes}m` : '~15–20m');
      schedTag = ` [ASAP: ${waitStr}]`;
    }

    const adminMailOptions = {
      from: senderEmail,
      to: adminEmail,
      replyTo: customerEmail || adminEmail,
      subject: `NEW ORDER #${shortId}${schedTag} - ${order.customerName || 'Customer'} (${total})`,
      html: generateRestaurantOrderAlertEmail({ ...order, id: orderId }),
    };

    try {
      await transporter.sendMail(adminMailOptions);
      console.log(`New order alert email sent to restaurant for order ${orderId}`);
    } catch (err) {
      console.error('Failed to send new order alert to restaurant:', err);
    }

    return null;
  });


// ─────────────────────────────────────────────────────────────────
// Food Orders: onOrderStatusUpdatedEmail
// Triggered when order status changes or a refund is recorded
// ─────────────────────────────────────────────────────────────────
exports.onOrderStatusUpdatedEmail = functions.firestore
  .document('orders/{orderId}')
  .onUpdate(async (change, context) => {
    const orderId = context.params.orderId;
    const before = change.before.data() || {};
    const after = change.after.data() || {};

    const beforeStatus = before.status;
    const afterStatus = after.status;

    const beforeRefunded = before.refundedAmount || (before.refundedAmountCents ? before.refundedAmountCents / 100 : 0);
    const afterRefunded = after.refundedAmount || (after.refundedAmountCents ? after.refundedAmountCents / 100 : 0);
    const currentRefundCents = Math.round(afterRefunded * 100);
    const beforeRefundCents = Math.round(beforeRefunded * 100);

    // Guard 1: Ignore updates if status did NOT change to cancelled/partially_refunded and refund amount did NOT increase
    const wasCancelled = beforeStatus === 'cancelled';
    const isCancelledNow = afterStatus === 'cancelled';
    const wasPartiallyRefunded = beforeStatus === 'partially_refunded';
    const isPartiallyRefundedNow = afterStatus === 'partially_refunded';

    const statusNewlyCancelledOrRefunded = (!wasCancelled && isCancelledNow) ||
      (!wasPartiallyRefunded && isPartiallyRefundedNow);
    const refundIncreased = currentRefundCents > beforeRefundCents && currentRefundCents > 0;

    if (!statusNewlyCancelledOrRefunded && !refundIncreased) {
      return null;
    }

    // Guard 2: Deduplication against previous alerts for this order
    // Check if an alert was ALREADY sent or attempted for this exact refund amount or higher
    const lastAlertedCents = typeof after.lastAlertedRefundCents === 'number'
      ? after.lastAlertedRefundCents
      : ((after.adminRefundAlertSentAt || after.adminRefundAlertAttemptedAt || after.refundEmailSentAt) ? currentRefundCents : 0);

    const hasAdminAlertBeenSent = Boolean(after.adminRefundAlertSentAt || after.adminRefundAlertAttemptedAt);
    const hasCustomerAlertBeenSent = Boolean(after.refundEmailSentAt);

    // An alert should only be sent if it hasn't been sent before, OR if the refund amount genuinely increased
    const shouldSendAdminAlert = !hasAdminAlertBeenSent || (currentRefundCents > lastAlertedCents);
    const shouldSendCustomerAlert = !hasCustomerAlertBeenSent || (currentRefundCents > lastAlertedCents);

    if (!shouldSendAdminAlert && !shouldSendCustomerAlert) {
      return null;
    }

    const transporter = getTransporter();
    if (!transporter) return null;

    const shortId = orderId.length > 8 ? orderId.slice(-6).toUpperCase() : orderId.toUpperCase();
    const customerEmail = (after.customerEmail || '').trim();
    const adminEmail = 'bigiawasaanallc@gmail.com';
    const senderEmail = `"Bigi Awasaana" <${adminEmail}>`;

    const updateStamp = {
      lastAlertedRefundCents: currentRefundCents,
      adminRefundAlertAttemptedAt: admin.firestore.FieldValue.serverTimestamp(),
    };

    // 1. Send refund notification to customer if eligible and customer has an email
    if (shouldSendCustomerAlert && customerEmail && customerEmail.includes('@')) {
      const mailOptions = {
        from: senderEmail,
        to: customerEmail,
        replyTo: adminEmail,
        subject: `Order #${shortId} Refund & Cancellation Notice - Bigi Awasaana`,
        html: generateOrderCancelledRefundedEmail({ ...after, id: orderId }),
      };

      try {
        await transporter.sendMail(mailOptions);
        console.log(`Refund notice email sent to customer (${maskEmail(customerEmail)}) for order ${orderId}`);
        updateStamp.refundEmailSentAt = admin.firestore.FieldValue.serverTimestamp();
      } catch (err) {
        console.error(`Failed to send refund notice to customer ${maskEmail(customerEmail)}:`, err);
      }
    }

    // 2. Alert restaurant owner if eligible
    if (shouldSendAdminAlert) {
      const reason = after.cancellationReason || after.refundReason || 'Returned Goods';
      const adminMailOptions = {
        from: senderEmail,
        to: adminEmail,
        subject: `Order #${shortId} Cancelled / Refunded ($${afterRefunded.toFixed(2)}) - ${reason}`,
        html: `
          <div style="font-family: sans-serif; background: #111; color: #fff; padding: 20px;">
            <h2 style="color: #ef4444;">Order #${shortId} Cancelled / Refunded</h2>
            <p><strong>Customer:</strong> ${after.customerName || 'N/A'} (${after.customerPhone || 'N/A'})</p>
            <p><strong>Refund Amount:</strong> $${afterRefunded.toFixed(2)}</p>
            <p><strong>Reason:</strong> ${reason}</p>
            <p><strong>Original Total:</strong> $${(after.total || 0).toFixed(2)}</p>
          </div>
        `,
      };

      try {
        await transporter.sendMail(adminMailOptions);
        console.log(`Admin refund notice email sent for order ${orderId}`);
        updateStamp.adminRefundAlertSentAt = admin.firestore.FieldValue.serverTimestamp();
      } catch (adminErr) {
        console.error('Failed to send admin refund notice:', adminErr);
      }
    }

    // CRITICAL DEDUPING FIX: Always persist deduplication flags to the document REGARDLESS of whether customerEmail exists!
    try {
      await change.after.ref.set(updateStamp, { merge: true });
    } catch (saveErr) {
      console.error(`Failed to save refund email tracking flags for order ${orderId}:`, saveErr);
    }

    return null;
  });


// ─────────────────────────────────────────────────────────────────
// Retail Orders: onRetailOrderCreatedEmail
// ─────────────────────────────────────────────────────────────────
exports.onRetailOrderCreatedEmail = functions.firestore
  .document('retail_orders/{orderId}')
  .onCreate(async (snap, context) => {
    const orderId = context.params.orderId;
    const order = snap.data();
    if (!order) return null;

    const transporter = getTransporter();
    if (!transporter) return null;

    const shortId = orderId.length > 8 ? orderId.slice(-6).toUpperCase() : orderId.toUpperCase();
    const customerEmail = (order.customerEmail || '').trim();
    const adminEmail = 'bigiawasaanallc@gmail.com';
    const senderEmail = `"Bigi Awasaana Shop" <${adminEmail}>`;

    if (customerEmail && customerEmail.includes('@')) {
      const mailOptions = {
        from: senderEmail,
        to: customerEmail,
        replyTo: adminEmail,
        subject: `Bigi Awasaana Shop Order Receipt #${shortId}`,
        html: generateOrderReceiptEmail({
          ...order,
          id: orderId,
          pickup: { type: 'shipping' },
        }),
      };

      try {
        await transporter.sendMail(mailOptions);
        console.log(`Retail order receipt email sent to ${maskEmail(customerEmail)} for order ${orderId}`);
      } catch (err) {
        console.error(`Failed to send retail receipt email to ${maskEmail(customerEmail)}:`, err);
      }
    }

    // Alert restaurant
    const total = typeof order.total === 'number' ? `$${order.total.toFixed(2)}` : '$0.00';
    try {
      await transporter.sendMail({
        from: senderEmail,
        to: adminEmail,
        subject: `NEW NATIONWIDE SHIPPING ORDER #${shortId} - ${order.customerName || 'Customer'} (${total})`,
        html: `
          <div style="font-family: sans-serif; background: #111; color: #fff; padding: 20px;">
            <h2 style="color: #ff4500;">New Nationwide Shipping Order #${shortId}</h2>
            <p><strong>Customer:</strong> ${order.customerName}</p>
            <p><strong>Email:</strong> ${customerEmail}</p>
            <p><strong>Phone:</strong> ${order.customerPhone}</p>
            <p><strong>Address:</strong> ${order.address}, ${order.city}, ${order.state} ${order.zip}</p>
            <p><strong>Total:</strong> ${total}</p>
          </div>
        `,
      });
    } catch (err) {
      console.error('Failed to send retail admin alert:', err);
    }

    return null;
  });


exports.getTransporter = getTransporter;
exports.maskEmail = maskEmail;
