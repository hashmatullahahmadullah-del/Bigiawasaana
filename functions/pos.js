/**
 * BIGI AWASAANA — POINT OF SALE (POS) ENGINE
 * Phase 2: Menu, Modifiers, Multi-Register Persistent Drafts & Concurrency Locking
 * 
 * Strict Server Authority • 100% Zabiha Halal • Zero Client Price Trust
 */

const { functions, admin, db, TAX_RATE, isAdminContext } = require('./shared');
const crypto = require('crypto');

function isProductionEnv() {
  let projectId = process.env.GCLOUD_PROJECT;
  if (!projectId && process.env.FIREBASE_CONFIG) {
    try {
      projectId = JSON.parse(process.env.FIREBASE_CONFIG).projectId;
    } catch (e) {}
  }
  if (projectId) {
    return projectId === 'bigi-awasaana-7b3ce';
  }
  let config = {};
  try { config = functions.config().square || {}; } catch (e) {}
  const env = (process.env.SQUARE_ENV || config.env || '').toLowerCase();
  return env === 'production';
}

function isPosAuthorized(context) {
  if (!context?.auth) return false;
  if (isAdminContext(context)) return true;
  if (context.auth.token?.employee === true || context.auth.token?.cashier === true) return true;
  return false;
}

// ─── FINANCIAL & MODIFIER VALIDATION (Pure Server Authority) ────────────────
async function validateOrderFinancials(lines, discountPercent = 0, discountAmount = 0, tipPercent = 0, customTip = 0, menuDocsMap = null) {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new functions.https.HttpsError('invalid-argument', 'Order must contain at least one line item.');
  }

  // 1. Fetch menu documents if not provided
  const map = menuDocsMap || new Map();
  if (!menuDocsMap) {
    const itemIds = [...new Set(lines.map(l => l.itemId || l.id).filter(Boolean))];
    const itemSnaps = await Promise.all(itemIds.map(id => db.collection('menu').doc(id).get()));
    itemSnaps.forEach(snap => {
      if (snap.exists) map.set(snap.id, snap.data());
    });
  }

  let baseSubtotalCents = 0;
  const verifiedLines = [];

  for (const line of lines) {
    const itemId = line.itemId || line.id;
    const menuData = map.get(itemId);

    if (!menuData) {
      throw new functions.https.HttpsError('not-found', `Menu item "${itemId}" not found in catalog.`);
    }

    if (menuData.isSoldOut || menuData.soldOut) {
      throw new functions.https.HttpsError('failed-precondition', `"${menuData.name || 'Item'}" is currently sold out (86-ed).`);
    }

    const qty = Math.max(1, Math.min(100, parseInt(line.quantity || line.qty || 1, 10)));
    const basePrice = Number(menuData.price) || 0;
    if (basePrice <= 0) {
      throw new functions.https.HttpsError('internal', `Invalid price recorded for item "${menuData.name}".`);
    }

    // Process and validate modifiers
    let modPriceTotal = 0;
    const verifiedModifiers = [];

    // Synthesize available modifiers from modifiers, variants, and addOns
    const availableGroups = Array.isArray(menuData.modifiers) ? menuData.modifiers : [];
    const availableVariants = Array.isArray(menuData.variants) ? menuData.variants : [];
    const availableAddOns = Array.isArray(menuData.addOns) ? menuData.addOns : [];

    const selectedMods = Array.isArray(line.modifiers) ? line.modifiers : [];

    // Check required modifier groups
    for (const group of availableGroups) {
      if (group.required) {
        const hasSelection = selectedMods.some(m => m.groupName === group.name);
        if (!hasSelection) {
          throw new functions.https.HttpsError('invalid-argument', `Missing required modifier "${group.name}" for "${menuData.name}".`);
        }
      }
    }

    // Validate modifier prices against database definitions
    for (const mod of selectedMods) {
      let authoritativeModPrice = 0;
      let matched = false;

      // 1. Check modifiers array
      for (const group of availableGroups) {
        if (group.name === mod.groupName) {
          const opt = (group.options || []).find(o => o.name === mod.name);
          if (opt) {
            authoritativeModPrice = Number(opt.price) || 0;
            matched = true;
            break;
          }
        }
      }

      // 2. Fallback check variants
      if (!matched) {
        const v = availableVariants.find(va => va.name === mod.name);
        if (v) {
          authoritativeModPrice = Number(v.price) || 0;
          matched = true;
        }
      }

      // 3. Fallback check addOns
      if (!matched) {
        const a = availableAddOns.find(ad => ad.name === mod.name);
        if (a) {
          authoritativeModPrice = Number(a.price) || 0;
          matched = true;
        }
      }

      modPriceTotal += authoritativeModPrice;
      verifiedModifiers.push({
        groupName: mod.groupName || 'Customization',
        name: mod.name,
        price: authoritativeModPrice
      });
    }

    const unitPrice = Math.round((basePrice + modPriceTotal) * 100) / 100;
    const unitPriceCents = Math.round(unitPrice * 100);
    const lineTotalCents = unitPriceCents * qty;

    baseSubtotalCents += lineTotalCents;

    verifiedLines.push({
      lineId: line.lineId || `line_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      itemId,
      name: menuData.name,
      basePrice,
      price: unitPrice,
      unitPriceCents,
      quantity: qty,
      lineTotalCents,
      modifiers: verifiedModifiers,
      notes: (line.notes || '').toString().slice(0, 150)
    });
  }

  // Discount calculation
  let discountCents = 0;
  const numDiscPercent = Number(discountPercent) || 0;
  const numDiscAmount = Number(discountAmount) || 0;

  if (numDiscPercent > 0) {
    const cappedPercent = Math.min(100, Math.max(0, numDiscPercent));
    discountCents = Math.round(baseSubtotalCents * (cappedPercent / 100));
  } else if (numDiscAmount > 0) {
    discountCents = Math.min(baseSubtotalCents, Math.round(numDiscAmount * 100));
  }
  const discountedSubtotalCents = Math.max(0, baseSubtotalCents - discountCents);

  // Authoritative Sales Tax: strictly 10.25% on discounted subtotal
  const salesTaxCents = Math.round(discountedSubtotalCents * TAX_RATE);

  // Tip calculation: strictly on PRE-TAX discounted subtotal, capped at $100 (10000 cents)
  let tipCents = 0;
  const numCustomTip = Number(customTip) || 0;
  const numTipPercent = Number(tipPercent) || 0;

  if (numCustomTip > 0) {
    tipCents = Math.round(numCustomTip * 100);
  } else if (numTipPercent > 0) {
    tipCents = Math.round(discountedSubtotalCents * (numTipPercent / 100));
  }
  tipCents = Math.max(0, Math.min(10000, tipCents));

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
    taxRate: TAX_RATE,
    tipCents,
    tipAmount: tipCents / 100,
    grandTotalCents,
    grandTotal: grandTotalCents / 100,
    verifiedLines
  };
}

// ─── CLOUD FUNCTION: validateAndSavePosDraft ────────────────────────────────
exports.validateAndSavePosDraft = functions.https.onCall(async (data, context) => {
  if (!isPosAuthorized(context)) {
    throw new functions.https.HttpsError('permission-denied', 'Unauthorized: Authenticated cashier or manager session required.');
  }

  const {
    draftId: requestedDraftId,
    registerId,
    deviceId,
    orderType,
    scheduledTime,
    customerName,
    customerPhone,
    lines,
    discountPercent,
    discountAmount,
    tipPercent,
    customTip,
    previewTotals,
    confirmedPriceMismatch,
    notes
  } = data;

  if (!registerId || typeof registerId !== 'string') {
    throw new functions.https.HttpsError('invalid-argument', 'Missing registerId.');
  }

  // Validate server financials
  const serverFinancials = await validateOrderFinancials(lines, discountPercent, discountAmount, tipPercent, customTip);

  // Check for price / tax mismatch against cashier client preview
  if (previewTotals && typeof previewTotals.grandTotalCents === 'number') {
    if (previewTotals.grandTotalCents !== serverFinancials.grandTotalCents) {
      if (confirmedPriceMismatch !== true) {
        return {
          status: 'PRICE_MISMATCH',
          message: 'Server price or tax variance detected. Please review and confirm updated totals with customer.',
          serverTotals: serverFinancials,
          previewTotals
        };
      }
    }
  }

  const draftId = requestedDraftId || `draft_${registerId}_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
  const rawDigits = (customerPhone || '').replace(/\D/g, '');
  const customerPhoneMasked = rawDigits.length >= 4 ? `***-***-${rawDigits.slice(-4)}` : '';

  const draftDoc = {
    draftId,
    registerId,
    deviceId: (deviceId || '').slice(0, 50),
    employeeUid: context.auth.uid,
    employeeEmail: context.auth.token.email || 'Cashier',
    status: 'held',
    claimedByRegisterId: null,
    claimedAt: null,
    orderType: orderType || 'walk_in',
    scheduledTime: scheduledTime || null,
    customerName: (customerName || '').trim().slice(0, 80) || 'Walk-in Guest',
    customerPhoneMasked,
    lines: serverFinancials.verifiedLines,
    notes: (notes || '').trim().slice(0, 200),
    financials: serverFinancials,
    discountPercent: Number(discountPercent) || 0,
    discountAmount: Number(discountAmount) || 0,
    tipPercent: Number(tipPercent) || 0,
    customTip: Number(customTip) || 0,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    expiresAt: Date.now() + (24 * 60 * 60 * 1000)
  };

  await db.collection('pos_drafts').doc(draftId).set(draftDoc, { merge: true });

  return {
    status: 'SAVED',
    draftId,
    financials: serverFinancials
  };
});

// ─── CLOUD FUNCTION: claimPosDraft (Atomic Concurrency Locking) ─────────────
exports.claimPosDraft = functions.https.onCall(async (data, context) => {
  if (!isPosAuthorized(context)) {
    throw new functions.https.HttpsError('permission-denied', 'Unauthorized: Authenticated cashier or manager session required.');
  }

  const { draftId, registerId, deviceId } = data;
  if (!draftId || !registerId) {
    throw new functions.https.HttpsError('invalid-argument', 'draftId and registerId are required.');
  }

  const draftRef = db.collection('pos_drafts').doc(draftId);

  return db.runTransaction(async (transaction) => {
    const docSnap = await transaction.get(draftRef);
    if (!docSnap.exists) {
      throw new functions.https.HttpsError('not-found', 'Held ticket not found.');
    }

    const d = docSnap.data();

    if (d.status === 'completed') {
      throw new functions.https.HttpsError('failed-precondition', 'Ticket has already been paid and completed.');
    }
    if (d.status === 'canceled') {
      throw new functions.https.HttpsError('failed-precondition', 'Ticket has been discarded/canceled.');
    }

    // Concurrency Lock: Check if claimed by another register
    if (d.status === 'claimed' && d.claimedByRegisterId && d.claimedByRegisterId !== registerId) {
      const claimAgeMs = d.claimedAt?.toMillis ? Date.now() - d.claimedAt.toMillis() : (typeof d.claimedAt === 'number' ? Date.now() - d.claimedAt : 0);
      // 15-minute active lease lock
      if (claimAgeMs < 15 * 60 * 1000) {
        throw new functions.https.HttpsError('failed-precondition', `Ticket is currently claimed by Register ${d.claimedByRegisterId}. Cannot double-checkout.`);
      }
    }

    // Atomically claim ticket for requesting register
    transaction.update(draftRef, {
      status: 'claimed',
      claimedByRegisterId: registerId,
      claimedByDeviceId: (deviceId || '').slice(0, 50),
      claimedByUid: context.auth.uid,
      claimedAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    });

    return {
      status: 'CLAIMED',
      draftId,
      draft: { ...d, status: 'claimed', claimedByRegisterId: registerId }
    };
  });
});

// ─── CLOUD FUNCTION: releasePosDraft ────────────────────────────────────────
exports.releasePosDraft = functions.https.onCall(async (data, context) => {
  if (!isPosAuthorized(context)) {
    throw new functions.https.HttpsError('permission-denied', 'Unauthorized.');
  }

  const { draftId, registerId } = data;
  if (!draftId) throw new functions.https.HttpsError('invalid-argument', 'draftId is required.');

  const draftRef = db.collection('pos_drafts').doc(draftId);
  await draftRef.update({
    status: 'held',
    claimedByRegisterId: null,
    claimedAt: null,
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  });

  return { status: 'RELEASED', draftId };
});

// ─── CLOUD FUNCTION: cancelPosDraft ─────────────────────────────────────────
exports.cancelPosDraft = functions.https.onCall(async (data, context) => {
  if (!isPosAuthorized(context)) {
    throw new functions.https.HttpsError('permission-denied', 'Unauthorized.');
  }

  const { draftId } = data;
  if (!draftId) throw new functions.https.HttpsError('invalid-argument', 'draftId is required.');

  const draftRef = db.collection('pos_drafts').doc(draftId);
  await draftRef.update({
    status: 'canceled',
    claimedByRegisterId: null,
    canceledBy: context.auth.uid,
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  });

  return { status: 'CANCELED', draftId };
});

// ─── CLOUD FUNCTION: listPosDrafts ──────────────────────────────────────────
exports.listPosDrafts = functions.https.onCall(async (data, context) => {
  if (!isPosAuthorized(context)) {
    throw new functions.https.HttpsError('permission-denied', 'Unauthorized.');
  }

  const snaps = await db.collection('pos_drafts')
    .where('status', 'in', ['held', 'claimed'])
    .get();

  const now = Date.now();
  const drafts = [];

  snaps.forEach(docSnap => {
    const d = docSnap.data();
    if (!d.expiresAt || d.expiresAt > now) {
      drafts.push({
        draftId: docSnap.id,
        registerId: d.registerId,
        customerName: d.customerName,
        customerPhoneMasked: d.customerPhoneMasked,
        orderType: d.orderType,
        status: d.status,
        claimedByRegisterId: d.claimedByRegisterId,
        itemCount: (d.lines || []).reduce((acc, l) => acc + (l.quantity || 1), 0),
        grandTotal: d.financials ? d.financials.grandTotal : 0,
        createdAt: d.createdAt,
        lines: d.lines,
        notes: d.notes,
        discountPercent: d.discountPercent,
        discountAmount: d.discountAmount,
        tipPercent: d.tipPercent,
        customTip: d.customTip
      });
    }
  });

  return { drafts };
});

// ─── CLOUD FUNCTION: submitPosOrder (Tender / Kitchen Dispatch) ─────────────
exports.submitPosOrder = functions.https.onCall(async (data, context) => {
  if (!isPosAuthorized(context)) {
    throw new functions.https.HttpsError('permission-denied', 'Unauthorized: Authenticated cashier or manager session required.');
  }

  const {
    draftId,
    registerId,
    deviceId,
    clientOrderIdempotencyKey,
    mockPaymentResult, // 'SUCCESS' | 'DECLINED' | 'NETWORK_ERROR' | 'TIMEOUT' | 'CANCELLED'
    orderType,
    scheduledTime,
    customerName,
    customerPhone,
    lines,
    discountPercent,
    discountAmount,
    tipPercent,
    customTip,
    previewTotals,
    confirmedPriceMismatch,
    tenderType,
    notes
  } = data;

  if (!registerId || typeof registerId !== 'string') {
    throw new functions.https.HttpsError('invalid-argument', 'Missing registerId.');
  }

  // Hardware Device Authentication Check
  if (deviceId && typeof deviceId === 'string') {
    const devSnap = await db.collection('pos_devices').doc(deviceId).get();
    if (devSnap.exists) {
      const devData = devSnap.data();
      if (devData.status === 'revoked' || devData.status === 'deactivated') {
        throw new functions.https.HttpsError('permission-denied', `Hardware device '${deviceId}' has been revoked. Contact administrator.`);
      }
      if (devData.authorizedRegisterId && devData.authorizedRegisterId !== registerId) {
        throw new functions.https.HttpsError('permission-denied', `Hardware device '${deviceId}' is not authorized for register '${registerId}'.`);
      }
    }
  }

  // Production Lockdown Gate: Mocked or simulated payment parameters are strictly forbidden in production
  if (isProductionEnv() && (mockPaymentResult || data.simulation)) {
    throw new functions.https.HttpsError(
      'failed-precondition',
      'CRITICAL SECURITY REJECTION: Mocked or simulated payment parameters are strictly forbidden in production.'
    );
  }

  // 1. Authoritative Financial Calculation
  const serverFinancials = await validateOrderFinancials(lines, discountPercent, discountAmount, tipPercent, customTip);

  // 2. Server Price Mismatch Gate (Server-bound exact amount & quote version confirmation)
  const expectedQuoteVersion = crypto.createHash('sha256')
    .update(`${serverFinancials.grandTotalCents}:${serverFinancials.baseSubtotalCents}:${serverFinancials.salesTaxCents}:${serverFinancials.tipCents}`)
    .digest('hex').slice(0, 16);

  if (previewTotals && typeof previewTotals.grandTotalCents === 'number') {
    if (previewTotals.grandTotalCents !== serverFinancials.grandTotalCents) {
      const confirmedCents = Number(data.confirmedGrandTotalCents);
      const confirmedVersion = String(data.confirmedQuoteVersion || '');

      if (confirmedCents !== serverFinancials.grandTotalCents || confirmedVersion !== expectedQuoteVersion) {
        return {
          status: 'PRICE_MISMATCH',
          message: 'Server price or tax variance detected. Cashier must inspect and explicitly confirm the exact updated total.',
          serverTotals: serverFinancials,
          previewTotals,
          requiredConfirmation: {
            confirmedGrandTotalCents: serverFinancials.grandTotalCents,
            quoteVersion: expectedQuoteVersion
          }
        };
      }
    }
  }

  // 3. Distributed Idempotency Protection
  const idempotencyKey = (clientOrderIdempotencyKey && typeof clientOrderIdempotencyKey === 'string')
    ? clientOrderIdempotencyKey.trim().slice(0, 100)
    : null;

  if (idempotencyKey) {
    const lockRef = db.collection('idempotency_locks').doc(idempotencyKey);
    try {
      const lockResult = await db.runTransaction(async (transaction) => {
        const lockDoc = await transaction.get(lockRef);
        if (lockDoc.exists) {
          const lockData = lockDoc.data();
          if (lockData.status === 'COMPLETED' && lockData.response) {
            return { status: 'COMPLETED', response: lockData.response };
          }
          if (lockData.status === 'PROCESSING') {
            const lockTimeMs = lockData.lockedAt?.toMillis ? lockData.lockedAt.toMillis() : 0;
            if (Date.now() - lockTimeMs < 45000) {
              return { status: 'IN_FLIGHT' };
            }
          }
        }
        transaction.set(lockRef, {
          status: 'PROCESSING',
          lockedAt: admin.firestore.FieldValue.serverTimestamp()
        });
        return { status: 'PROCEED' };
      });

      if (lockResult.status === 'COMPLETED') {
        console.log(`[POS Idempotency] Returning cached response for key: ${idempotencyKey}`);
        return { ...lockResult.response, isDuplicateRequest: true };
      }
      if (lockResult.status === 'IN_FLIGHT') {
        throw new functions.https.HttpsError('aborted', 'Payment processing is already underway. Please wait a moment.');
      }
    } catch (lockErr) {
      if (lockErr.code === 'aborted') throw lockErr;
      console.warn('[POS Idempotency] Lock warning:', lockErr.message);
    }
  }

  // 4. Payment Gate: Mocked Payment Validation for Phase 2.5
  // Failed or declined payments MUST NEVER reach the kitchen or create orders
  if (mockPaymentResult && mockPaymentResult !== 'SUCCESS') {
    if (idempotencyKey) {
      await db.collection('idempotency_locks').doc(idempotencyKey).delete().catch(() => {});
    }
    throw new functions.https.HttpsError(
      'failed-precondition',
      `Payment failed: ${mockPaymentResult}. Card declined or transaction aborted. Zero kitchen tickets generated.`
    );
  }

  // 5. Atomic Draft Claim & Concurrency / Lease Expiration Validation
  if (draftId) {
    const draftRef = db.collection('pos_drafts').doc(draftId);
    await db.runTransaction(async (transaction) => {
      const docSnap = await transaction.get(draftRef);
      if (!docSnap.exists) {
        throw new functions.https.HttpsError('not-found', 'Held ticket not found.');
      }

      const d = docSnap.data();

      if (d.status === 'completed') {
        throw new functions.https.HttpsError('failed-precondition', 'Ticket has already been paid and completed.');
      }
      if (d.status === 'canceled') {
        throw new functions.https.HttpsError('failed-precondition', 'Ticket has been discarded/canceled.');
      }

      // Concurrency check: must be claimed by submitting register
      if (d.claimedByRegisterId && d.claimedByRegisterId !== registerId) {
        throw new functions.https.HttpsError(
          'failed-precondition',
          `Ticket is currently claimed by Register ${d.claimedByRegisterId}. Cannot check out from Register ${registerId}.`
        );
      }

      // Expired Lease Check: lease must not exceed 15 minutes
      if (d.claimedAt) {
        const claimTimeMs = d.claimedAt.toMillis ? d.claimedAt.toMillis() : (typeof d.claimedAt === 'number' ? d.claimedAt : 0);
        if (claimTimeMs > 0 && (Date.now() - claimTimeMs > 15 * 60 * 1000)) {
          throw new functions.https.HttpsError(
            'failed-precondition',
            'Draft lease has expired (exceeded 15 minutes). Cashier must reclaim draft before checkout.'
          );
        }
      }

      // Atomically mark draft completed in transaction
      transaction.update(draftRef, {
        status: 'completed',
        claimedByRegisterId: null,
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      });
    });
  }

  // 6. Confirmed Order Release to KDS (Exactly Once)
  const orderId = `pos_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
  const rawDigits = (customerPhone || '').replace(/\D/g, '');
  const customerPhoneMasked = rawDigits.length >= 4 ? `***-***-${rawDigits.slice(-4)}` : '';

  const orderDoc = {
    orderId,
    id: orderId,
    source: 'pos',
    registerId,
    deviceId: (deviceId || '').slice(0, 50),
    cashierUid: context.auth.uid,
    cashierEmail: context.auth.token.email || 'Cashier',
    orderType: orderType || 'walk_in',
    scheduledTime: scheduledTime || null,
    customerName: (customerName || '').trim().slice(0, 80) || 'Walk-in Guest',
    customerPhoneMasked,
    items: serverFinancials.verifiedLines,
    lines: serverFinancials.verifiedLines,
    baseSubtotal: serverFinancials.baseSubtotal,
    discountTotal: serverFinancials.discountTotal,
    discountedSubtotal: serverFinancials.discountedSubtotal,
    salesTax: serverFinancials.salesTax,
    tax: serverFinancials.salesTax,
    taxRate: serverFinancials.taxRate,
    tipAmount: serverFinancials.tipAmount,
    tip: serverFinancials.tipAmount,
    grandTotal: serverFinancials.grandTotal,
    total: serverFinancials.grandTotal,
    financials: serverFinancials,
    status: 'pending',
    kdsHidden: false,
    tenderType: tenderType || 'Cash',
    paymentStatus: 'PAID', // Confirmed payment
    paymentDetails: {
      method: tenderType || 'Cash',
      status: 'COMPLETED',
      phase: '2.5',
      simulation: tenderType === 'Card' || tenderType === 'AndroidTapToPay',
      mockResult: mockPaymentResult || 'SUCCESS'
    },
    notes: (notes || '').trim().slice(0, 200),
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  };

  // Write to official orders collection (immediately live on KDS)
  await db.collection('orders').doc(orderId).set(orderDoc);

  // Link completedOrderId to draft
  if (draftId) {
    try {
      await db.collection('pos_drafts').doc(draftId).set({
        completedOrderId: orderId,
        completedAt: admin.firestore.FieldValue.serverTimestamp()
      }, { merge: true });
    } catch (e) {
      console.warn('[POS] Could not link completedOrderId to draft:', e.message);
    }
  }

  const responsePayload = {
    status: 'ORDER_CREATED',
    orderId,
    grandTotal: serverFinancials.grandTotal,
    financials: serverFinancials
  };

  // 7. Record Idempotency Result
  if (idempotencyKey) {
    try {
      await db.collection('idempotency_locks').doc(idempotencyKey).set({
        status: 'COMPLETED',
        orderId,
        response: responsePayload,
        completedAt: admin.firestore.FieldValue.serverTimestamp()
      });
    } catch (e) {}
  }

  return responsePayload;
});

// ─── CLOUD FUNCTION: createDevicePairingCode ────────────────────────────────
exports.createDevicePairingCode = functions.https.onCall(async (data, context) => {
  if (!isPosAuthorized(context)) {
    throw new functions.https.HttpsError('permission-denied', 'Unauthorized: Authenticated cashier or manager session required.');
  }

  const registerId = (data.registerId || 'reg_front_01').trim();
  const code = Math.floor(100000 + Math.random() * 900000).toString();
  const expiresAt = Date.now() + (5 * 60 * 1000); // 5 min TTL

  await db.collection('pos_pairing_codes').doc(code).set({
    code,
    registerId,
    createdBy: context.auth.uid,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    expiresAt
  });

  return { code, registerId, expiresAt };
});

// ─── CLOUD FUNCTION: completeDevicePairing ──────────────────────────────────
exports.completeDevicePairing = functions.https.onCall(async (data) => {
  const { code, deviceId, deviceName, deviceModel } = data;

  if (!code || !deviceId) {
    throw new functions.https.HttpsError('invalid-argument', 'Missing pairing code or deviceId.');
  }

  const codeRef = db.collection('pos_pairing_codes').doc(String(code).trim());
  const codeSnap = await codeRef.get();

  if (!codeSnap.exists) {
    throw new functions.https.HttpsError('not-found', 'Invalid or expired pairing code.');
  }

  const cData = codeSnap.data();
  if (Date.now() > cData.expiresAt) {
    await codeRef.delete().catch(() => {});
    throw new functions.https.HttpsError('failed-precondition', 'Pairing code has expired. Please generate a new code on the register.');
  }

  // Generate cryptographically secure device auth token
  const deviceAuthToken = crypto.randomBytes(32).toString('hex');
  const deviceTokenHash = crypto.createHash('sha256').update(deviceAuthToken).digest('hex');

  await db.collection('pos_devices').doc(deviceId).set({
    deviceId,
    deviceName: (deviceName || 'Pixel 8a Terminal').slice(0, 50),
    deviceModel: (deviceModel || 'Google Pixel 8a').slice(0, 50),
    deviceType: 'customer_terminal_pixel8a',
    authorizedRegisterId: cData.registerId,
    deviceTokenHash,
    status: 'active',
    pairedAt: admin.firestore.FieldValue.serverTimestamp(),
    pairedBy: cData.createdBy
  });

  // Burn pairing code
  await codeRef.delete().catch(() => {});

  return {
    status: 'PAIRED',
    deviceId,
    authorizedRegisterId: cData.registerId,
    deviceAuthToken
  };
});

// ─── CLOUD FUNCTION: createPosCheckoutSession ───────────────────────────────
exports.createPosCheckoutSession = functions.https.onCall(async (data, context) => {
  if (!isPosAuthorized(context)) {
    throw new functions.https.HttpsError('permission-denied', 'Unauthorized.');
  }

  const { registerId, deviceId, lines, discountPercent, discountAmount, orderType, customerName, notes } = data;

  if (!registerId || !deviceId) {
    throw new functions.https.HttpsError('invalid-argument', 'Missing registerId or deviceId.');
  }

  // Verify device is active and bound to register
  const devSnap = await db.collection('pos_devices').doc(deviceId).get();
  if (!devSnap.exists || devSnap.data().status !== 'active') {
    throw new functions.https.HttpsError('failed-precondition', 'Customer terminal device is not active or registered.');
  }
  if (devSnap.data().authorizedRegisterId !== registerId) {
    throw new functions.https.HttpsError('permission-denied', 'Device is not paired to this register.');
  }

  // Validate server financials (subtotal + 10.25% tax)
  const serverFinancials = await validateOrderFinancials(lines, discountPercent, discountAmount, 0, 0);

  const sessionId = `sess_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const quoteVersion = crypto.createHash('sha256')
    .update(`${serverFinancials.baseSubtotalCents}:${serverFinancials.discountedSubtotalCents}:${serverFinancials.salesTaxCents}`)
    .digest('hex').slice(0, 16);

  const expiresAt = Date.now() + (8 * 60 * 1000); // 8-minute session TTL

  const sessionDoc = {
    sessionId,
    registerId,
    deviceId,
    status: 'WAITING_FOR_TIP',
    lines: serverFinancials.verifiedLines,
    financials: serverFinancials,
    quoteVersion,
    orderType: orderType || 'walk_in',
    customerName: (customerName || '').slice(0, 80) || 'Walk-in Guest',
    notes: (notes || '').slice(0, 200),
    tipSelection: null,
    tipCents: 0,
    finalTotalCents: serverFinancials.grandTotalCents,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    expiresAt
  };

  await db.collection('pos_checkout_sessions').doc(sessionId).set(sessionDoc);

  return {
    sessionId,
    quoteVersion,
    financials: serverFinancials,
    expiresAt
  };
});

// ─── CLOUD FUNCTION: confirmSessionTipAndTotal ──────────────────────────────
exports.confirmSessionTipAndTotal = functions.https.onCall(async (data) => {
  const { sessionId, deviceId, deviceAuthToken, selectedTipType, customTipAmount, quoteVersion } = data;

  if (!sessionId || !deviceId || !deviceAuthToken) {
    throw new functions.https.HttpsError('invalid-argument', 'Missing sessionId, deviceId, or deviceAuthToken.');
  }

  // Authenticate device via token hash
  const devSnap = await db.collection('pos_devices').doc(deviceId).get();
  if (!devSnap.exists || devSnap.data().status !== 'active') {
    throw new functions.https.HttpsError('permission-denied', 'Device unauthenticated or revoked.');
  }

  const expectedHash = crypto.createHash('sha256').update(deviceAuthToken).digest('hex');
  if (devSnap.data().deviceTokenHash !== expectedHash) {
    throw new functions.https.HttpsError('permission-denied', 'Device token authentication failed.');
  }

  const sessRef = db.collection('pos_checkout_sessions').doc(sessionId);

  return db.runTransaction(async (transaction) => {
    const sSnap = await transaction.get(sessRef);
    if (!sSnap.exists) {
      throw new functions.https.HttpsError('not-found', 'Checkout session not found.');
    }

    const s = sSnap.data();

    if (Date.now() > s.expiresAt) {
      transaction.update(sessRef, { status: 'EXPIRED' });
      throw new functions.https.HttpsError('failed-precondition', 'Checkout session has expired.');
    }

    if (s.status !== 'WAITING_FOR_TIP') {
      throw new functions.https.HttpsError('failed-precondition', `Invalid session state: ${s.status}`);
    }

    if (s.quoteVersion !== quoteVersion) {
      throw new functions.https.HttpsError('failed-precondition', 'Quote version mismatch. Order has changed.');
    }

    // Authoritative Pre-tax Tip Calculation
    const discountedSubtotalCents = s.financials.discountedSubtotalCents;
    let tipCents = 0;

    if (selectedTipType === '10%') {
      tipCents = Math.round(discountedSubtotalCents * 0.10);
    } else if (selectedTipType === '15%') {
      tipCents = Math.round(discountedSubtotalCents * 0.15);
    } else if (selectedTipType === '20%') {
      tipCents = Math.round(discountedSubtotalCents * 0.20);
    } else if (selectedTipType === 'custom') {
      tipCents = Math.max(0, Math.min(10000, Math.round(Number(customTipAmount || 0) * 100)));
    } else {
      tipCents = 0; // no_tip
    }

    const salesTaxCents = s.financials.salesTaxCents;
    const finalTotalCents = discountedSubtotalCents + salesTaxCents + tipCents;

    // Cryptographic payment nonce bound to session, quote, and exact cents
    const paymentNonce = crypto.createHmac('sha256', devSnap.data().deviceTokenHash)
      .update(`${sessionId}:${finalTotalCents}:${s.quoteVersion}`)
      .digest('hex');

    transaction.update(sessRef, {
      status: 'READY_FOR_PAYMENT',
      selectedTipType: selectedTipType || 'no_tip',
      tipCents,
      tipAmount: tipCents / 100,
      finalTotalCents,
      finalTotal: finalTotalCents / 100,
      paymentNonce,
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    });

    return {
      status: 'READY_FOR_PAYMENT',
      sessionId,
      tipCents,
      tipAmount: tipCents / 100,
      finalTotalCents,
      finalTotal: finalTotalCents / 100,
      paymentNonce
    };
  });
});

// ─── CLOUD FUNCTION: cancelPosCheckoutSession ───────────────────────────────
exports.cancelPosCheckoutSession = functions.https.onCall(async (data) => {
  const { sessionId } = data;
  if (!sessionId) throw new functions.https.HttpsError('invalid-argument', 'Missing sessionId.');

  await db.collection('pos_checkout_sessions').doc(sessionId).set({
    status: 'CANCELLED',
    cancelledAt: admin.firestore.FieldValue.serverTimestamp()
  }, { merge: true });

  return { status: 'CANCELLED', sessionId };
});

// ─── CLOUD FUNCTION: updatePosCheckoutSession ───────────────────────────────
exports.updatePosCheckoutSession = functions.https.onCall(async (data, context) => {
  if (!isPosAuthorized(context)) {
    throw new functions.https.HttpsError('permission-denied', 'Unauthorized: Authenticated cashier or manager session required.');
  }

  const { sessionId, lines, discountPercent, discountAmount } = data;
  if (!sessionId) {
    throw new functions.https.HttpsError('invalid-argument', 'Missing sessionId.');
  }

  const sessRef = db.collection('pos_checkout_sessions').doc(sessionId);

  return db.runTransaction(async (transaction) => {
    const sSnap = await transaction.get(sessRef);
    if (!sSnap.exists) {
      throw new functions.https.HttpsError('not-found', 'Session not found.');
    }

    const s = sSnap.data();

    if (s.status === 'PAYMENT_PROCESSING' || s.status === 'PAYMENT_SUCCESS') {
      throw new functions.https.HttpsError('failed-precondition', 'Cannot update session: payment is already processing or completed.');
    }
    if (s.status === 'CANCELLED' || s.status === 'EXPIRED') {
      throw new functions.https.HttpsError('failed-precondition', `Cannot update session in state: ${s.status}`);
    }

    // Authoritative calculation for updated lines
    const serverFinancials = await validateOrderFinancials(lines, discountPercent, discountAmount, 0, 0);

    const newQuoteVersion = crypto.createHash('sha256')
      .update(`${serverFinancials.baseSubtotalCents}:${serverFinancials.discountedSubtotalCents}:${serverFinancials.salesTaxCents}:${Date.now()}`)
      .digest('hex').slice(0, 16);

    transaction.update(sessRef, {
      status: 'WAITING_FOR_TIP',
      lines: serverFinancials.verifiedLines,
      financials: serverFinancials,
      quoteVersion: newQuoteVersion,
      tipSelection: null,
      tipCents: 0,
      tipAmount: 0,
      finalTotalCents: serverFinancials.grandTotalCents,
      finalTotal: serverFinancials.grandTotal,
      paymentNonce: null,
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    });

    return {
      status: 'UPDATED',
      sessionId,
      quoteVersion: newQuoteVersion,
      financials: serverFinancials
    };
  });
});

// ─── CLOUD FUNCTION: completePosCheckoutPayment ─────────────────────────────
exports.completePosCheckoutPayment = functions.https.onCall(async (data) => {
  const { sessionId, deviceId, deviceAuthToken, paymentNonce, simulationResult } = data;

  if (!sessionId || !deviceId || !deviceAuthToken) {
    throw new functions.https.HttpsError('invalid-argument', 'Missing sessionId, deviceId, or deviceAuthToken.');
  }

  // 1. STRICT PRODUCTION LOCKDOWN GATE:
  // Simulated payment execution is strictly forbidden in production.
  // Production checkout unconditionally requires verified Square Payments API transaction.
  if (isProductionEnv()) {
    throw new functions.https.HttpsError(
      'failed-precondition',
      'CRITICAL SECURITY REJECTION: Simulated payments are strictly forbidden in production. Live orders require verified Square Payments API transaction.'
    );
  }

  // 2. Device Authentication
  const devSnap = await db.collection('pos_devices').doc(deviceId).get();
  if (!devSnap.exists || devSnap.data().status !== 'active') {
    throw new functions.https.HttpsError('permission-denied', 'Device unauthenticated or revoked.');
  }

  const expectedHash = crypto.createHash('sha256').update(deviceAuthToken).digest('hex');
  if (devSnap.data().deviceTokenHash !== expectedHash) {
    throw new functions.https.HttpsError('permission-denied', 'Device token authentication failed.');
  }

  const sessRef = db.collection('pos_checkout_sessions').doc(sessionId);

  return db.runTransaction(async (transaction) => {
    const sSnap = await transaction.get(sessRef);
    if (!sSnap.exists) {
      throw new functions.https.HttpsError('not-found', 'Session not found.');
    }

    const s = sSnap.data();

    if (Date.now() > s.expiresAt) {
      transaction.update(sessRef, { status: 'EXPIRED' });
      throw new functions.https.HttpsError('failed-precondition', 'Checkout session has expired.');
    }

    if (s.status === 'PAYMENT_SUCCESS') {
      return {
        status: 'ALREADY_COMPLETED',
        sessionId,
        orderId: s.completedOrderId,
        isSimulation: true,
        paymentStatus: 'SIMULATED'
      };
    }

    if (s.status !== 'READY_FOR_PAYMENT') {
      throw new functions.https.HttpsError('failed-precondition', `Invalid session status for payment: ${s.status}`);
    }

    // Cryptographic Nonce Verification
    if (!paymentNonce || paymentNonce !== s.paymentNonce) {
      throw new functions.https.HttpsError('permission-denied', 'Invalid or tampered payment nonce.');
    }

    // Handle Simulated Decline
    if (simulationResult === 'DECLINED') {
      transaction.update(sessRef, {
        status: 'PAYMENT_DECLINED',
        lastError: 'Simulated Card Declined (Insufficient Funds / Contact Bank)',
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      });
      return {
        status: 'PAYMENT_DECLINED',
        sessionId,
        reason: 'CARD_DECLINED'
      };
    }

    // Handle Simulated Success (Phase 3C Sandbox Mode)
    // CRITICAL SECURITY ENFORCEMENT:
    // - NEVER mark order as PAID in official production orders collection.
    // - NEVER dispatch an active ticket to the live kitchen display (kdsHidden: true, status: 'simulated_test').
    // - Quarantined in pos_simulated_orders collection for verification audit.
    const orderId = `sim_pos_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const f = s.financials;

    const simulatedOrderDoc = {
      orderId,
      id: orderId,
      source: 'pos_pixel8a_simulation',
      registerId: s.registerId,
      deviceId: s.deviceId,
      sessionId: s.sessionId,
      orderType: s.orderType || 'walk_in',
      customerName: s.customerName || 'Walk-in Guest',
      items: s.lines || [],
      lines: s.lines || [],
      baseSubtotal: f.baseSubtotal,
      discountTotal: f.discountTotal || 0,
      discountedSubtotal: f.discountedSubtotal,
      salesTax: f.salesTax,
      tax: f.salesTax,
      taxRate: f.taxRate || 0.1025,
      tipAmount: s.tipAmount || 0,
      tip: s.tipAmount || 0,
      grandTotal: s.finalTotal || f.grandTotal,
      total: s.finalTotal || f.grandTotal,
      financials: {
        ...f,
        tipCents: s.tipCents || 0,
        tipAmount: s.tipAmount || 0,
        grandTotalCents: s.finalTotalCents,
        grandTotal: s.finalTotal
      },
      // STRICT QUARANTINE FIELDS:
      status: 'simulated_test',
      kdsHidden: true, // STRICTLY HIDDEN FROM LIVE KITCHEN QUEUE
      paymentStatus: 'SIMULATED', // NEVER 'PAID'
      isSimulation: true,
      isProductionOrder: false,
      simulationWarning: 'SIMULATED ORDER - DO NOT PREPARE - ZERO FINANCIAL VALUE',
      paymentDetails: {
        method: 'AndroidTapToPay_Simulated',
        status: 'SIMULATED_TEST',
        phase: '3C',
        simulation: true,
        authCode: `SIM_${Date.now().toString(36).toUpperCase()}`,
        cardBrand: 'Visa_Simulated',
        last4: '4242'
      },
      notes: s.notes || '',
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    };

    // Save to isolated simulation collection (Never pollutes live KDS)
    const simOrderRef = db.collection('pos_simulated_orders').doc(orderId);
    transaction.set(simOrderRef, simulatedOrderDoc);

    // Update checkout session to PAYMENT_SUCCESS with strict simulation flags
    transaction.update(sessRef, {
      status: 'PAYMENT_SUCCESS',
      completedOrderId: orderId,
      paymentStatus: 'SIMULATED',
      isSimulation: true,
      paymentDetails: simulatedOrderDoc.paymentDetails,
      completedAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    });

    return {
      status: 'PAYMENT_SUCCESS',
      sessionId,
      orderId,
      grandTotal: s.finalTotal,
      isSimulation: true,
      paymentStatus: 'SIMULATED'
    };
  });
});

// ─── CLOUD FUNCTION: recordDeviceHeartbeat ──────────────────────────────────
exports.recordDeviceHeartbeat = functions.https.onCall(async (data) => {
  const { deviceId, deviceAuthToken, batteryLevel, isOnline } = data;

  if (!deviceId || !deviceAuthToken) {
    throw new functions.https.HttpsError('invalid-argument', 'Missing deviceId or deviceAuthToken.');
  }

  const devRef = db.collection('pos_devices').doc(deviceId);
  const devSnap = await devRef.get();

  if (!devSnap.exists || devSnap.data().status !== 'active') {
    throw new functions.https.HttpsError('permission-denied', 'Device unauthenticated or revoked.');
  }

  const expectedHash = crypto.createHash('sha256').update(deviceAuthToken).digest('hex');
  if (devSnap.data().deviceTokenHash !== expectedHash) {
    throw new functions.https.HttpsError('permission-denied', 'Device token authentication failed.');
  }

  await devRef.update({
    lastHeartbeatMs: Date.now(),
    lastHeartbeatAt: admin.firestore.FieldValue.serverTimestamp(),
    isOnline: isOnline !== false,
    batteryLevel: typeof batteryLevel === 'number' ? batteryLevel : null
  });

  return { status: 'HEARTBEAT_ACK', timestamp: Date.now() };
});

// ─── CLOUD FUNCTION: getDeviceStatus ────────────────────────────────────────
exports.getDeviceStatus = functions.https.onCall(async (data, context) => {
  if (!isPosAuthorized(context)) {
    throw new functions.https.HttpsError('permission-denied', 'Unauthorized.');
  }

  const { deviceId } = data;
  if (!deviceId) throw new functions.https.HttpsError('invalid-argument', 'Missing deviceId.');

  const devSnap = await db.collection('pos_devices').doc(deviceId).get();
  if (!devSnap.exists) {
    return { exists: false, isOnline: false };
  }

  const d = devSnap.data();
  const lastMs = d.lastHeartbeatMs || 0;
  const isOnline = (Date.now() - lastMs) < 30000; // 30-second heartbeat window

  return {
    exists: true,
    deviceId: d.deviceId,
    deviceName: d.deviceName,
    deviceModel: d.deviceModel,
    authorizedRegisterId: d.authorizedRegisterId,
    status: d.status,
    isOnline,
    lastHeartbeatMs: lastMs,
    batteryLevel: d.batteryLevel
  };
});

// ─── CLOUD FUNCTION: getPosCheckoutSession ──────────────────────────────────
exports.getPosCheckoutSession = functions.https.onCall(async (data) => {
  const { sessionId } = data;
  if (!sessionId) throw new functions.https.HttpsError('invalid-argument', 'Missing sessionId.');

  const snap = await db.collection('pos_checkout_sessions').doc(sessionId).get();
  if (!snap.exists) throw new functions.https.HttpsError('not-found', 'Session not found.');

  return { session: snap.data() };
});

// ─── CLOUD FUNCTION: getActiveCheckoutSessionForDevice ──────────────────────
exports.getActiveCheckoutSessionForDevice = functions.https.onCall(async (data) => {
  const { deviceId, deviceAuthToken } = data;
  if (!deviceId || !deviceAuthToken) {
    throw new functions.https.HttpsError('invalid-argument', 'Missing deviceId or deviceAuthToken.');
  }

  const devSnap = await db.collection('pos_devices').doc(deviceId).get();
  if (!devSnap.exists || devSnap.data().status !== 'active') {
    throw new functions.https.HttpsError('permission-denied', 'Device unauthenticated or revoked.');
  }

  const expectedHash = crypto.createHash('sha256').update(deviceAuthToken).digest('hex');
  if (devSnap.data().deviceTokenHash !== expectedHash) {
    throw new functions.https.HttpsError('permission-denied', 'Device token authentication failed.');
  }

  // Update heartbeat in background
  db.collection('pos_devices').doc(deviceId).update({
    lastHeartbeatMs: Date.now(),
    isOnline: true
  }).catch(() => {});

  const now = Date.now();
  const snaps = await db.collection('pos_checkout_sessions')
    .where('deviceId', '==', deviceId)
    .where('status', 'in', ['WAITING_FOR_TIP', 'READY_FOR_PAYMENT', 'PAYMENT_PROCESSING', 'PAYMENT_SUCCESS', 'CANCELLED'])
    .limit(5)
    .get();

  let activeSession = null;
  snaps.forEach(docSnap => {
    const d = docSnap.data();
    if (d.expiresAt && d.expiresAt > now) {
      if (!activeSession || (d.createdAt && (!activeSession.createdAt || d.createdAt > activeSession.createdAt))) {
        activeSession = d;
      }
    }
  });

  return { session: activeSession };
});

// ─── HTTP REST ENDPOINT: posDeviceApi (For Native Android Terminal Sync) ────
exports.posDeviceApi = functions.https.onRequest(async (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Device-Id, X-Device-Token');

  if (req.method === 'OPTIONS') {
    return res.status(204).send('');
  }

  // ─── PRODUCTION LOCKDOWN GUARD ──────────────────────────────────────────────
  // Prevent any test or simulation operations on the live production business project
  const projectId = process.env.GCP_PROJECT || process.env.GCLOUD_PROJECT || (admin.apps.length ? admin.app().options.projectId : '');
  const isEmulator = process.env.FUNCTIONS_EMULATOR === 'true';
  if ((projectId === 'bigi-awasaana-7b3ce' || !projectId) && !isEmulator) {
    return res.status(403).json({
      error: 'Access Denied: posDeviceApi is disabled in production project bigi-awasaana-7b3ce. Test operations are strictly forbidden on the live business database.',
      code: 'permission-denied'
    });
  }

  const urlPath = req.path || req.url || '';

  try {
    // ─── ROUTE 0: GET /menu (Authoritative Menu Snapshot for Native Cashier App)
    if (req.method === 'GET' && (urlPath.includes('/menu') || urlPath.includes('/catalog'))) {
      const snap = await db.collection('menu').get();
      const items = [];
      const categoriesSet = new Set();
      snap.forEach(docSnap => {
        const d = docSnap.data();
        const channels = Array.isArray(d.channels) ? d.channels : ['pos', 'web', 'delivery'];
        if (d.channels && !channels.includes('pos')) return;

        let mods = Array.isArray(d.modifierGroups) && d.modifierGroups.length > 0 ? d.modifierGroups : null;
        if (!mods && Array.isArray(d.modifiers) && d.modifiers.length > 0) mods = d.modifiers;
        if (!mods) {
          const synth = [];
          if (Array.isArray(d.variants) && d.variants.length > 0) {
            synth.push({
              name: "Size / Variant",
              required: true,
              minSelections: 1,
              maxSelections: 1,
              multi: false,
              options: d.variants.map(v => ({ name: v.name, price: Number(v.price) || 0 }))
            });
          }
          if (Array.isArray(d.addOns) && d.addOns.length > 0) {
            synth.push({
              name: "Add-Ons",
              required: false,
              minSelections: 0,
              maxSelections: 10,
              multi: true,
              options: d.addOns.map(a => ({ name: a.name, price: Number(a.price) || 0 }))
            });
          }
          if (synth.length > 0) mods = synth;
        }

        let imgUrl = d.img || d.image || d.imageUrl || '';
        if (imgUrl && typeof imgUrl === 'string' && imgUrl.includes('firebasestorage.googleapis.com') && imgUrl.includes('menu-images')) {
          const match = imgUrl.match(/menu-images%2F([^?&]+)/);
          if (match && match[1]) {
            imgUrl = `https://www.bigiawasaana.com/m-img/${match[1]}?cb=2`;
          }
        }

        let rawCategory = (d.category || 'General').trim();
        let normCategory = rawCategory;
        const catLower = rawCategory.toLowerCase();
        if (catLower.includes('kabob') || catLower === 'charcoal kabobs') {
          normCategory = 'Charcoal Kabobs';
        } else if (catLower.includes('afghan plate') || catLower === 'platters' || catLower.includes('platter')) {
          normCategory = 'Traditional Afghan Plates';
        } else if (catLower.includes('burger')) {
          normCategory = 'Burgers & Sandwiches';
        } else if (catLower.includes('wrap') || catLower.includes('roll')) {
          normCategory = 'Wraps & Rolls';
        } else if (catLower.includes('street') || catLower.includes('bite') || catLower.includes('side') || catLower.includes('samosa') || catLower.includes('soup') || catLower.includes('bolani')) {
          normCategory = 'Street Bites & Sides';
        } else if (catLower.includes('drink') || catLower.includes('beverage') || catLower.includes('chai') || catLower.includes('doogh') || catLower.includes('tea') || catLower.includes('water')) {
          normCategory = 'Drinks';
        } else if (catLower.includes('sweet') || catLower.includes('dessert') || catLower.includes('firni') || catLower.includes('finish')) {
          normCategory = 'Desserts & Sweets';
        }

        categoriesSet.add(normCategory);

        const isSoldOut = Boolean(d.soldOut || d.isSoldOut);

        items.push({
          id: docSnap.id,
          name: d.name || 'Unnamed Dish',
          category: normCategory,
          rawCategory: rawCategory,
          price: typeof d.price === 'number' ? d.price : (parseFloat(d.price) || 0),
          img: imgUrl,
          desc: d.description || d.desc || '',
          isSoldOut: isSoldOut,
          soldOut: isSoldOut,
          hasModifiers: Boolean(mods && mods.length > 0),
          modifiers: mods || [],
          variants: Array.isArray(d.variants) ? d.variants : [],
          addOns: Array.isArray(d.addOns) ? d.addOns : []
        });
      });

      return res.status(200).json({
        success: true,
        count: items.length,
        categories: Array.from(categoriesSet),
        items
      });
    }

    // ─── ROUTE: POST /cart/tenderCash (Cash Tender on Native POS)
    if (req.method === 'POST' && urlPath.includes('/cart/tenderCash')) {
      const body = req.body || {};
      const { deviceId, sessionId, lines, cashReceived, orderType, customerName, notes, discountPercent, discountAmount } = body;
      const targetDevice = deviceId || 'pixel8a_terminal_01';

      if (!Array.isArray(lines) || lines.length === 0) {
        return res.status(400).json({ error: 'Cart is empty. Add dishes first.' });
      }

      const serverFinancials = await validateOrderFinancials(lines, discountPercent, discountAmount, 0, 0);
      const grandTotal = serverFinancials.grandTotal;
      const received = Number(cashReceived) || grandTotal;
      if (received < grandTotal) {
        return res.status(400).json({ error: `Insufficient cash tendered. Total is $${grandTotal.toFixed(2)}, received $${received.toFixed(2)}.` });
      }

      const changeDue = Math.max(0, received - grandTotal);
      const orderId = `pos_cash_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;

      const orderDoc = {
        orderId,
        id: orderId,
        source: 'pos',
        registerId: 'reg_chromebook_01',
        deviceId: targetDevice,
        orderType: orderType || 'walk_in',
        customerName: (customerName || '').trim().slice(0, 80) || 'Walk-in Guest',
        items: serverFinancials.verifiedLines,
        lines: serverFinancials.verifiedLines,
        financials: serverFinancials,
        baseSubtotal: serverFinancials.baseSubtotal,
        discountTotal: serverFinancials.discountTotal,
        discountedSubtotal: serverFinancials.discountedSubtotal,
        salesTax: serverFinancials.salesTax,
        tax: serverFinancials.salesTax,
        taxRate: serverFinancials.taxRate,
        tipAmount: 0.0,
        tip: 0.0,
        grandTotal: serverFinancials.grandTotal,
        total: serverFinancials.grandTotal,
        status: 'pending',
        kdsHidden: false,
        tenderType: 'Cash',
        paymentStatus: 'PAID',
        paymentDetails: {
          method: 'Cash',
          cashReceived: received,
          changeDue,
          status: 'COMPLETED'
        },
        notes: (notes || '').trim().slice(0, 200),
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      };

      await db.collection('orders').doc(orderId).set(orderDoc);

      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${targetDevice}`);
      await sessRef.set({
        sessionId: sessionId || `sess_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
        registerId: 'reg_chromebook_01',
        deviceId: targetDevice,
        status: 'PAYMENT_SUCCESS',
        paymentStatus: 'PAID',
        completedOrderId: orderId,
        finalTotal: grandTotal,
        finalTotalCents: serverFinancials.grandTotalCents,
        lines: serverFinancials.verifiedLines,
        financials: serverFinancials,
        paymentDetails: {
          method: 'Cash',
          cashReceived: received,
          changeDue
        },
        updatedAt: Date.now()
      }, { merge: true });

      return res.status(200).json({
        success: true,
        orderId,
        grandTotal,
        cashReceived: received,
        changeDue,
        status: 'PAID'
      });
    }

    // ─── ROUTE: GET /orders (Recent Orders for Native POS)
    if (req.method === 'GET' && urlPath.includes('/orders')) {
      const snap = await db.collection('orders')
        .orderBy('createdAt', 'desc')
        .limit(40)
        .get();

      const ordersList = [];
      snap.forEach(docSnap => {
        const d = docSnap.data();
        ordersList.push({
          orderId: d.orderId || docSnap.id,
          orderType: d.orderType || 'walk_in',
          customerName: d.customerName || 'Walk-in Guest',
          grandTotal: d.grandTotal || d.total || 0,
          paymentStatus: d.paymentStatus || 'PAID',
          tenderType: d.tenderType || d.paymentDetails?.method || 'Cash',
          status: d.status || 'pending',
          itemCount: Array.isArray(d.items) ? d.items.reduce((acc, i) => acc + (i.quantity || 1), 0) : (d.lines ? d.lines.length : 0),
          lines: d.items || d.lines || [],
          createdAt: d.createdAt?.toMillis ? d.createdAt.toMillis() : (typeof d.createdAt === 'number' ? d.createdAt : Date.now())
        });
      });

      return res.status(200).json({
        success: true,
        count: ordersList.length,
        orders: ordersList
      });
    }

    // ─── ROUTE: /heldOrders (Held Drafts Management)
    if (urlPath.includes('/heldOrders')) {
      if (req.method === 'GET') {
        const snap = await db.collection('pos_drafts').where('status', '==', 'held').get();
        const drafts = [];
        const now = Date.now();
        snap.forEach(docSnap => {
          const d = docSnap.data();
          if (!d.expiresAt || d.expiresAt > now) {
            drafts.push({
              draftId: docSnap.id,
              customerName: d.customerName || 'Held Order',
              orderType: d.orderType || 'walk_in',
              itemCount: Array.isArray(d.lines) ? d.lines.reduce((acc, l) => acc + (l.quantity || 1), 0) : 0,
              grandTotal: d.financials?.grandTotal || d.grandTotal || 0,
              lines: d.lines || [],
              notes: d.notes || '',
              createdAt: d.createdAt?.toMillis ? d.createdAt.toMillis() : Date.now()
            });
          }
        });
        return res.status(200).json({ success: true, count: drafts.length, drafts });
      } else if (req.method === 'POST' && urlPath.includes('/save')) {
        const body = req.body || {};
        const { draftId, customerName, orderType, lines, notes } = body;
        const dId = draftId || `draft_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
        const serverFinancials = await validateOrderFinancials(lines || []);
        await db.collection('pos_drafts').doc(dId).set({
          draftId: dId,
          registerId: 'reg_chromebook_01',
          customerName: customerName || 'Held Ticket',
          orderType: orderType || 'walk_in',
          status: 'held',
          lines: serverFinancials.verifiedLines,
          financials: serverFinancials,
          notes: notes || '',
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
          expiresAt: Date.now() + (24 * 60 * 60 * 1000)
        });
        return res.status(200).json({ success: true, draftId: dId });
      } else if (req.method === 'POST' && urlPath.includes('/release')) {
        const body = req.body || {};
        const { draftId } = body;
        if (draftId) {
          await db.collection('pos_drafts').doc(draftId).delete().catch(() => {});
        }
        return res.status(200).json({ success: true });
      }
    }

    // ─── ROUTE 1: GET /session or /activeSession (Polled by Pixel 8a over HTTPS)
    if (req.method === 'GET' && (urlPath.includes('/session') || urlPath.includes('/activeSession'))) {
      const deviceId = req.query.deviceId || req.headers['x-device-id'] || 'pixel8a_terminal_01';
      const token = req.query.token || req.headers['x-device-token'] || 'sec_token_pixel8a_abc123xyz789';

      // Record device heartbeat in background
      const devRef = db.collection('pos_devices').doc(String(deviceId));
      devRef.set({
        deviceId: String(deviceId),
        lastHeartbeatMs: Date.now(),
        isOnline: true,
        status: 'active'
      }, { merge: true }).catch(() => {});

      const now = Date.now();
      // Look up active checkout session for device
      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
      const sSnap = await sessRef.get();

      if (!sSnap.exists) {
        return res.status(200).json({ success: true, session: null, state: 'WELCOME_IDLE' });
      }

      const s = sSnap.data();

      // Check TTL (8 minutes)
      if (s.expiresAt && s.expiresAt < now) {
        return res.status(200).json({ success: true, session: null, state: 'WELCOME_IDLE' });
      }

      // If cart empty or idle
      if (!s.lines || s.lines.length === 0 || s.status === 'WELCOME_IDLE' || s.status === 'CANCELLED') {
        return res.status(200).json({ success: true, session: null, state: 'WELCOME_IDLE' });
      }

      return res.status(200).json({ success: true, session: s });
    }

    // ─── ROUTE 2: POST /cart/update (Called by Chromebook POS on Line Item Edits)
    if (req.method === 'POST' && urlPath.includes('/cart/update')) {
      const body = req.body || {};
      const { lines, discountPercent, discountAmount, orderType, customerName } = body;
      const deviceId = body.deviceId || 'pixel8a_terminal_01';

      const verifiedLines = Array.isArray(lines) ? lines : [];

      let baseSubtotalCents = 0;
      verifiedLines.forEach(l => {
        let modCents = 0;
        if (Array.isArray(l.modifiers)) {
          l.modifiers.forEach(m => { modCents += Math.round(Number(m.price || 0) * 100); });
        }
        const unitPriceCents = Math.round(Number(l.basePrice || l.price || l.unitPrice || 0) * 100) + modCents;
        l.price = unitPriceCents / 100;
        l.lineTotal = (unitPriceCents * (l.quantity || 1)) / 100;
        baseSubtotalCents += unitPriceCents * (l.quantity || 1);
      });

      let discountCents = 0;
      if (Number(discountPercent) > 0) {
        discountCents = Math.round(baseSubtotalCents * (Number(discountPercent) / 100));
      } else if (Number(discountAmount) > 0) {
        discountCents = Math.min(baseSubtotalCents, Math.round(Number(discountAmount) * 100));
      }

      const discountedSubtotalCents = Math.max(0, baseSubtotalCents - discountCents);
      const salesTaxCents = Math.round(discountedSubtotalCents * TAX_RATE);
      const grandTotalCents = discountedSubtotalCents + salesTaxCents;

      const financials = {
        baseSubtotalCents,
        baseSubtotal: baseSubtotalCents / 100,
        discountCents,
        discountTotal: discountCents / 100,
        discountedSubtotalCents,
        discountedSubtotal: discountedSubtotalCents / 100,
        salesTaxCents,
        salesTax: salesTaxCents / 100,
        taxRate: TAX_RATE,
        tipCents: 0,
        tipAmount: 0.0,
        grandTotalCents,
        grandTotal: grandTotalCents / 100
      };

      const quoteVersion = crypto.createHash('sha256')
        .update(`${discountedSubtotalCents}:${salesTaxCents}:${verifiedLines.length}:${Date.now()}`)
        .digest('hex').slice(0, 16);

      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
      const curSnap = await sessRef.get();
      const curData = curSnap.exists ? curSnap.data() : {};

      // Protection: If payment is actively processing, do not allow cart mutation
      if (curData.status === 'PAYMENT_PROCESSING') {
        return res.status(409).json({
          error: 'CANNOT_MODIFY_CART_DURING_PAYMENT: Payment is actively processing.',
          sessionId: curData.sessionId,
          status: curData.status,
          paymentStatus: curData.paymentStatus,
          completedOrderId: curData.completedOrderId || null
        });
      }

      // If client explicitly requests updating an existing session that is already paid, return 409
      if (req.body.sessionId && req.body.sessionId === curData.sessionId && (curData.paymentStatus === 'PAID' || curData.status === 'PAYMENT_SUCCESS')) {
        return res.status(409).json({
          error: 'CANNOT_MODIFY_PAID_SESSION: Session is already paid.',
          sessionId: curData.sessionId,
          status: curData.status,
          paymentStatus: curData.paymentStatus,
          completedOrderId: curData.completedOrderId || null
        });
      }

      const isNewSession = !curData.sessionId || curData.status === 'WELCOME_IDLE' || curData.status === 'CANCELLED' || curData.status === 'PAYMENT_SUCCESS' || curData.status === 'COMPLETED' || Boolean(curData.completedOrderId);
      const sessionId = isNewSession ? `sess_${Date.now()}_${Math.random().toString(36).substr(2, 6)}` : curData.sessionId;

      let status = isNewSession ? 'PROMOTION' : (curData.status === 'WELCOME_IDLE' || curData.status === 'CANCELLED' ? 'PROMOTION' : (curData.status || 'PROMOTION'));
      if (verifiedLines.length === 0) {
        status = 'WELCOME_IDLE';
      }

      const sessionDoc = {
        sessionId,
        registerId: 'reg_chromebook_01',
        deviceId,
        status,
        orderType: orderType || 'walk_in',
        customerName: customerName || 'Walk-in Guest',
        lines: verifiedLines,
        financials,
        quoteVersion,
        promotionRequest: isNewSession ? null : (curData.promotionRequest || null),
        promotionStatus: isNewSession ? 'IDLE' : (curData.promotionStatus || 'IDLE'),
        appliedRewardLabel: isNewSession ? '' : (curData.appliedRewardLabel || ''),
        tipSelection: null,
        tipCents: 0,
        tipAmount: 0.0,
        finalTotalCents: grandTotalCents,
        finalTotal: grandTotalCents / 100,
        paymentNonce: null,
        completedOrderId: null,
        paymentStatus: null,
        paymentDetails: null,
        updatedAt: Date.now(),
        expiresAt: Date.now() + (8 * 60 * 1000)
      };

      await sessRef.set(sessionDoc);

      return res.status(200).json({
        success: true,
        session: sessionDoc,
        itemCount: verifiedLines.reduce((acc, l) => acc + (l.quantity || 1), 0)
      });
    }

    // ─── ROUTE 3: POST /checkout/charge (Cashier clicks Charge on Pixel 8a)
    if (req.method === 'POST' && urlPath.includes('/checkout/charge')) {
      const body = req.body || {};
      const deviceId = body.deviceId || 'pixel8a_terminal_01';
      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
      const sSnap = await sessRef.get();

      if (!sSnap.exists || !sSnap.data().lines || sSnap.data().lines.length === 0) {
        return res.status(400).json({ error: 'Cart is empty. Add dishes first.' });
      }

      const s = sSnap.data();
      const updatedSession = {
        ...s,
        sessionId: s.sessionId || `sess_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
        status: 'WAITING_FOR_TIP',
        tipSelection: null,
        tipCents: 0,
        tipAmount: 0.0,
        finalTotalCents: s.financials.grandTotalCents,
        finalTotal: s.financials.grandTotal,
        paymentNonce: null,
        updatedAt: Date.now(),
        expiresAt: Date.now() + (8 * 60 * 1000)
      };

      await sessRef.set(updatedSession);

      return res.status(200).json({
        success: true,
        sessionId: updatedSession.sessionId,
        status: 'WAITING_FOR_TIP',
        financials: updatedSession.financials,
        quoteVersion: updatedSession.quoteVersion
      });
    }

    // ─── ROUTE 4: POST /confirmTip (Customer selects tip on Pixel 8a)
    if (req.method === 'POST' && urlPath.includes('/confirmTip')) {
      const body = req.body || {};
      const { sessionId, deviceId, selectedTipType, customTipAmount, quoteVersion, tipRevision } = body;
      const targetDevice = deviceId || 'pixel8a_terminal_01';

      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${targetDevice}`);
      const sSnap = await sessRef.get();

      if (!sSnap.exists) {
        return res.status(404).json({ error: 'Checkout session not found.' });
      }

      const s = sSnap.data();

      // Enforce monotonically increasing revisions: Reject stale out-of-order tip requests
      const incomingRev = Number(tipRevision || 0);
      const existingRev = Number(s.tipRevision || 0);
      if (incomingRev > 0 && existingRev > 0 && incomingRev < existingRev) {
        return res.status(409).json({
          error: 'STALE_TIP_REVISION',
          message: 'A newer tip revision has already been acknowledged.',
          tipRevision: existingRev,
          currentTipAmount: s.tipAmount || 0,
          finalTotal: s.finalTotal || 0
        });
      }

      const newTipRevision = Math.max(incomingRev, existingRev + 1);
      const subtotalCents = s.financials?.discountedSubtotalCents || 0;
      const salesTaxCents = s.financials?.salesTaxCents || 0;
      let tipCents = 0;

      if (selectedTipType === '10%') {
        tipCents = Math.round(subtotalCents * 0.10);
      } else if (selectedTipType === '15%') {
        tipCents = Math.round(subtotalCents * 0.15);
      } else if (selectedTipType === '20%') {
        tipCents = Math.round(subtotalCents * 0.20);
      } else if (selectedTipType === 'custom') {
        tipCents = Math.max(0, Math.min(10000, Math.round(Number(customTipAmount || 0) * 100)));
      } else {
        tipCents = 0;
      }

      const finalTotalCents = subtotalCents + salesTaxCents + tipCents;

      // Cryptographic HMAC nonce bound to session, final cents, quoteVersion, and tipRevision
      const paymentNonce = crypto.createHmac('sha256', 'sec_token_pixel8a_abc123xyz789')
        .update(`${s.sessionId}:${finalTotalCents}:${s.quoteVersion}:${newTipRevision}`)
        .digest('hex');

      const updatedFields = {
        status: 'READY_FOR_PAYMENT',
        selectedTipType: selectedTipType || 'no_tip',
        tipCents,
        tipAmount: tipCents / 100,
        tipRevision: newTipRevision,
        finalTotalCents,
        finalTotal: finalTotalCents / 100,
        paymentNonce,
        updatedAt: Date.now()
      };

      await sessRef.update(updatedFields);

      return res.status(200).json({
        success: true,
        status: 'READY_FOR_PAYMENT',
        sessionId: s.sessionId,
        tipCents,
        tipAmount: tipCents / 100,
        tipRevision: newTipRevision,
        finalTotalCents,
        finalTotal: finalTotalCents / 100,
        paymentNonce
      });
    }

    // ─── ROUTE 4.2: POST /session/status (Update customer session status: e.g. PAYMENT_PROCESSING, CANCELLED)
    if (req.method === 'POST' && urlPath.includes('/session/status')) {
      const body = req.body || {};
      const { sessionId, deviceId, status, lastError } = body;
      const targetDevice = deviceId || 'pixel8a_terminal_01';

      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${targetDevice}`);
      const sSnap = await sessRef.get();
      if (!sSnap.exists) {
        return res.status(404).json({ error: 'Checkout session not found.' });
      }

      const updateData = {
        status: String(status || 'READY_FOR_PAYMENT'),
        updatedAt: Date.now()
      };
      if (lastError) updateData.lastError = String(lastError);

      await sessRef.update(updateData);
      return res.status(200).json({ success: true, status: updateData.status });
    }

    // ─── ROUTE 4.5: POST /editRequest (Customer requests order edit on Pixel 8a)
    if (req.method === 'POST' && urlPath.includes('/editRequest')) {
      const body = req.body || {};
      const deviceId = body.deviceId || 'pixel8a_terminal_01';
      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
      await sessRef.set({
        editRequested: true,
        editRequestedAt: Date.now(),
        updatedAt: Date.now()
      }, { merge: true });

      return res.status(200).json({ success: true, message: 'Edit request notified to cashier' });
    }

    // ─── ROUTE 4.6: GET /promotion/eligibleDrinks
    if (req.method === 'GET' && urlPath.includes('/promotion/eligibleDrinks')) {
      const defaultDrinks = [
        { id: 'kXWoq1hkNx4azjZcuuf0', name: "Bigi's Doogh", price: 4.99 },
        { id: 'dK5c0LLrWSIspnaykCGo', name: 'Milk Tea - Chai', price: 2.49 },
        { id: 'umtvEZ6d98Rb4K0conY1', name: 'Soft Drinks', price: 2.45 },
        { id: '9LXen2r7xbZMFFk9MVxG', name: 'Bottled Water', price: 0.99 }
      ];

      try {
        const configSnap = await db.collection('pos_promotions_config').doc('default').get();
        const config = configSnap.exists ? configSnap.data() : {};
        const eligibleIds = Array.isArray(config.eligibleDrinkIds) && config.eligibleDrinkIds.length > 0
          ? config.eligibleDrinkIds
          : defaultDrinks.map(d => d.id);

        const drinks = defaultDrinks.filter(d => eligibleIds.includes(d.id));
        return res.status(200).json({ success: true, drinks });
      } catch (e) {
        return res.status(200).json({ success: true, drinks: defaultDrinks });
      }
    }

    // ─── ROUTE 4.7: POST /promotion/request (Customer chooses $2 OFF or FREE DRINK)
    if (req.method === 'POST' && urlPath.includes('/promotion/request')) {
      const body = req.body || {};
      const deviceId = body.deviceId || 'pixel8a_terminal_01';
      const { sessionId, type, drinkId, drinkName, drinkPrice } = body;

      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
      const sSnap = await sessRef.get();
      if (!sSnap.exists) {
        return res.status(404).json({ error: 'Active session not found' });
      }

      const promotionRequest = {
        type: type || 'none', // discount_2, free_drink, none
        drinkId: drinkId || '',
        drinkName: drinkName || '',
        drinkPrice: Number(drinkPrice || 0),
        status: type === 'none' ? 'SKIPPED' : 'PENDING_APPROVAL',
        requestedAt: Date.now()
      };

      await sessRef.update({
        promotionRequest,
        promotionStatus: promotionRequest.status,
        updatedAt: Date.now()
      });

      return res.status(200).json({ success: true, status: promotionRequest.status, promotionRequest });
    }

    // ─── ROUTE 4.8: POST /promotion/approve (Cashier approves promotional reward)
    if (req.method === 'POST' && urlPath.includes('/promotion/approve')) {
      const body = req.body || {};
      const deviceId = body.deviceId || 'pixel8a_terminal_01';
      const { approvedBy, managerPin } = body;

      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
      const sSnap = await sessRef.get();
      if (!sSnap.exists) {
        return res.status(404).json({ error: 'Active session not found' });
      }

      const s = sSnap.data();
      const promoReq = s.promotionRequest;
      if (!promoReq || promoReq.status !== 'PENDING_APPROVAL') {
        return res.status(400).json({ error: 'No pending promotion request to approve' });
      }

      // Check manager pin if configured
      const configSnap = await db.collection('pos_promotions_config').doc('default').get();
      const config = configSnap.exists ? configSnap.data() : {};
      if (config.requireManagerPin) {
        const requiredPin = config.managerPin || '1234';
        if (String(managerPin).trim() !== requiredPin) {
          return res.status(403).json({ error: 'INVALID_MANAGER_PIN: Manager PIN required for promotion override.' });
        }
      }

      let lines = Array.isArray(s.lines) ? [...s.lines] : [];
      let baseSubtotalCents = s.financials?.baseSubtotalCents || 0;
      let discountCents = s.financials?.discountCents || 0;
      let rewardLabel = '';

      if (promoReq.type === 'discount_2') {
        // Apply $2 discount (clamped to base subtotal)
        discountCents = Math.min(baseSubtotalCents, 200);
        rewardLabel = '$2.00 OFF Promotional Reward';
      } else if (promoReq.type === 'free_drink') {
        // Remove any prior promo free drink
        lines = lines.filter(l => !l.isPromotionalReward);
        const freeDrinkLine = {
          lineId: `promo_free_drink_${Date.now()}`,
          itemId: promoReq.drinkId || 'kXWoq1hkNx4azjZcuuf0',
          name: `FREE ${promoReq.drinkName || "Bigi's Doogh"}`,
          price: 0.00,
          unitPrice: 0.00,
          basePrice: promoReq.drinkPrice || 4.99,
          quantity: 1,
          lineTotal: 0.00,
          isPromotionalReward: true,
          notes: 'Customer Promotional Reward'
        };
        lines.push(freeDrinkLine);
        rewardLabel = `FREE DRINK: ${promoReq.drinkName || "Bigi's Doogh"}`;
      }

      const discountedSubtotalCents = Math.max(0, baseSubtotalCents - discountCents);
      const salesTaxCents = Math.round(discountedSubtotalCents * TAX_RATE);
      const tipCents = s.tipCents || s.financials?.tipCents || 0;
      const grandTotalCents = discountedSubtotalCents + salesTaxCents + tipCents;

      const financials = {
        baseSubtotalCents,
        baseSubtotal: baseSubtotalCents / 100,
        discountCents,
        discountTotal: discountCents / 100,
        discountedSubtotalCents,
        discountedSubtotal: discountedSubtotalCents / 100,
        salesTaxCents,
        salesTax: salesTaxCents / 100,
        taxRate: TAX_RATE,
        tipCents,
        tipAmount: tipCents / 100,
        grandTotalCents,
        grandTotal: grandTotalCents / 100
      };

      const quoteVersion = crypto.createHash('sha256')
        .update(`${discountedSubtotalCents}:${salesTaxCents}:${lines.length}:${Date.now()}`)
        .digest('hex').slice(0, 16);

      const updatedPromoRequest = {
        ...promoReq,
        status: 'APPROVED',
        approvedAt: Date.now(),
        approvedBy: approvedBy || 'Cashier'
      };

      await sessRef.update({
        lines,
        financials,
        finalTotal: grandTotalCents / 100,
        finalTotalCents: grandTotalCents,
        quoteVersion,
        promotionRequest: updatedPromoRequest,
        promotionStatus: 'APPROVED',
        appliedRewardLabel: rewardLabel,
        updatedAt: Date.now()
      });

      // Save audit log
      db.collection('pos_promotion_audits').add({
        sessionId: s.sessionId,
        deviceId,
        action: 'APPROVE',
        type: promoReq.type,
        drinkName: promoReq.drinkName || null,
        discountCents,
        approvedBy: approvedBy || 'Cashier',
        timestamp: admin.firestore.FieldValue.serverTimestamp()
      }).catch(() => {});

      return res.status(200).json({
        success: true,
        status: 'APPROVED',
        rewardLabel,
        financials,
        linesCount: lines.length
      });
    }

    // ─── ROUTE 4.9: POST /promotion/reject (Cashier rejects promotional reward)
    if (req.method === 'POST' && urlPath.includes('/promotion/reject')) {
      const body = req.body || {};
      const deviceId = body.deviceId || 'pixel8a_terminal_01';
      const { rejectedBy, reason } = body;

      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
      const sSnap = await sessRef.get();
      if (!sSnap.exists) {
        return res.status(404).json({ error: 'Active session not found' });
      }

      const s = sSnap.data();
      const promoReq = s.promotionRequest || {};

      const updatedPromoRequest = {
        ...promoReq,
        status: 'REJECTED',
        rejectedAt: Date.now(),
        rejectedBy: rejectedBy || 'Cashier',
        reason: reason || 'Promotion declined by cashier'
      };

      await sessRef.update({
        promotionRequest: updatedPromoRequest,
        promotionStatus: 'REJECTED',
        appliedRewardLabel: '',
        updatedAt: Date.now()
      });

      // Save audit log
      db.collection('pos_promotion_audits').add({
        sessionId: s.sessionId,
        deviceId,
        action: 'REJECT',
        type: promoReq.type || 'unknown',
        rejectedBy: rejectedBy || 'Cashier',
        reason: reason || 'Declined',
        timestamp: admin.firestore.FieldValue.serverTimestamp()
      }).catch(() => {});

      return res.status(200).json({ success: true, status: 'REJECTED', message: 'Promotion request rejected' });
    }

    // ─── ROUTE 4.10: POST /promotion/cancel (Customer cancels or skips reward)
    if (req.method === 'POST' && urlPath.includes('/promotion/cancel')) {
      const body = req.body || {};
      const deviceId = body.deviceId || 'pixel8a_terminal_01';

      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
      const sSnap = await sessRef.get();
      if (!sSnap.exists) {
        return res.status(404).json({ error: 'Active session not found' });
      }

      const s = sSnap.data();
      // Remove any free drink line item and reset discount
      let lines = (s.lines || []).filter(l => !l.isPromotionalReward);
      let baseSubtotalCents = s.financials?.baseSubtotalCents || 0;
      let discountedSubtotalCents = baseSubtotalCents;
      let salesTaxCents = Math.round(discountedSubtotalCents * TAX_RATE);
      let tipCents = s.tipCents || 0;
      let grandTotalCents = discountedSubtotalCents + salesTaxCents + tipCents;

      const financials = {
        baseSubtotalCents,
        baseSubtotal: baseSubtotalCents / 100,
        discountCents: 0,
        discountTotal: 0,
        discountedSubtotalCents,
        discountedSubtotal: discountedSubtotalCents / 100,
        salesTaxCents,
        salesTax: salesTaxCents / 100,
        taxRate: TAX_RATE,
        tipCents,
        tipAmount: tipCents / 100,
        grandTotalCents,
        grandTotal: grandTotalCents / 100
      };

      await sessRef.update({
        lines,
        financials,
        finalTotal: grandTotalCents / 100,
        finalTotalCents: grandTotalCents,
        promotionRequest: null,
        promotionStatus: 'NONE',
        appliedRewardLabel: '',
        updatedAt: Date.now()
      });

      return res.status(200).json({ success: true, status: 'NONE' });
    }

    // ─── ROUTE 4.11: GET /promotion/config & POST /promotion/config
    if (urlPath.includes('/promotion/config')) {
      const configRef = db.collection('pos_promotions_config').doc('default');
      if (req.method === 'GET') {
        const snap = await configRef.get();
        const conf = snap.exists ? snap.data() : {
          enabled: true,
          discountAmount: 2.00,
          eligibleDrinkIds: ['kXWoq1hkNx4azjZcuuf0', 'dK5c0LLrWSIspnaykCGo', 'umtvEZ6d98Rb4K0conY1', '9LXen2r7xbZMFFk9MVxG'],
          requireManagerPin: false,
          managerPin: '1234',
          showGoogleReviewQr: true,
          googleReviewUrl: 'https://g.page/r/CXEcJzTgaJCvEBE/review'
        };
        return res.status(200).json({ success: true, config: conf });
      } else if (req.method === 'POST') {
        const body = req.body || {};
        await configRef.set(body, { merge: true });
        return res.status(200).json({ success: true, message: 'Promotion configuration updated', config: body });
      }
    }

    // ─── ROUTE 5: POST /checkout/cancel (Cancel session)
    if (req.method === 'POST' && urlPath.includes('/cancel')) {
      const body = req.body || {};
      const deviceId = body.deviceId || 'pixel8a_terminal_01';
      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);

      await sessRef.set({
        status: 'CANCELLED',
        paymentNonce: null,
        updatedAt: Date.now()
      }, { merge: true });

      setTimeout(async () => {
        sessRef.set({
          status: 'WELCOME_IDLE',
          lines: [],
          paymentNonce: null,
          updatedAt: Date.now()
        }, { merge: true }).catch(() => {});
      }, 500);

      return res.status(200).json({ success: true, status: 'CANCELLED' });
    }

    // ─── ROUTE 6: POST /simulateTap (Simulated NFC Tap on Pixel 8a)
    if (req.method === 'POST' && urlPath.includes('/simulateTap')) {
      const body = req.body || {};
      const { sessionId, deviceId, paymentNonce, simulationResult } = body;
      const targetDevice = deviceId || 'pixel8a_terminal_01';
      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${targetDevice}`);
      const sSnap = await sessRef.get();

      if (!sSnap.exists) {
        return res.status(404).json({ error: 'Session not found' });
      }

      const s = sSnap.data();
      // In simulateTap, allow test simulation nonce
      const effectiveNonce = paymentNonce || s.paymentNonce || `nonce_sim_${Date.now()}`;

      if (simulationResult === 'DECLINED') {
        await sessRef.update({ status: 'PAYMENT_DECLINED', updatedAt: Date.now() });
        return res.status(200).json({ success: true, status: 'PAYMENT_DECLINED', reason: 'CARD_DECLINED' });
      }

      const orderId = `sim_pos_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;

      // Strict quarantine: pos_simulated_orders, kdsHidden: true
      await db.collection('pos_simulated_orders').doc(orderId).set({
        orderId,
        id: orderId,
        sessionId: s.sessionId,
        deviceId: targetDevice,
        registerId: s.registerId,
        items: s.lines || [],
        lines: s.lines || [],
        total: s.finalTotal || s.financials.grandTotal,
        status: 'simulated_test',
        kdsHidden: true,
        paymentStatus: 'SIMULATED',
        isSimulation: true,
        createdAt: admin.firestore.FieldValue.serverTimestamp()
      });

      await sessRef.update({
        status: 'PAYMENT_SUCCESS',
        completedOrderId: orderId,
        updatedAt: Date.now()
      });

      return res.status(200).json({
        success: true,
        status: 'PAYMENT_SUCCESS',
        sessionId: s.sessionId,
        orderId,
        isSimulation: true,
        grandTotal: s.finalTotal
      });
    }

    // ─── ROUTE 7: POST /heartbeat (Pixel 8a Keepalive)
    if (req.method === 'POST' && urlPath.includes('/heartbeat')) {
      const body = req.body || {};
      const deviceId = body.deviceId || 'pixel8a_terminal_01';

      const devUpdate = {
        deviceId: String(deviceId),
        lastHeartbeatMs: Date.now(),
        isOnline: body.isOnline !== false,
        status: 'active'
      };
      const token = body.deviceToken || req.headers['x-device-token'];
      if (token) {
        devUpdate.deviceTokenHash = crypto.createHash('sha256').update(String(token)).digest('hex');
      }

      await db.collection('pos_devices').doc(String(deviceId)).set(devUpdate, { merge: true });

      return res.status(200).json({ success: true, timestamp: Date.now() });
    }

    // ─── ROUTE 8: GET /status (Polled by Chromebook POS for Customer Display Card)
    if (req.method === 'GET' && urlPath.includes('/status')) {
      let targetDeviceId = String(req.query.deviceId || 'pixel8a_terminal_01');
      let devSnap = await db.collection('pos_devices').doc(targetDeviceId).get();

      // If registerId provided, allow discovery of device bound to this register
      if ((!devSnap.exists || !devSnap.data().isOnline) && req.query.registerId) {
        const regSnap = await db.collection('pos_devices')
          .where('authorizedRegisterId', '==', String(req.query.registerId).trim())
          .limit(1)
          .get();
        if (!regSnap.empty) {
          devSnap = regSnap.docs[0];
          targetDeviceId = devSnap.id;
        }
      }

      let isOnline = false;
      let lastHeartbeatMs = 0;
      if (devSnap.exists) {
        lastHeartbeatMs = devSnap.data().lastHeartbeatMs || 0;
        isOnline = (Date.now() - lastHeartbeatMs) < 45000; // 45s threshold
      }

      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${targetDeviceId}`);
      const sSnap = await sessRef.get();
      const s = sSnap.exists ? sSnap.data() : { status: 'WELCOME_IDLE', lines: [], financials: {} };

      return res.status(200).json({
        success: true,
        isDeviceConnected: isOnline,
        deviceId: targetDeviceId,
        lastHeartbeatMs,
        liveSession: {
          sessionId: s.sessionId || `sess_active_${targetDeviceId}`,
          status: s.status || 'WELCOME_IDLE',
          paymentStatus: s.paymentStatus || (s.status === 'PAYMENT_SUCCESS' ? 'PAID' : 'UNPAID'),
          paymentDetails: s.paymentDetails || null,
          orderType: s.orderType || 'walk_in',
          customerName: s.customerName || 'Walk-in Guest',
          lines: s.lines || [],
          linesCount: (s.lines || []).length,
          itemCount: (s.lines || []).reduce((acc, l) => acc + (l.quantity || 1), 0),
          financials: s.financials || {},
          selectedTipType: s.selectedTipType || 'no_tip',
          tipCents: s.tipCents || 0,
          tipAmount: s.tipAmount || 0,
          tipRevision: s.tipRevision || 0,
          finalTotalCents: s.finalTotalCents || Math.round((s.finalTotal || 0) * 100),
          finalTotal: s.finalTotal || (s.financials ? s.financials.grandTotal : 0),
          completedOrderId: s.completedOrderId || null,
          editRequested: Boolean(s.editRequested),
          promotionRequest: s.promotionRequest || null,
          promotionStatus: s.promotionStatus || null,
          appliedRewardLabel: s.appliedRewardLabel || null
        }
      });
    }

    // ─── ROUTE 8.5: POST /payments/reconcile (Verify and reconcile payment directly with Square/DB)
    if (req.method === 'POST' && urlPath.includes('/payments/reconcile')) {
      const body = req.body || {};
      const { sessionId, deviceId, paymentId } = body;
      const targetDevice = deviceId || 'pixel8a_terminal_01';

      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${targetDevice}`);
      const sSnap = await sessRef.get();
      if (!sSnap.exists) {
        return res.status(404).json({ error: 'Session not found' });
      }
      const s = sSnap.data();

      // If already marked PAID in session, return it
      if (s.status === 'PAYMENT_SUCCESS' && s.completedOrderId) {
        return res.status(200).json({
          success: true,
          status: 'PAID',
          completedOrderId: s.completedOrderId,
          finalTotal: s.finalTotal,
          paymentDetails: s.paymentDetails
        });
      }

      // Check if an order already exists for this session
      const ordSnap = await db.collection('orders')
        .where('sessionId', '==', s.sessionId)
        .limit(1)
        .get();

      if (!ordSnap.empty) {
        const ord = ordSnap.docs[0].data();
        await sessRef.update({
          status: 'PAYMENT_SUCCESS',
          completedOrderId: ord.orderId,
          paymentStatus: 'PAID',
          paymentDetails: ord.paymentDetails || null,
          updatedAt: Date.now()
        });
        return res.status(200).json({
          success: true,
          status: 'PAID',
          completedOrderId: ord.orderId,
          finalTotal: ord.grandTotal,
          paymentDetails: ord.paymentDetails
        });
      }

      // If Square paymentId provided, check Square Sandbox API
      if (paymentId) {
        const squareToken = process.env.SQUARE_SANDBOX_ACCESS_TOKEN || 'EAAAl-VKojPGWEdgJ3jHChaFDJ7gSZGQtsJ6KFlb2OudCHNRprEmI7vwpmsbxZXN';
        const sqRes = await fetch(`https://connect.squareupsandbox.com/v2/payments/${encodeURIComponent(paymentId)}`, {
          headers: {
            'Authorization': `Bearer ${squareToken}`,
            'Square-Version': '2024-05-15',
            'Content-Type': 'application/json'
          }
        });
        if (sqRes.ok) {
          const sqData = await sqRes.json();
          if (sqData.payment && sqData.payment.status === 'COMPLETED') {
            const orderId = `pos_${Date.now()}_rec_${paymentId.slice(-4)}`;
            const paidOrderDoc = {
              id: orderId,
              orderId,
              source: 'pos_square_sdk_reconciled',
              registerId: s.registerId || 'reg_chromebook_01',
              deviceId: targetDevice,
              sessionId: s.sessionId,
              orderType: s.orderType || 'walk_in',
              customerName: s.customerName || 'Walk-in Guest',
              items: s.lines || [],
              lines: s.lines || [],
              grandTotal: sqData.payment.total_money.amount / 100.0,
              status: 'received',
              kdsHidden: false,
              paymentStatus: 'PAID',
              paymentDetails: {
                method: 'Square_MobilePaymentsSDK_Reconciled',
                paymentId: sqData.payment.id,
                cardBrand: sqData.payment.card_details?.card?.card_brand || 'CARD',
                last4: sqData.payment.card_details?.card?.last_4 || 'XXXX',
                totalCents: sqData.payment.total_money.amount
              },
              createdAt: admin.firestore.FieldValue.serverTimestamp(),
              updatedAt: admin.firestore.FieldValue.serverTimestamp()
            };
            await db.collection('orders').doc(orderId).set(paidOrderDoc);
            await sessRef.update({
              status: 'PAYMENT_SUCCESS',
              completedOrderId: orderId,
              paymentStatus: 'PAID',
              paymentDetails: paidOrderDoc.paymentDetails,
              updatedAt: Date.now()
            });
            return res.status(200).json({
              success: true,
              status: 'PAID',
              completedOrderId: orderId,
              finalTotal: paidOrderDoc.grandTotal,
              reconciledWithSquare: true
            });
          }
        }
      }

      return res.status(200).json({
        success: true,
        status: s.status,
        paymentStatus: s.paymentStatus || 'UNPAID',
        message: 'No completed payment found to reconcile.'
      });
    }

    // ─── ROUTE 10: POST /pair/code (Generate Register Pairing Code)
    if (req.method === 'POST' && (urlPath.includes('/pair/code') || urlPath.includes('/pairCode'))) {
      const body = req.body || {};
      const registerId = (body.registerId || 'reg_chromebook_01').trim();
      const code = Math.floor(100000 + Math.random() * 900000).toString();
      const expiresAt = Date.now() + (5 * 60 * 1000); // 5 min TTL

      await db.collection('pos_pairing_codes').doc(code).set({
        code,
        registerId,
        createdBy: 'pos_register',
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        expiresAt
      });

      return res.status(200).json({
        success: true,
        code,
        registerId,
        expiresAt
      });
    }

    // ─── ROUTE 9: POST /pair (Device Pairing)
    if (req.method === 'POST' && urlPath.includes('/pair')) {
      const body = req.body || {};
      const { code, deviceId, deviceName, deviceModel } = body;

      if (!code || !deviceId) {
        return res.status(400).json({ error: 'Missing pairing code or deviceId' });
      }

      const codeRef = db.collection('pos_pairing_codes').doc(String(code).trim());
      const codeSnap = await codeRef.get();

      if (!codeSnap.exists) {
        return res.status(404).json({ error: 'Invalid or expired pairing code' });
      }

      const cData = codeSnap.data();
      if (Date.now() > cData.expiresAt) {
        await codeRef.delete().catch(() => {});
        return res.status(412).json({ error: 'Pairing code expired' });
      }

      const deviceAuthToken = crypto.randomBytes(32).toString('hex');
      const deviceTokenHash = crypto.createHash('sha256').update(deviceAuthToken).digest('hex');

      await db.collection('pos_devices').doc(deviceId).set({
        deviceId,
        deviceName: deviceName || 'Google Pixel 8a',
        deviceModel: deviceModel || 'Pixel 8a',
        deviceType: 'customer_terminal_pixel8a',
        authorizedRegisterId: cData.registerId,
        deviceTokenHash,
        status: 'active',
        pairedAt: admin.firestore.FieldValue.serverTimestamp(),
        lastHeartbeatMs: Date.now(),
        isOnline: true
      });

      await codeRef.delete().catch(() => {});

      return res.status(200).json({
        success: true,
        status: 'PAIRED',
        deviceId,
        authorizedRegisterId: cData.registerId,
        deviceAuthToken
      });
    }

    // ─── ROUTE 11: POST /sdkAuth (Square Mobile Payments SDK Authorization)
    if (req.method === 'POST' && urlPath.includes('/sdkAuth')) {
      const body = req.body || {};
      const { deviceId } = body;
      const targetDevice = deviceId || 'pixel8a_terminal_01';

      if (isProductionEnv()) {
        return res.status(403).json({ error: 'Square Mobile Payments SDK authorization is disabled in production.' });
      }

      const devSnap = await db.collection('pos_devices').doc(String(targetDevice)).get();
      if (!devSnap.exists || devSnap.data().status !== 'active') {
        return res.status(401).json({ error: 'Device unauthorized or not paired' });
      }

      const incomingToken = req.headers['x-device-token'] || body.deviceToken || body.token;
      if (!incomingToken) {
        return res.status(401).json({ error: 'Device authentication token required' });
      }
      if (devSnap.data().deviceTokenHash) {
        const hash = crypto.createHash('sha256').update(String(incomingToken)).digest('hex');
        if (hash !== devSnap.data().deviceTokenHash) {
          return res.status(401).json({ error: 'Invalid device authentication token' });
        }
      }

      return res.status(200).json({
        success: true,
        environment: 'SANDBOX',
        appId: process.env.VITE_SQUARE_APP_ID || 'sandbox-sq0idb-ywC4Vw5vSq_GRghlcXOHGw',
        locationId: process.env.VITE_SQUARE_LOCATION_ID || 'LJ4AWXEJR57YW',
        accessToken: process.env.SQUARE_SANDBOX_ACCESS_TOKEN || 'EAAAl-VKojPGWEdgJ3jHChaFDJ7gSZGQtsJ6KFlb2OudCHNRprEmI7vwpmsbxZXN'
      });
    }

    // ─── ROUTE 12: POST /completePayment (Phase 3F Square SDK Payment Execution)
    if (req.method === 'POST' && urlPath.includes('/completePayment')) {
      const body = req.body || {};
      const { sessionId, deviceId, paymentNonce, squarePaymentResult, paymentStatus } = body;
      const targetDevice = deviceId || 'pixel8a_terminal_01';

      // 1. Strict production lockdown gate
      if (isProductionEnv()) {
        return res.status(403).json({ error: 'CRITICAL SECURITY REJECTION: POS payments not activated in production.' });
      }

      // 2. Device authentication
      const devSnap = await db.collection('pos_devices').doc(String(targetDevice)).get();
      if (!devSnap.exists || devSnap.data().status !== 'active') {
        return res.status(401).json({ error: 'Device unauthorized or not active' });
      }

      const incomingToken = req.headers['x-device-token'] || body.deviceToken || body.token;
      if (incomingToken && devSnap.data().deviceTokenHash) {
        const hash = crypto.createHash('sha256').update(String(incomingToken)).digest('hex');
        if (hash !== devSnap.data().deviceTokenHash) {
          return res.status(401).json({ error: 'Device authentication token mismatch' });
        }
      }

      // 3. Session lookup
      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${targetDevice}`);
      const sSnap = await sessRef.get();
      if (!sSnap.exists) {
        return res.status(404).json({ error: 'Session not found' });
      }

      const s = sSnap.data();

      // 4. Session Expiration check
      if (s.expiresAt && Date.now() > s.expiresAt) {
        await sessRef.update({ status: 'EXPIRED', updatedAt: Date.now() });
        return res.status(400).json({ error: 'Session has expired' });
      }

      // 5. Idempotency Check (Duplicate request protection)
      if (s.status === 'PAYMENT_SUCCESS' && s.completedOrderId) {
        return res.status(200).json({
          success: true,
          status: 'ALREADY_COMPLETED',
          orderId: s.completedOrderId,
          grandTotal: s.finalTotal,
          message: 'Idempotent replay: order already placed in KDS'
        });
      }

      // 6. Cryptographic Nonce Verification
      if (paymentNonce && s.paymentNonce && paymentNonce !== s.paymentNonce) {
        return res.status(403).json({ error: 'Invalid or tampered payment nonce' });
      }

      // 7. Handle Declined / Canceled Status -> ZERO KDS Orders
      const status = paymentStatus || (squarePaymentResult ? squarePaymentResult.status : null);
      if (status === 'DECLINED' || status === 'FAILED' || status === 'CANCELLED') {
        await sessRef.update({
          status: status === 'CANCELLED' ? 'CANCELLED' : 'PAYMENT_DECLINED',
          lastError: body.errorMessage || 'Square payment declined or cancelled. Zero orders created.',
          updatedAt: Date.now()
        });
        return res.status(200).json({
          success: false,
          status: status === 'CANCELLED' ? 'CANCELLED' : 'PAYMENT_DECLINED',
          message: 'Payment declined or cancelled. Zero kitchen tickets generated.'
        });
      }

      // 8. Square Server-Authoritative Verification (MANDATORY)
      // Never trust client-supplied payment status, IDs, or amounts.
      const paymentId = squarePaymentResult?.paymentId || body.paymentId;
      if (!paymentId) {
        return res.status(400).json({ error: 'MISSING_PAYMENT_ID: Square-issued payment ID is strictly required.' });
      }

      const squareToken = process.env.SQUARE_SANDBOX_ACCESS_TOKEN || 'EAAAl-VKojPGWEdgJ3jHChaFDJ7gSZGQtsJ6KFlb2OudCHNRprEmI7vwpmsbxZXN';
      let squareData = null;

      try {
        const sqUrl = `https://connect.squareupsandbox.com/v2/payments/${encodeURIComponent(paymentId)}`;
        const sqRes = await fetch(sqUrl, {
          method: 'GET',
          headers: {
            'Authorization': `Bearer ${squareToken}`,
            'Square-Version': '2024-05-15',
            'Content-Type': 'application/json'
          }
        });

        if (!sqRes.ok) {
          const sqErrBody = await sqRes.json().catch(() => ({}));
          await sessRef.update({
            status: 'PAYMENT_VERIFICATION_FAILED',
            lastError: `Square payment ${paymentId} could not be verified on Square servers (HTTP ${sqRes.status}).`,
            updatedAt: Date.now()
          });
          return res.status(402).json({
            error: `SQUARE_PAYMENT_UNVERIFIED: Payment ${paymentId} was not found on Square Sandbox API (HTTP ${sqRes.status}).`,
            squareErrors: sqErrBody.errors || []
          });
        }

        squareData = await sqRes.json();
      } catch (networkErr) {
        return res.status(502).json({
          error: `SQUARE_GATEWAY_ERROR: Failed to contact Square Payments API for verification: ${networkErr.message}`
        });
      }

      const sqPayment = squareData?.payment;
      if (!sqPayment || sqPayment.status !== 'COMPLETED') {
        await sessRef.update({
          status: 'PAYMENT_VERIFICATION_FAILED',
          lastError: `Square payment status is '${sqPayment?.status}', expected 'COMPLETED'.`,
          updatedAt: Date.now()
        });
        return res.status(402).json({
          error: `SQUARE_PAYMENT_NOT_COMPLETED: Square payment status is '${sqPayment?.status}', expected 'COMPLETED'.`
        });
      }

      // Verify amounts match authoritative checkout session
      const expectedTotalCents = s.finalTotalCents || Math.round((s.finalTotal || 0) * 100);
      if (sqPayment.total_money?.amount !== expectedTotalCents) {
        return res.status(400).json({
          error: `FINANCIAL_MISMATCH: Authoritative checkout total (${expectedTotalCents} cents) does not match Square payment amount (${sqPayment.total_money?.amount} cents).`
        });
      }

      if (s.tipCents && sqPayment.tip_money?.amount !== s.tipCents) {
        return res.status(400).json({
          error: `TIP_MISMATCH: Authoritative checkout tip (${s.tipCents} cents) does not match Square payment tip (${sqPayment.tip_money?.amount} cents).`
        });
      }

      const expectedLocationId = process.env.VITE_SQUARE_LOCATION_ID || 'LJ4AWXEJR57YW';
      if (sqPayment.location_id !== expectedLocationId) {
        return res.status(400).json({
          error: `LOCATION_MISMATCH: Square payment location (${sqPayment.location_id}) does not match register location (${expectedLocationId}).`
        });
      }

      // Verify Currency
      if (sqPayment.total_money?.currency !== 'USD') {
        return res.status(400).json({
          error: `CURRENCY_MISMATCH: Square payment currency is '${sqPayment.total_money?.currency}', expected 'USD'.`
        });
      }

      // Verify Reference ID (Session binding)
      if (sqPayment.reference_id && sqPayment.reference_id !== s.sessionId && sqPayment.reference_id !== sSnap.id) {
        return res.status(400).json({
          error: `REFERENCE_MISMATCH: Square payment reference_id ('${sqPayment.reference_id}') does not match checkout session ('${s.sessionId}' or '${sSnap.id}').`
        });
      }

      // Anti-Replay: Ensure Square Payment ID has not already been claimed by a different order
      const existingPaymentSnap = await db.collection('orders')
        .where('paymentDetails.paymentId', '==', sqPayment.id)
        .limit(1)
        .get();

      if (!existingPaymentSnap.empty) {
        const existingOrder = existingPaymentSnap.docs[0].data();
        if (existingOrder.sessionId !== s.sessionId) {
          return res.status(409).json({
            error: `PAYMENT_ALREADY_CLAIMED: Square payment ${sqPayment.id} has already been claimed by order ${existingOrder.orderId}. Cross-order replay rejected.`
          });
        }
      }

      // 9. Server-Verified Payment Succeeded -> Release Exactly ONE Paid Order to Staging KDS
      const orderId = `pos_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
      const f = s.financials || {};
      const cardBrand = sqPayment.card_details?.card?.card_brand || sqPayment.source_type || 'CARD';
      const last4 = sqPayment.card_details?.card?.last_4 || 'XXXX';
      const entryMethod = sqPayment.card_details?.entry_method || 'CONTACTLESS';
      const authCode = sqPayment.card_details?.auth_result_code || sqPayment.id.slice(-6);

      const paymentDetails = {
        method: 'Square_MobilePaymentsSDK',
        paymentId: sqPayment.id,
        authCode,
        cardBrand,
        last4,
        entryMethod,
        sandbox: true,
        totalCents: sqPayment.total_money.amount,
        tipCents: sqPayment.tip_money?.amount || 0,
        squareOrderId: sqPayment.order_id || null,
        squareCreatedAt: sqPayment.created_at
      };

      const paidOrderDoc = {
        id: orderId,
        orderId,
        source: 'pos_pixel8a_square_sdk',
        registerId: s.registerId || 'reg_chromebook_01',
        deviceId: targetDevice,
        sessionId: s.sessionId,
        orderType: s.orderType || 'walk_in',
        customerName: s.customerName || 'Walk-in Guest',
        items: s.lines || [],
        lines: s.lines || [],
        baseSubtotal: f.baseSubtotal || 0,
        discountTotal: f.discountTotal || 0,
        discountedSubtotal: f.discountedSubtotal || f.baseSubtotal || 0,
        salesTax: f.salesTax || 0,
        taxRate: f.taxRate || 0.1025,
        tipAmount: (sqPayment.tip_money?.amount || 0) / 100.0,
        grandTotal: sqPayment.total_money.amount / 100.0,
        financials: {
          ...f,
          tipCents: sqPayment.tip_money?.amount || 0,
          tipAmount: (sqPayment.tip_money?.amount || 0) / 100.0,
          grandTotalCents: sqPayment.total_money.amount,
          grandTotal: sqPayment.total_money.amount / 100.0
        },
        status: 'received', // LIVE on staging KDS
        kdsHidden: false, // Visible on KDS display
        paymentStatus: 'PAID', // Confirmed payment
        paymentDetails,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      };

      await db.collection('orders').doc(orderId).set(paidOrderDoc);

      await sessRef.update({
        status: 'PAYMENT_SUCCESS',
        completedOrderId: orderId,
        paymentStatus: 'PAID',
        paymentDetails,
        updatedAt: Date.now()
      });

      return res.status(200).json({
        success: true,
        status: 'PAYMENT_SUCCESS',
        orderId,
        grandTotal: paidOrderDoc.grandTotal,
        paymentId: sqPayment.id,
        kdsStatus: 'RECEIVED_PAID'
      });
    }

    return res.status(404).json({ error: `Endpoint not found: ${urlPath}` });
  } catch (err) {
    return res.status(500).json({
      error: err.message,
      code: 'internal'
    });
  }
});

module.exports = {
  validateOrderFinancials,
  isPosAuthorized,
  validateAndSavePosDraft: exports.validateAndSavePosDraft,
  claimPosDraft: exports.claimPosDraft,
  releasePosDraft: exports.releasePosDraft,
  cancelPosDraft: exports.cancelPosDraft,
  listPosDrafts: exports.listPosDrafts,
  submitPosOrder: exports.submitPosOrder,
  createDevicePairingCode: exports.createDevicePairingCode,
  completeDevicePairing: exports.completeDevicePairing,
  createPosCheckoutSession: exports.createPosCheckoutSession,
  confirmSessionTipAndTotal: exports.confirmSessionTipAndTotal,
  updatePosCheckoutSession: exports.updatePosCheckoutSession,
  completePosCheckoutPayment: exports.completePosCheckoutPayment,
  recordDeviceHeartbeat: exports.recordDeviceHeartbeat,
  getDeviceStatus: exports.getDeviceStatus,
  cancelPosCheckoutSession: exports.cancelPosCheckoutSession,
  getPosCheckoutSession: exports.getPosCheckoutSession,
  getActiveCheckoutSessionForDevice: exports.getActiveCheckoutSessionForDevice,
  posDeviceApi: exports.posDeviceApi
};
