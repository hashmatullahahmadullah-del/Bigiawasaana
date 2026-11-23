const { functions, admin, db, getSquareClient, getLocationId, isAdminContext } = require('./shared');
const nodemailer = require('nodemailer');
const crypto = require('crypto');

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
    console.error('Missing Gmail credentials.');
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

function normalizePhone(phone) {
  if (!phone) return '';
  return String(phone).replace(/\D/g, '');
}

/**
 * Helper to generate unique agreement numbers: BA-W-YYMM-XXXX
 */
function generateAgreementNumber() {
  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `BA-W-${yy}${mm}-${rand}`;
}

function escapeHtml(text) {
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Helper to dispatch waiver signing link via email
 */
async function sendWaiverLinkEmail({ agreementNumber, clientName, eventDate, eventTime, guestCount, fulfillment, total, depositPaid, depositRequired, isPrepaid, waiverUrl, recipientEmail, customNote }) {
  const transporter = getTransporter();
  if (!transporter) {
    console.warn('sendWaiverLinkEmail: Transporter not available.');
    return { success: false, reason: 'Transporter not available' };
  }

  const subject = `Your Catering Agreement (#${agreementNumber}) - Bigi Awasaana`;

  const statusHighlight = isPrepaid
    ? `<div style="background: rgba(34, 197, 94, 0.12); border: 1px solid #22c55e; border-radius: 6px; padding: 14px 16px; margin-bottom: 18px;">
        <span style="font-size: 11px; text-transform: uppercase; color: #4ade80; font-weight: 700; letter-spacing: 0.5px; display: block; margin-bottom: 2px;">Downpayment Received</span>
        <div style="font-size: 14.5px; color: #FFFFFF; line-height: 1.5;">
          Your downpayment of <strong style="color: #4ade80;">$${Number(depositPaid).toFixed(2)}</strong> has already been received in person. Please review your menu, declare any severe allergies, and sign the agreement below.
        </div>
      </div>`
    : `<div style="background: rgba(234, 179, 8, 0.12); border: 1px solid #eab308; border-radius: 6px; padding: 14px 16px; margin-bottom: 18px;">
        <span style="font-size: 11px; text-transform: uppercase; color: #facc15; font-weight: 700; letter-spacing: 0.5px; display: block; margin-bottom: 2px;">Downpayment Required</span>
        <div style="font-size: 14.5px; color: #FFFFFF; line-height: 1.5;">
          A downpayment of <strong style="color: #facc15;">$${Number(depositRequired).toFixed(2)}</strong> is required to lock in your catering date on our master kitchen schedule.
        </div>
      </div>`;

  const balanceDue = Math.max(0, Number(total) - (isPrepaid ? Number(depositPaid) : 0));

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background: #0B0B0B; color: #FFFFFF; padding: 32px 20px; max-width: 600px; margin: 0 auto; border-radius: 8px;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h1 style="color: #FF4500; margin: 0 0 6px; font-size: 24px; letter-spacing: 0.5px; text-transform: uppercase;">Bigi Awasaana Catering</h1>
        <p style="color: #A1A1AA; font-size: 13px; margin: 0;">100% Hand-Slaughtered Zabiha Halal Afghan Charcoal Grill</p>
        <p style="color: #A1A1AA; font-size: 12px; margin: 4px 0 0;">18411 Victory Blvd, Reseda, CA 91335 &bull; (323) 921-1646</p>
      </div>

      <div style="background: #141416; border: 1px solid #27272A; border-radius: 6px; padding: 20px; margin-bottom: 20px;">
        <p style="font-size: 15px; color: #FFFFFF; margin-top: 0;">
          Dear <strong>${escapeHtml(clientName || 'Valued Customer')}</strong>,
        </p>
        <p style="font-size: 14px; color: #D4D4D8; line-height: 1.5;">
          Thank you for choosing Bigi Awasaana. Here is your official catering agreement and waiver link. Please click below to review your menu, specify any guest allergies or dish preferences, and sign the agreement.
        </p>

        ${statusHighlight}

        ${customNote ? `<div style="background: #18181B; border-left: 3px solid #FF4500; padding: 10px 14px; margin-bottom: 16px; font-size: 13px; color: #D4D4D8;">${escapeHtml(customNote)}</div>` : ''}

        <table style="width: 100%; border-collapse: collapse; font-size: 13.5px; margin-bottom: 12px; color: #E4E4E7;">
          <tr>
            <td style="padding: 6px 0; color: #A1A1AA;">Agreement #:</td>
            <td style="padding: 6px 0; font-family: monospace; font-weight: 700; color: #FF4500; text-align: right;">${escapeHtml(agreementNumber)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #A1A1AA;">Event Date:</td>
            <td style="padding: 6px 0; font-weight: 600; text-align: right;">${escapeHtml(eventDate || 'Date TBD')}${eventTime ? ` at ${escapeHtml(eventTime)}` : ''}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #A1A1AA;">Guest Count:</td>
            <td style="padding: 6px 0; font-weight: 600; text-align: right;">${guestCount || 20} Guests</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #A1A1AA;">Fulfillment:</td>
            <td style="padding: 6px 0; font-weight: 600; text-align: right;">${fulfillment === 'delivery' ? 'White-Glove Delivery' : 'Trailer Pickup'}</td>
          </tr>
          <tr style="border-top: 1px solid #27272A;">
            <td style="padding: 8px 0; color: #A1A1AA;">Estimated Grand Total:</td>
            <td style="padding: 8px 0; font-weight: 700; font-size: 15px; color: #FFFFFF; text-align: right;">$${Number(total).toFixed(2)}</td>
          </tr>
          ${isPrepaid ? `
          <tr>
            <td style="padding: 4px 0; color: #4ADE80;">Deposit Received:</td>
            <td style="padding: 4px 0; font-weight: 700; color: #4ADE80; text-align: right;">$${Number(depositPaid).toFixed(2)}</td>
          </tr>
          <tr>
            <td style="padding: 4px 0; color: #FF4500;">Balance Due on Event Day:</td>
            <td style="padding: 4px 0; font-weight: 700; color: #FF4500; text-align: right;">$${balanceDue.toFixed(2)}</td>
          </tr>` : `
          <tr>
            <td style="padding: 4px 0; color: #FACC15;">Deposit Required:</td>
            <td style="padding: 4px 0; font-weight: 700; color: #FACC15; text-align: right;">$${Number(depositRequired).toFixed(2)}</td>
          </tr>`}
        </table>
      </div>

      <div style="text-align: center; margin: 26px 0;">
        <a href="${waiverUrl}" style="background: #FF4500; color: #FFFFFF; text-decoration: none; padding: 14px 32px; border-radius: 6px; font-weight: 700; font-size: 15px; display: inline-block;">
          Review &amp; Sign Catering Agreement &rarr;
        </a>
      </div>

      <p style="font-size: 12px; color: #71717A; text-align: center; line-height: 1.5; margin: 0;">
        Questions or custom adjustments? Reply directly to this email or call our team at (323) 921-1646.<br>
        Hours: Monday &ndash; Saturday: 01:00 PM &ndash; 10:30 PM &bull; Sunday: Closed
      </p>
    </div>
  `;

  await transporter.sendMail({
    from: `"Bigi Awasaana Catering" <${process.env.GMAIL_EMAIL || 'bigiawasaanallc@gmail.com'}>`,
    to: recipientEmail,
    subject,
    html
  });

  return { success: true };
}

/**
 * Helper to dispatch signed digital receipt to customer & owner
 */
async function sendSignedReceiptEmail({ agreementNumber, clientInfo, event, pricing, legalProof, waiverUrl, paymentMethod }) {
  const transporter = getTransporter();
  if (!transporter) return;

  const totalFormatted = Number(pricing?.estimatedTotal || 0).toFixed(2);
  const depositPaidFormatted = Number(pricing?.depositPaid || pricing?.depositRequired || 0).toFixed(2);
  const balanceFormatted = Number(pricing?.balanceDue || Math.max(0, Number(pricing?.estimatedTotal || 0) - Number(depositPaidFormatted))).toFixed(2);

  const recipientEmail = clientInfo.email ? String(clientInfo.email).trim() : '';

  const receiptHtml = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background: #0B0B0B; color: #FFFFFF; padding: 32px 20px; max-width: 620px; margin: 0 auto; border-radius: 8px;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h1 style="color: #FF4500; margin: 0 0 6px; font-size: 24px; letter-spacing: 0.5px; text-transform: uppercase;">Catering Agreement &amp; Digital Receipt</h1>
        <p style="color: #A1A1AA; font-size: 13px; margin: 0;">Bigi Awasaana LLC &bull; 100% Hand-Slaughtered Zabiha Halal</p>
        <p style="color: #A1A1AA; font-size: 12px; margin: 4px 0 0;">18411 Victory Blvd, Reseda, CA 91335 &bull; (323) 921-1646</p>
      </div>

      <div style="background: #141416; border: 1px solid #27272A; border-radius: 6px; padding: 20px; margin-bottom: 20px;">
        <div style="display: flex; justify-content: space-between; border-bottom: 1px solid #27272A; padding-bottom: 12px; margin-bottom: 14px;">
          <div>
            <span style="font-size: 11px; text-transform: uppercase; color: #A1A1AA; font-weight: 700;">Agreement Number</span>
            <div style="font-size: 18px; font-weight: 800; color: #FF4500; font-family: monospace;">${escapeHtml(agreementNumber)}</div>
          </div>
          <div style="text-align: right;">
            <span style="font-size: 11px; text-transform: uppercase; color: #A1A1AA; font-weight: 700;">Booking Status</span>
            <div style="font-size: 14px; font-weight: 700; color: #4ADE80;">CONFIRMED &amp; SIGNED</div>
          </div>
        </div>

        <div style="margin-bottom: 14px; font-size: 13.5px; line-height: 1.6; color: #E4E4E7;">
          <div><strong>Client Name:</strong> ${escapeHtml(clientInfo.fullName || clientInfo.name)}</div>
          <div><strong>Phone:</strong> ${escapeHtml(clientInfo.phone)}</div>
          <div><strong>Event Date &amp; Time:</strong> ${escapeHtml(event?.date || 'N/A')} at ${escapeHtml(event?.time || 'N/A')}</div>
          <div><strong>Guest Count:</strong> ${event?.guestCount || 20} Guests</div>
          <div><strong>Fulfillment:</strong> ${event?.fulfillment === 'delivery' ? `White-Glove Delivery (${escapeHtml(clientInfo.confirmedAddress || event?.deliveryAddress)})` : 'Trailer Pickup (18411 Victory Blvd, Reseda)'}</div>
          <div><strong>Payment Standard:</strong> ${escapeHtml(paymentMethod || 'Pre-Paid')}</div>
        </div>

        <!-- Financial Breakdown -->
        <div style="background: #18181B; border: 1px solid #27272A; border-radius: 6px; padding: 14px; margin-bottom: 14px;">
          <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
            <tr>
              <td style="color: #A1A1AA; padding: 4px 0;">Grand Total:</td>
              <td style="text-align: right; font-weight: 700; color: #FFFFFF;">$${totalFormatted}</td>
            </tr>
            <tr>
              <td style="color: #4ADE80; padding: 4px 0;">Deposit Recorded / Paid:</td>
              <td style="text-align: right; font-weight: 700; color: #4ADE80;">$${depositPaidFormatted}</td>
            </tr>
            <tr style="border-top: 1px solid #27272A;">
              <td style="color: #FF4500; font-weight: 700; padding: 8px 0 4px;">Remaining Balance Due (Event Day):</td>
              <td style="text-align: right; font-weight: 800; font-size: 16px; color: #FF4500; padding: 8px 0 4px;">$${balanceFormatted}</td>
            </tr>
          </table>
        </div>

        <!-- Allergies -->
        ${clientInfo.allergies ? `
        <div style="background: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.3); border-radius: 6px; padding: 12px; margin-bottom: 14px; font-size: 13px; color: #FCA5A5;">
          <strong style="color: #EF4444; display: block; font-size: 11px; text-transform: uppercase; margin-bottom: 2px;">Declared Food Allergies</strong>
          ${escapeHtml(clientInfo.allergies)}
        </div>` : ''}

        <!-- Dish & Venue Notes -->
        ${(clientInfo.itemRequests || clientInfo.notes) ? `
        <div style="background: #18181B; border: 1px solid #27272A; border-radius: 6px; padding: 12px; margin-bottom: 14px; font-size: 13px; color: #D4D4D8;">
          ${clientInfo.itemRequests ? `<div style="margin-bottom: 4px;"><strong style="color: #FFF;">Dish Adjustments:</strong> ${escapeHtml(clientInfo.itemRequests)}</div>` : ''}
          ${clientInfo.notes ? `<div><strong style="color: #FFF;">Venue Notes:</strong> ${escapeHtml(clientInfo.notes)}</div>` : ''}
        </div>` : ''}

        <div style="font-size: 12px; color: #A1A1AA; border-top: 1px solid #27272A; padding-top: 10px;">
          <span>Signed electronically by <strong>${escapeHtml(clientInfo.fullName || clientInfo.name)}</strong>. $199 preparation penalty disclosure acknowledged and binding.</span>
        </div>
      </div>

      <div style="text-align: center; margin: 24px 0;">
        <a href="${waiverUrl}" style="background: #FF4500; color: #FFFFFF; text-decoration: none; padding: 13px 28px; border-radius: 6px; font-weight: 700; font-size: 15px; display: inline-block;">
          View, Print or Download Digital Receipt &rarr;
        </a>
      </div>

      <p style="font-size: 12px; color: #71717A; text-align: center; line-height: 1.5; margin: 0;">
        You can print or download this receipt directly using the link above at any time.<br>
        Bigi Awasaana LLC &bull; (323) 921-1646 &bull; Monday &ndash; Saturday: 01:00 PM &ndash; 10:30 PM &bull; Sunday: Closed
      </p>
    </div>
  `;

  // Send to client
  if (recipientEmail) {
    transporter.sendMail({
      from: `"Bigi Awasaana Catering" <${process.env.GMAIL_EMAIL || 'bigiawasaanallc@gmail.com'}>`,
      to: recipientEmail,
      subject: `Catering Agreement Confirmed & Digital Receipt (#${agreementNumber}) - Bigi Awasaana`,
      html: receiptHtml
    }).catch(err => console.warn('sendSignedReceiptEmail to client failed:', err.message));
  }

  // Send copy to restaurant owner
  transporter.sendMail({
    from: `"Bigi Awasaana Agreements" <${process.env.GMAIL_EMAIL || 'bigiawasaanallc@gmail.com'}>`,
    to: 'bigiawasaanallc@gmail.com',
    subject: `WAIVER SIGNED: ${agreementNumber} - ${clientInfo.fullName || clientInfo.name} ($${depositPaidFormatted} Deposit)`,
    html: receiptHtml
  }).catch(err => console.warn('sendSignedReceiptEmail to owner failed:', err.message));
}

/**
 * ─────────────────────────────────────────────────────────────────
 * 1. createCateringWaiver (Admin only)
 * Quick entry tool for phone or in-person catering orders.
 * ─────────────────────────────────────────────────────────────────
 */
exports.createCateringWaiver = functions.https.onCall(async (data, context) => {
  if (!isAdminContext(context)) {
    throw new functions.https.HttpsError('permission-denied', 'Admin privileges required.');
  }

  const {
    clientName,
    clientPhone,
    clientEmail,
    eventDate,
    eventTime,
    guestCount,
    fulfillment,
    deliveryAddress,
    deliveryFee,
    menuSummary,
    dishes,
    estimatedTotal,
    depositAmount,
    depositPercentage,
    depositAlreadyPaid,
    depositPaidAmount,
    depositPaymentMethod,
    sendEmailToClient,
    specialInstructions,
    notes
  } = data || {};

  if (!clientName || !clientPhone || !eventDate) {
    throw new functions.https.HttpsError('invalid-argument', 'Client Name, Phone, and Event Date are required.');
  }

  const fee = fulfillment === 'delivery' ? (Number(deliveryFee) || 0) : 0;
  const total = Number(estimatedTotal) || 0;
  if (total <= 0) {
    throw new functions.https.HttpsError('invalid-argument', 'Estimated total must be greater than $0.');
  }

  // Calculate deposit based on custom amount or percentage
  let deposit = Number(depositAmount);
  let pct = Number(depositPercentage);
  if (!(deposit > 0)) {
    pct = pct > 0 ? pct : 30;
    deposit = Math.round(total * (pct / 100) * 100) / 100;
  } else {
    pct = total > 0 ? Math.round((deposit / total) * 100) : 30;
  }

  const isPrepaid = Boolean(depositAlreadyPaid);
  const paidAmt = isPrepaid ? (Number(depositPaidAmount) > 0 ? Number(depositPaidAmount) : deposit) : 0;
  const payMethod = isPrepaid ? (depositPaymentMethod || 'cash') : null;
  const initialStatus = isPrepaid ? 'deposit_paid' : 'sent';
  const balanceDue = Math.max(0, total - (isPrepaid ? paidAmt : 0));

  const agreementNumber = generateAgreementNumber();
  const token = crypto.randomBytes(24).toString('hex');

  const agreementData = {
    agreementNumber,
    token,
    status: initialStatus,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    
    event: {
      date: String(eventDate).trim(),
      time: eventTime ? String(eventTime).trim() : '05:00 PM',
      guestCount: Number(guestCount) || 20,
      fulfillment: fulfillment === 'delivery' ? 'delivery' : 'pickup',
      deliveryAddress: deliveryAddress ? String(deliveryAddress).trim() : '',
      deliveryFee: fee,
      menuSummary: menuSummary ? String(menuSummary).trim() : '',
      dishes: Array.isArray(dishes) ? dishes : [],
      specialInstructions: specialInstructions ? String(specialInstructions).trim() : ''
    },

    pricing: {
      foodSubtotal: Math.max(0, total - fee),
      estimatedTotal: total,
      deliveryFee: fee,
      depositPercentage: pct,
      depositRequired: deposit,
      depositPaid: paidAmt,
      balanceDue: balanceDue,
      penaltyFee: 199.00
    },

    client: {
      name: String(clientName).trim(),
      phone: String(clientPhone).trim(),
      email: clientEmail ? String(clientEmail).trim() : '',
      confirmedAddress: deliveryAddress ? String(deliveryAddress).trim() : '',
      allergies: '',
      itemRequests: '',
      notes: notes ? String(notes).trim() : ''
    },

    legalProof: null,

    payment: {
      method: payMethod,
      paymentStatus: isPrepaid ? 'paid' : 'unpaid',
      squarePaymentId: null,
      cashReceivedAt: isPrepaid ? admin.firestore.FieldValue.serverTimestamp() : null,
      cashReceivedBy: isPrepaid ? (context.auth?.token?.email || 'admin') : null
    },

    security: {
      directAccessToken: token,
      ipLog: []
    }
  };

  const docRef = await db.collection('catering_agreements').add(agreementData);
  const waiverUrl = `https://www.bigiawasaana.com/waiver.html?w=${encodeURIComponent(agreementNumber)}&token=${encodeURIComponent(token)}`;

  // Dispatch email if requested
  if (sendEmailToClient && clientEmail) {
    sendWaiverLinkEmail({
      agreementNumber,
      clientName,
      eventDate,
      eventTime,
      guestCount,
      fulfillment,
      total,
      depositPaid: paidAmt,
      depositRequired: deposit,
      isPrepaid,
      waiverUrl,
      recipientEmail: clientEmail
    }).catch(err => console.warn('createCateringWaiver email dispatch error:', err.message));
  }

  return {
    success: true,
    agreementId: docRef.id,
    agreementNumber,
    token,
    waiverUrl,
    isPrepaid,
    depositPaid: paidAmt,
    balanceDue
  };
});

/**
 * ─────────────────────────────────────────────────────────────────
 * 1b. updateCateringWaiver (Admin only)
 * Allows owner to edit any existing catering agreement & waiver.
 * ─────────────────────────────────────────────────────────────────
 */
exports.updateCateringWaiver = functions.https.onCall(async (data, context) => {
  if (!isAdminContext(context)) {
    throw new functions.https.HttpsError('permission-denied', 'Admin privileges required.');
  }

  const {
    agreementId,
    agreementNumber,
    clientName,
    clientPhone,
    clientEmail,
    eventDate,
    eventTime,
    guestCount,
    fulfillment,
    deliveryAddress,
    deliveryFee,
    menuSummary,
    dishes,
    estimatedTotal,
    depositAmount,
    depositPercentage,
    depositAlreadyPaid,
    depositPaidAmount,
    depositPaymentMethod,
    sendEmailToClient,
    specialInstructions,
    notes
  } = data || {};

  if (!agreementId && !agreementNumber) {
    throw new functions.https.HttpsError('invalid-argument', 'Agreement ID or Agreement Number is required.');
  }

  let docRef;
  if (agreementId) {
    docRef = db.collection('catering_agreements').doc(agreementId);
  } else {
    const snap = await db.collection('catering_agreements')
      .where('agreementNumber', '==', String(agreementNumber).trim().toUpperCase())
      .limit(1)
      .get();
    if (snap.empty) {
      throw new functions.https.HttpsError('not-found', 'Agreement not found.');
    }
    docRef = snap.docs[0].ref;
  }

  const docSnap = await docRef.get();
  if (!docSnap.exists) {
    throw new functions.https.HttpsError('not-found', 'Agreement not found.');
  }

  const existing = docSnap.data();
  const fee = fulfillment === 'delivery' ? (Number(deliveryFee) || 0) : 0;
  const total = Number(estimatedTotal) > 0 ? Number(estimatedTotal) : (existing.pricing?.estimatedTotal || 0);
  
  // Calculate deposit
  let deposit = Number(depositAmount);
  let pct = Number(depositPercentage);
  if (!(deposit > 0)) {
    pct = pct > 0 ? pct : (existing.pricing?.depositPercentage || 30);
    deposit = Math.round(total * (pct / 100) * 100) / 100;
  } else {
    pct = total > 0 ? Math.round((deposit / total) * 100) : (depositPercentage || 30);
  }

  let depositPaid = Number(existing.pricing?.depositPaid) || 0;
  let paymentStatus = existing.payment?.paymentStatus || 'unpaid';
  let paymentMethod = existing.payment?.method || null;
  let status = existing.status || 'sent';

  if (depositAlreadyPaid !== undefined) {
    if (depositAlreadyPaid) {
      depositPaid = Number(depositPaidAmount) > 0 ? Number(depositPaidAmount) : (depositPaid > 0 ? depositPaid : deposit);
      paymentStatus = 'paid';
      paymentMethod = depositPaymentMethod || paymentMethod || 'cash';
      if (!existing.legalProof) {
        status = 'deposit_paid';
      }
    } else {
      depositPaid = 0;
      paymentStatus = 'unpaid';
      if (!existing.legalProof && status === 'deposit_paid') {
        status = 'sent';
      }
    }
  }

  const balanceDue = Math.max(0, total - depositPaid);

  const updateFields = {
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    status,
    'event.date': eventDate ? String(eventDate).trim() : existing.event?.date,
    'event.time': eventTime ? String(eventTime).trim() : (existing.event?.time || '05:00 PM'),
    'event.guestCount': Number(guestCount) || existing.event?.guestCount || 20,
    'event.fulfillment': fulfillment === 'delivery' ? 'delivery' : 'pickup',
    'event.deliveryAddress': deliveryAddress ? String(deliveryAddress).trim() : (existing.event?.deliveryAddress || ''),
    'event.deliveryFee': fee,
    'event.menuSummary': menuSummary ? String(menuSummary).trim() : (existing.event?.menuSummary || ''),
    'event.specialInstructions': specialInstructions ? String(specialInstructions).trim() : (existing.event?.specialInstructions || ''),
    'pricing.foodSubtotal': Math.max(0, total - fee),
    'pricing.estimatedTotal': total,
    'pricing.deliveryFee': fee,
    'pricing.depositPercentage': pct,
    'pricing.depositRequired': deposit,
    'pricing.depositPaid': depositPaid,
    'pricing.balanceDue': balanceDue,
    'payment.paymentStatus': paymentStatus,
    'payment.method': paymentMethod,
    'client.name': clientName ? String(clientName).trim() : existing.client?.name,
    'client.phone': clientPhone ? String(clientPhone).trim() : existing.client?.phone,
    'client.email': clientEmail !== undefined ? String(clientEmail).trim() : (existing.client?.email || ''),
    'client.confirmedAddress': deliveryAddress ? String(deliveryAddress).trim() : (existing.client?.confirmedAddress || '')
  };

  if (Array.isArray(dishes)) {
    updateFields['event.dishes'] = dishes;
  }
  if (notes !== undefined) {
    updateFields['client.notes'] = String(notes).trim();
  }

  await docRef.update(updateFields);

  const token = existing.security?.directAccessToken || existing.token || '';
  const waiverUrl = `https://www.bigiawasaana.com/waiver.html?w=${encodeURIComponent(existing.agreementNumber)}&token=${encodeURIComponent(token)}`;

  if (sendEmailToClient && (clientEmail || existing.client?.email)) {
    sendWaiverLinkEmail({
      agreementNumber: existing.agreementNumber,
      clientName: clientName || existing.client?.name,
      eventDate: eventDate || existing.event?.date,
      eventTime: eventTime || existing.event?.time,
      guestCount: guestCount || existing.event?.guestCount,
      fulfillment: fulfillment || existing.event?.fulfillment,
      total,
      depositPaid,
      depositRequired: deposit,
      isPrepaid: depositPaid > 0,
      waiverUrl,
      recipientEmail: clientEmail || existing.client?.email
    }).catch(err => console.warn('updateCateringWaiver email dispatch error:', err.message));
  }

  return {
    success: true,
    agreementId: docRef.id,
    agreementNumber: existing.agreementNumber,
    estimatedTotal: total,
    depositPaid,
    balanceDue
  };
});

/**
 * ─────────────────────────────────────────────────────────────────
 * 1c. sendCateringWaiverEmail (Admin-callable to dispatch agreement)
 * ─────────────────────────────────────────────────────────────────
 */
exports.sendCateringWaiverEmail = functions.https.onCall(async (data, context) => {
  if (!isAdminContext(context)) {
    throw new functions.https.HttpsError('permission-denied', 'Admin privileges required.');
  }

  const { agreementNumber, recipientEmail, customNote } = data || {};
  if (!agreementNumber) {
    throw new functions.https.HttpsError('invalid-argument', 'Agreement number is required.');
  }

  const cleanNumber = String(agreementNumber).trim().toUpperCase();
  const snap = await db.collection('catering_agreements')
    .where('agreementNumber', '==', cleanNumber)
    .limit(1)
    .get();

  if (snap.empty) {
    throw new functions.https.HttpsError('not-found', 'Agreement not found.');
  }

  const item = snap.docs[0].data();
  const emailToUse = recipientEmail ? String(recipientEmail).trim() : (item.client?.email || '');
  if (!emailToUse) {
    throw new functions.https.HttpsError('invalid-argument', 'Client email is required to send waiver.');
  }

  const token = item.security?.directAccessToken || item.token || '';
  const waiverUrl = `https://www.bigiawasaana.com/waiver.html?w=${encodeURIComponent(cleanNumber)}&token=${encodeURIComponent(token)}`;
  const isPrepaid = (Number(item.pricing?.depositPaid) > 0) || item.payment?.paymentStatus === 'paid';

  const res = await sendWaiverLinkEmail({
    agreementNumber: cleanNumber,
    clientName: item.client?.name,
    eventDate: item.event?.date,
    eventTime: item.event?.time,
    guestCount: item.event?.guestCount,
    fulfillment: item.event?.fulfillment,
    total: item.pricing?.estimatedTotal || 0,
    depositPaid: item.pricing?.depositPaid || 0,
    depositRequired: item.pricing?.depositRequired || 0,
    isPrepaid,
    waiverUrl,
    recipientEmail: emailToUse,
    customNote
  });

  if (!res.success) {
    throw new functions.https.HttpsError('internal', res.reason || 'Failed to dispatch email.');
  }

  return {
    success: true,
    message: `Waiver agreement email sent successfully to ${emailToUse}.`
  };
});

/**
 * ─────────────────────────────────────────────────────────────────
 * 2. lookupCateringWaiver (Client Portal access)
 * ─────────────────────────────────────────────────────────────────
 */
exports.lookupCateringWaiver = functions.https.onCall(async (data, context) => {
  const { agreementNumber, token, phone } = data || {};

  if (!agreementNumber) {
    throw new functions.https.HttpsError('invalid-argument', 'Agreement number is required.');
  }

  const cleanNumber = String(agreementNumber).trim().toUpperCase();

  const snap = await db.collection('catering_agreements')
    .where('agreementNumber', '==', cleanNumber)
    .limit(1)
    .get();

  if (snap.empty) {
    throw new functions.https.HttpsError('not-found', 'Catering agreement not found.');
  }

  const doc = snap.docs[0];
  const item = doc.data();

  // Validate security token or phone number
  let isAuthorized = false;

  if (token && item.security?.directAccessToken && token === item.security.directAccessToken) {
    isAuthorized = true;
  } else if (phone) {
    const p1 = normalizePhone(phone);
    const p2 = normalizePhone(item.client?.phone);
    if (p1.length >= 10 && p2.length >= 10 && p1.slice(-10) === p2.slice(-10)) {
      isAuthorized = true;
    }
  }

  if (!isAuthorized) {
    throw new functions.https.HttpsError('permission-denied', 'Unauthorized access. Valid security link or verified phone number required.');
  }

  // Return sanitized agreement data
  return {
    agreementNumber: item.agreementNumber,
    status: item.status,
    event: {
      date: item.event?.date || '',
      time: item.event?.time || '',
      guestCount: item.event?.guestCount || 20,
      fulfillment: item.event?.fulfillment || 'pickup',
      deliveryAddress: item.event?.deliveryAddress || '',
      deliveryFee: item.event?.deliveryFee || 0,
      menuSummary: item.event?.menuSummary || '',
      dishes: item.event?.dishes || item.dishes || []
    },
    pricing: {
      foodSubtotal: item.pricing?.foodSubtotal || 0,
      deliveryFee: item.pricing?.deliveryFee || 0,
      estimatedTotal: item.pricing?.estimatedTotal || 0,
      depositPercentage: item.pricing?.depositPercentage || 30,
      depositRequired: item.pricing?.depositRequired || 0,
      depositPaid: item.pricing?.depositPaid || 0,
      balanceDue: item.pricing?.balanceDue || 0,
      penaltyFee: item.pricing?.penaltyFee || 199.00
    },
    client: {
      name: item.client?.name || '',
      phone: item.client?.phone || '',
      email: item.client?.email || '',
      confirmedAddress: item.client?.confirmedAddress || '',
      allergies: item.client?.allergies || '',
      itemRequests: item.client?.itemRequests || '',
      notes: item.client?.notes || ''
    },
    legalProof: item.legalProof ? {
      signedName: item.legalProof.signedName || '',
      signedAt: item.legalProof.signedAt?.toDate ? item.legalProof.signedAt.toDate().toISOString() : item.legalProof.signedAt,
      signatureDataUrl: item.legalProof.signatureDataUrl || null
    } : null,
    payment: {
      method: item.payment?.method || null,
      paymentStatus: item.payment?.paymentStatus || 'unpaid',
      depositPaid: item.pricing?.depositPaid || 0,
      balanceDue: item.pricing?.balanceDue || 0
    }
  };
});

/**
 * ─────────────────────────────────────────────────────────────────
 * 3. signCateringWaiver (Client e-signature submission)
 * ─────────────────────────────────────────────────────────────────
 */
exports.signCateringWaiver = functions.https.onCall(async (data, context) => {
  const {
    agreementNumber,
    token,
    clientInfo,
    signatureDataUrl,
    paymentMethod
  } = data || {};

  if (!agreementNumber || !token) {
    throw new functions.https.HttpsError('invalid-argument', 'Agreement number and security token are required.');
  }

  if (!signatureDataUrl || !signatureDataUrl.startsWith('data:image/')) {
    throw new functions.https.HttpsError('invalid-argument', 'Valid signature drawing is required.');
  }

  if (!clientInfo || !clientInfo.fullName || !clientInfo.phone) {
    throw new functions.https.HttpsError('invalid-argument', 'Legal full name and phone number are required.');
  }

  const cleanNumber = String(agreementNumber).trim().toUpperCase();
  const snap = await db.collection('catering_agreements')
    .where('agreementNumber', '==', cleanNumber)
    .limit(1)
    .get();

  if (snap.empty) {
    throw new functions.https.HttpsError('not-found', 'Agreement not found.');
  }

  const doc = snap.docs[0];
  const item = doc.data();

  if (token !== item.security?.directAccessToken) {
    throw new functions.https.HttpsError('permission-denied', 'Invalid security token.');
  }

  // Extract client metadata for audit trail
  const ipAddress = (context.rawRequest && (context.rawRequest.headers['x-forwarded-for'] || context.rawRequest.ip)) || 'unknown';
  const userAgent = (context.rawRequest && context.rawRequest.headers['user-agent']) || 'unknown';

  const isPrepaid = (Number(item.pricing?.depositPaid) > 0) || item.payment?.paymentStatus === 'paid' || paymentMethod === 'prepaid';

  let newStatus;
  let responseMsg;
  if (isPrepaid) {
    newStatus = 'deposit_paid';
    responseMsg = 'Agreement signed successfully! Your deposit was previously recorded and your catering reservation is confirmed.';
  } else if (paymentMethod === 'cash') {
    newStatus = 'signed_cash_pending';
    responseMsg = 'Waiver signed successfully! Please visit our trailer at 18411 Victory Blvd, Reseda, CA to submit your cash deposit.';
  } else {
    newStatus = 'awaiting_card_deposit';
    responseMsg = 'Waiver signed successfully! Please complete your card deposit.';
  }

  const resolvedPaymentMethod = isPrepaid ? (item.payment?.method || 'in_person') : (paymentMethod || 'cash');

  const updateData = {
    status: newStatus,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    'client.name': String(clientInfo.fullName).trim(),
    'client.phone': String(clientInfo.phone).trim(),
    'client.email': clientInfo.email ? String(clientInfo.email).trim() : (item.client?.email || ''),
    'client.confirmedAddress': clientInfo.confirmedAddress ? String(clientInfo.confirmedAddress).trim() : (item.client?.confirmedAddress || ''),
    'client.allergies': clientInfo.allergies ? String(clientInfo.allergies).trim() : '',
    'client.itemRequests': clientInfo.itemRequests ? String(clientInfo.itemRequests).trim() : (clientInfo.specialInstructions ? String(clientInfo.specialInstructions).trim() : ''),
    'client.notes': clientInfo.notes ? String(clientInfo.notes).trim() : (item.client?.notes || ''),
    'client.specialInstructions': clientInfo.specialInstructions ? String(clientInfo.specialInstructions).trim() : (item.event?.specialInstructions || ''),
    
    legalProof: {
      signatureDataUrl,
      signedName: String(clientInfo.fullName).trim(),
      signedAt: admin.firestore.FieldValue.serverTimestamp(),
      ipAddress: String(ipAddress),
      userAgent: String(userAgent),
      termsVersion: '2026.1',
      penaltyAcknowledged: true,
      penaltyFee: 199.00
    },

    'payment.method': resolvedPaymentMethod
  };

  await doc.ref.update(updateData);

  const waiverUrl = `https://www.bigiawasaana.com/waiver.html?w=${encodeURIComponent(cleanNumber)}&token=${encodeURIComponent(token)}`;

  // Dispatch Digital Receipt to Customer & Owner
  sendSignedReceiptEmail({
    agreementNumber: cleanNumber,
    clientInfo,
    event: item.event,
    pricing: item.pricing,
    legalProof: updateData.legalProof,
    waiverUrl,
    paymentMethod: resolvedPaymentMethod
  }).catch(err => console.warn('sendSignedReceiptEmail dispatch error:', err.message));

  return {
    success: true,
    status: newStatus,
    message: responseMsg
  };
});

/**
 * ─────────────────────────────────────────────────────────────────
 * 4. payWaiverDeposit (Square Payment Processing for Downpayment)
 * ─────────────────────────────────────────────────────────────────
 */
exports.payWaiverDeposit = functions.https.onCall(async (data, context) => {
  const { agreementNumber, token, sourceId, verificationToken } = data || {};

  if (!agreementNumber || !token || !sourceId) {
    throw new functions.https.HttpsError('invalid-argument', 'Agreement number, security token, and payment sourceId are required.');
  }

  const cleanNumber = String(agreementNumber).trim().toUpperCase();
  const snap = await db.collection('catering_agreements')
    .where('agreementNumber', '==', cleanNumber)
    .limit(1)
    .get();

  if (snap.empty) {
    throw new functions.https.HttpsError('not-found', 'Agreement not found.');
  }

  const doc = snap.docs[0];
  const item = doc.data();

  if (token !== item.security?.directAccessToken) {
    throw new functions.https.HttpsError('permission-denied', 'Invalid security token.');
  }

  const total = Number(item.pricing?.estimatedTotal) || 0;
  const depositPct = Number(item.pricing?.depositPercentage) || (total > 0 ? Math.round(((item.pricing?.depositRequired || (total * 0.3)) / total) * 100) : 30);
  const depositAmount = Number(item.pricing?.depositRequired) || (Math.round(total * (depositPct / 100) * 100) / 100);

  const depositCents = BigInt(Math.round(depositAmount * 100));

  const squareClient = getSquareClient();
  const locationId = getLocationId();

  const idempotencyKey = crypto.randomUUID();

  const paymentRequest = {
    sourceId,
    idempotencyKey,
    amountMoney: {
      amount: depositCents,
      currency: 'USD'
    },
    locationId,
    note: `Catering Deposit (${depositPct}%): ${cleanNumber} - ${item.client?.name || 'Customer'}`,
    buyerEmailAddress: item.client?.email || undefined
  };

  if (verificationToken) {
    paymentRequest.verificationToken = verificationToken;
  }

  let paymentResult;
  try {
    const response = await squareClient.paymentsApi.createPayment(paymentRequest);
    paymentResult = response.result.payment;
  } catch (squareErr) {
    console.error('Square payment error:', squareErr);
    const errMsg = squareErr.errors ? squareErr.errors.map(e => e.detail).join('; ') : squareErr.message;
    throw new functions.https.HttpsError('invalid-argument', errMsg || 'Payment failed.');
  }

  const balanceDue = Math.max(0, total - depositAmount);

  // Update Agreement
  await doc.ref.update({
    status: 'deposit_paid',
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    'pricing.depositPaid': depositAmount,
    'pricing.balanceDue': balanceDue,
    'payment.paymentStatus': 'deposit_paid',
    'payment.method': 'card',
    'payment.squarePaymentId': paymentResult.id,
    'payment.receiptUrl': paymentResult.receiptUrl || null
  });

  const waiverUrl = `https://www.bigiawasaana.com/waiver.html?w=${encodeURIComponent(cleanNumber)}&token=${encodeURIComponent(token)}`;

  // Send confirmation emails
  sendSignedReceiptEmail({
    agreementNumber: cleanNumber,
    clientInfo: item.client || {},
    event: item.event,
    pricing: {
      estimatedTotal: total,
      depositPaid: depositAmount,
      balanceDue
    },
    legalProof: item.legalProof || {},
    waiverUrl,
    paymentMethod: 'Square Card'
  }).catch(err => console.warn('Square payment sendSignedReceiptEmail error:', err.message));

  return {
    success: true,
    status: 'deposit_paid',
    paymentReceipt: {
      paymentId: paymentResult.id,
      amount: depositAmount,
      balanceDue,
      receiptUrl: paymentResult.receiptUrl
    }
  };
});

/**
 * ─────────────────────────────────────────────────────────────────
 * 5. markWaiverCashReceived (Admin records cash downpayment)
 * ─────────────────────────────────────────────────────────────────
 */
exports.markWaiverCashReceived = functions.https.onCall(async (data, context) => {
  if (!isAdminContext(context)) {
    throw new functions.https.HttpsError('permission-denied', 'Admin privileges required.');
  }

  const { agreementNumber, amountReceived, notes } = data || {};
  if (!agreementNumber) {
    throw new functions.https.HttpsError('invalid-argument', 'Agreement number is required.');
  }

  const cleanNumber = String(agreementNumber).trim().toUpperCase();
  const snap = await db.collection('catering_agreements')
    .where('agreementNumber', '==', cleanNumber)
    .limit(1)
    .get();

  if (snap.empty) {
    throw new functions.https.HttpsError('not-found', 'Agreement not found.');
  }

  const doc = snap.docs[0];
  const item = doc.data();

  const total = Number(item.pricing?.estimatedTotal) || 0;
  const depositPct = Number(item.pricing?.depositPercentage) || (total > 0 ? Math.round(((item.pricing?.depositRequired || (total * 0.3)) / total) * 100) : 30);
  const paid = Number(amountReceived) > 0 ? Number(amountReceived) : (Number(item.pricing?.depositRequired) || (Math.round(total * (depositPct / 100) * 100) / 100));

  const balanceDue = Math.max(0, total - paid);

  await doc.ref.update({
    status: 'deposit_paid',
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    'pricing.depositPaid': paid,
    'pricing.balanceDue': balanceDue,
    'payment.paymentStatus': 'deposit_received',
    'payment.method': 'cash',
    'payment.cashReceivedAt': admin.firestore.FieldValue.serverTimestamp(),
    'payment.cashReceivedBy': context.auth?.token?.email || 'admin',
    'payment.notes': notes ? String(notes).trim() : ''
  });

  return {
    success: true,
    message: `Cash deposit of $${paid.toFixed(2)} recorded successfully. Agreement marked Confirmed.`,
    depositPaid: paid,
    balanceDue
  };
});

/**
 * ─────────────────────────────────────────────────────────────────
 * 6. updateCustomerCateringRequests (Client edits allergies & dish notes)
 * ─────────────────────────────────────────────────────────────────
 */
exports.updateCustomerCateringRequests = functions.https.onCall(async (data, context) => {
  const { agreementNumber, token, phone, allergies, itemRequests, venueNotes } = data || {};

  if (!agreementNumber) {
    throw new functions.https.HttpsError('invalid-argument', 'Agreement number is required.');
  }

  const cleanNumber = String(agreementNumber).trim().toUpperCase();
  const snap = await db.collection('catering_agreements')
    .where('agreementNumber', '==', cleanNumber)
    .limit(1)
    .get();

  if (snap.empty) {
    throw new functions.https.HttpsError('not-found', 'Catering agreement not found.');
  }

  const doc = snap.docs[0];
  const item = doc.data();

  // Validate security token or phone number
  let isAuthorized = false;
  if (token && item.security?.directAccessToken && token === item.security.directAccessToken) {
    isAuthorized = true;
  } else if (phone) {
    const p1 = normalizePhone(phone);
    const p2 = normalizePhone(item.client?.phone);
    if (p1.length >= 10 && p2.length >= 10 && p1.slice(-10) === p2.slice(-10)) {
      isAuthorized = true;
    }
  }

  if (!isAuthorized) {
    throw new functions.https.HttpsError('permission-denied', 'Verification token or matching phone number required.');
  }

  const updates = {
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  };

  if (allergies !== undefined) {
    updates['client.allergies'] = String(allergies).trim();
  }
  if (itemRequests !== undefined) {
    updates['client.itemRequests'] = String(itemRequests).trim();
  }
  if (venueNotes !== undefined) {
    updates['client.notes'] = String(venueNotes).trim();
  }

  await doc.ref.update(updates);

  return {
    success: true,
    message: 'Your catering requests and dietary restrictions have been successfully updated.',
    allergies: updates['client.allergies'] !== undefined ? updates['client.allergies'] : (item.client?.allergies || ''),
    itemRequests: updates['client.itemRequests'] !== undefined ? updates['client.itemRequests'] : (item.client?.itemRequests || ''),
    venueNotes: updates['client.notes'] !== undefined ? updates['client.notes'] : (item.client?.notes || '')
  };
});
