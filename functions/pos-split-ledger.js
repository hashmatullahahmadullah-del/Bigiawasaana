/**
 * BIGI AWASAANA POS — V2.2 AUTHORITATIVE SPLIT-TENDER LEDGER,
 * CUSTOM SALE ITEMS & SQUARE ORDERS API SPLIT-PAYMENT ENGINE
 *
 * Strictly STAGING ONLY (production guarded in pos.js).
 * - Integer-cents arithmetic throughout
 * - Supports Custom Sale Items with CA CDTFA tax classifications & Manager PIN rules
 * - Supports Mode A (Frozen Whole-Order Tip) & Mode B (Individual Per-Tender Tips)
 * - Coordinates 1 Square Order + N Cash/Card payments (autocomplete=false) + PayOrder
 * - Enforces transactional concurrency locks, sequential card attempts, & zero duplicate KDS/inventory
 */

const crypto = require('crypto');

const TAX_CLASSES = {
  PREPARED_FOOD_TAXABLE: 'PREPARED_FOOD_TAXABLE',
  COLD_EXEMPT_GROCERY: 'COLD_EXEMPT_GROCERY',
  NON_TAXABLE_FEE: 'NON_TAXABLE_FEE'
};

const DEFAULT_CUSTOM_ITEM_CONFIG = {
  allowCustomItems: true,
  maxCashierUnitPriceCents: 10000, // $100.00 max without Manager PIN
  maxManagerUnitPriceCents: 100000, // $1,000.00 ceiling
  requirePinForTaxExempt: true,
  requireManagerPinAlways: false,
  managerPin: null
};

function normalizeTaxClass(rawClass, taxableFlag) {
  const upper = String(rawClass || '').trim().toUpperCase();
  if (upper === TAX_CLASSES.COLD_EXEMPT_GROCERY || upper === 'EXEMPT_GROCERY' || upper === 'COLD_GROCERY') {
    return TAX_CLASSES.COLD_EXEMPT_GROCERY;
  }
  if (upper === TAX_CLASSES.NON_TAXABLE_FEE || upper === 'NON_TAXABLE' || upper === 'EXEMPT' || upper === 'SERVICE_NON_TAXABLE') {
    return TAX_CLASSES.NON_TAXABLE_FEE;
  }
  if (upper === TAX_CLASSES.PREPARED_FOOD_TAXABLE || upper === 'TAXABLE') {
    return TAX_CLASSES.PREPARED_FOOD_TAXABLE;
  }
  if (taxableFlag === false) {
    return TAX_CLASSES.NON_TAXABLE_FEE;
  }
  return TAX_CLASSES.PREPARED_FOOD_TAXABLE;
}

function isLineTaxable(line) {
  if (!line || line.isPromotionalReward) return false;
  if (line.taxable === false) return false;
  const tc = String(line.taxClass || '').trim().toUpperCase();
  if (tc === TAX_CLASSES.COLD_EXEMPT_GROCERY || tc === TAX_CLASSES.NON_TAXABLE_FEE) return false;
  return true;
}

function timingSafePinEquals(a, b) {
  const sA = String(a || '').trim();
  const sB = String(b || '').trim();
  if (!sA || !sB || sA.length !== sB.length) return false;
  return crypto.timingSafeEqual(Buffer.from(sA), Buffer.from(sB));
}

async function getCustomItemConfig(db) {
  const [customSnap, promoSnap, kdsSnap, empSnap] = await Promise.all([
    db.collection('pos_custom_item_config').doc('default').get().catch(() => null),
    db.collection('pos_promotions_config').doc('default').get().catch(() => null),
    db.collection('settings').doc('kds').get().catch(() => null),
    db.collection('employees').where('status', '==', 'active').limit(50).get().catch(() => null)
  ]);
  const cData = customSnap && customSnap.exists ? customSnap.data() : {};
  const pData = promoSnap && promoSnap.exists ? promoSnap.data() : {};
  const kdsData = kdsSnap && kdsSnap.exists ? kdsSnap.data() : {};
  const resolvedPin = String(cData.managerPin || pData.managerPin || kdsData.managerPin || kdsData.pin || '').trim();
  let hasEmployeeManagerPin = false;
  if (empSnap && !empSnap.empty) {
    empSnap.forEach(doc => {
      const e = doc.data() || {};
      const roleLower = String(e.role || e.title || '').trim().toLowerCase();
      const isMgr = Boolean(e.isManager || e.canOverridePos || roleLower.includes('manager') || roleLower.includes('admin') || roleLower.includes('owner'));
      const empPin = String(e.timeClockPin || e.pin || '').trim();
      if (isMgr && empPin.length >= 4) hasEmployeeManagerPin = true;
    });
  }
  const digestSecret = String(cData.authSecret || resolvedPin || kdsData.pin || pData.managerPin || 'bigi_pos_auth_hmac').trim();

  return {
    ...DEFAULT_CUSTOM_ITEM_CONFIG,
    ...cData,
    managerPin: resolvedPin || null,
    pinConfigured: Boolean(resolvedPin || hasEmployeeManagerPin),
    authSecret: digestSecret
  };
}

async function verifyManagerPinServer({ db, candidatePin }) {
  const cfg = await getCustomItemConfig(db);
  const provided = String(candidatePin || '').trim();

  // Also check active manager/admin/owner employee PINs configured in Payroll/Timeclock
  let managerPins = [];
  if (cfg.managerPin) managerPins.push(cfg.managerPin);
  try {
    const empSnap = await db.collection('employees').where('status', '==', 'active').limit(50).get();
    empSnap.forEach(doc => {
      const e = doc.data() || {};
      const roleLower = String(e.role || e.title || '').trim().toLowerCase();
      const isMgr = Boolean(e.isManager || e.canOverridePos || roleLower.includes('manager') || roleLower.includes('admin') || roleLower.includes('owner'));
      const empPin = String(e.timeClockPin || e.pin || '').trim();
      if (isMgr && empPin.length >= 4) {
        managerPins.push(empPin);
      }
    });
  } catch (_) {}

  managerPins = [...new Set(managerPins.filter(Boolean))];
  if (managerPins.length === 0) {
    return { valid: false, reason: 'MANAGER_PIN_NOT_CONFIGURED', config: cfg };
  }
  if (!provided) {
    return { valid: false, reason: 'MISSING_PIN', config: cfg };
  }
  const matched = managerPins.some(pin => timingSafePinEquals(provided, pin));
  return { valid: matched, reason: matched ? 'OK' : 'MISMATCH', config: cfg };
}

function parseCustomSaleLine(line) {
  const name = String(line.name || line.description || '').trim().slice(0, 80);
  const qty = Math.max(1, Math.min(99, parseInt(line.quantity || line.qty || 1, 10) || 1));
  const rawCents = Number.isInteger(line.unitPriceCents)
    ? line.unitPriceCents
    : Math.round((Number(line.unitPrice ?? line.price ?? line.basePrice ?? 0) || 0) * 100);
  const taxClass = normalizeTaxClass(line.taxClass, line.taxable);
  const taxable = taxClass === TAX_CLASSES.PREPARED_FOOD_TAXABLE;
  const notes = String(line.notes || '').trim().slice(0, 150);
  const unitPrice = rawCents / 100;
  const lineTotalCents = rawCents * qty;
  const itemId = String(line.itemId || line.id || '').startsWith('custom_')
    ? String(line.itemId || line.id)
    : `custom_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;

  return {
    lineId: line.lineId || `line_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    itemId,
    name: name || 'Custom Item',
    img: '',
    basePrice: unitPrice,
    price: unitPrice,
    unitPrice,
    unitPriceCents: rawCents,
    quantity: qty,
    lineTotal: lineTotalCents / 100,
    lineTotalCents,
    modifiers: [],
    notes,
    isCustomItem: true,
    taxClass,
    taxable,
    approvedByManager: Boolean(line.approvedByManager || line.managerAuthorized || line.managerPin),
    managerAuthorized: Boolean(line.managerAuthorized),
    ...(line.managerAuthDigest ? { managerAuthDigest: String(line.managerAuthDigest) } : {})
  };
}

async function validateCustomLinesAuthorization({ db, lines, bodyManagerPin = '', registerId = 'reg_chromebook_01', skipAudit = false }) {
  const customLines = (lines || []).filter(l => l && (l.isCustomItem === true || String(l.itemId || '').startsWith('custom_')));
  if (customLines.length === 0) return { ok: true, validatedCustomLines: [] };

  const cfg = await getCustomItemConfig(db);
  if (cfg.allowCustomItems === false) {
    const err = new Error('Custom sale items are disabled by manager configuration.');
    err.code = 'CUSTOM_ITEMS_DISABLED';
    err.httpStatus = 403;
    throw err;
  }

  const maxCashierCents = Math.max(0, Number(cfg.maxCashierUnitPriceCents ?? 10000));
  const maxManagerCents = Math.max(maxCashierCents, Number(cfg.maxManagerUnitPriceCents ?? 100000));
  const digestSecret = String(cfg.authSecret || 'bigi_pos_auth_hmac');
  const resolved = [];

  for (const rawLine of customLines) {
    const cleanName = String(rawLine.name || rawLine.description || '').trim();
    if (!cleanName) {
      const err = new Error('Custom item description is required.');
      err.code = 'INVALID_CUSTOM_ITEM';
      err.httpStatus = 400;
      throw err;
    }
    const parsed = parseCustomSaleLine(rawLine);
    if (parsed.unitPriceCents <= 0) {
      const err = new Error('Custom item price must be greater than $0.00.');
      err.code = 'INVALID_CUSTOM_AMOUNT';
      err.httpStatus = 400;
      throw err;
    }
    if (parsed.unitPriceCents > maxManagerCents) {
      const err = new Error(`Custom item price exceeds maximum allowed limit ($${(maxManagerCents / 100).toFixed(2)}).`);
      err.code = 'CUSTOM_ITEM_EXCEEDS_MAX_LIMIT';
      err.httpStatus = 403;
      throw err;
    }

    const needsManagerApproval = Boolean(
      cfg.requireManagerPinAlways ||
      parsed.unitPriceCents > maxCashierCents ||
      (cfg.requirePinForTaxExempt && !parsed.taxable)
    );

    if (needsManagerApproval) {
      const providedPin = String(rawLine.managerPin || bodyManagerPin || '').trim();
      const expectedDigest = crypto
        .createHmac('sha256', digestSecret)
        .update(`${parsed.name}:${parsed.unitPriceCents}:${parsed.taxClass}`)
        .digest('hex')
        .slice(0, 16);
      const alreadyVerifiedFlag = rawLine.managerAuthorized === true && rawLine.managerAuthDigest === expectedDigest;

      if (!alreadyVerifiedFlag) {
        const pinCheck = await verifyManagerPinServer({ db, candidatePin: providedPin });
        if (!pinCheck.valid) {
          if (pinCheck.reason === 'MANAGER_PIN_NOT_CONFIGURED') {
            const err = new Error('Manager PIN is not configured in Admin POS Settings.');
            err.code = 'MANAGER_PIN_NOT_CONFIGURED';
            err.httpStatus = 403;
            throw err;
          }
          if (pinCheck.reason === 'MISSING_PIN') {
            const err = new Error(
              !parsed.taxable
                ? 'Manager PIN is required to add a tax-exempt custom item.'
                : `Manager PIN is required for custom items over $${(maxCashierCents / 100).toFixed(2)}.`
            );
            err.code = 'MANAGER_PIN_REQUIRED';
            err.httpStatus = 403;
            throw err;
          }
          const err = new Error('Invalid Manager PIN for custom item authorization.');
          err.code = 'INVALID_MANAGER_PIN';
          err.httpStatus = 403;
          throw err;
        }
      }

      parsed.approvedByManager = true;
      parsed.managerAuthorized = true;
      parsed.managerAuthDigest = expectedDigest;

      if (!skipAudit) {
        db.collection('pos_custom_item_audits').add({
          registerId,
          name: parsed.name,
          unitPriceCents: parsed.unitPriceCents,
          quantity: parsed.quantity,
          taxClass: parsed.taxClass,
          taxable: parsed.taxable,
          timestamp: Date.now()
        }).catch(() => {});
      }
    }

    resolved.push(parsed);
  }

  return { ok: true, validatedCustomLines: resolved, config: cfg };
}

function computeOrderFinancialTotals(verifiedLines, { discountPercent = 0, discountAmount = 0, promoDiscountCents = 0, tipCents = 0, taxRate = 0.1025 } = {}) {
  let baseSubtotalCents = 0;
  let taxableBaseCents = 0;
  let nonTaxableBaseCents = 0;

  for (const l of verifiedLines || []) {
    const lineCents = Number(l.lineTotalCents) > 0
      ? Number(l.lineTotalCents)
      : Math.round((Number(l.lineTotal) || 0) * 100);
    baseSubtotalCents += lineCents;
    if (isLineTaxable(l)) {
      taxableBaseCents += lineCents;
    } else {
      nonTaxableBaseCents += lineCents;
    }
  }

  let discountCents = 0;
  const pct = Number(discountPercent) || 0;
  const amt = Number(discountAmount) || 0;
  if (pct > 0) {
    discountCents = Math.round(baseSubtotalCents * (Math.min(100, Math.max(0, pct)) / 100));
  } else if (amt > 0) {
    discountCents = Math.min(baseSubtotalCents, Math.round(amt * 100));
  } else if (promoDiscountCents > 0) {
    discountCents = Math.min(baseSubtotalCents, Math.round(promoDiscountCents));
  }

  const discountedSubtotalCents = Math.max(0, baseSubtotalCents - discountCents);
  let taxableDiscountCents = 0;
  if (discountCents > 0 && baseSubtotalCents > 0 && taxableBaseCents > 0) {
    if (nonTaxableBaseCents === 0) {
      taxableDiscountCents = discountCents;
    } else {
      taxableDiscountCents = Math.round(discountCents * (taxableBaseCents / baseSubtotalCents));
    }
  }
  const discountedTaxableCents = Math.max(0, taxableBaseCents - taxableDiscountCents);
  const discountedNonTaxableCents = Math.max(0, discountedSubtotalCents - discountedTaxableCents);

  const salesTaxCents = Math.round(discountedTaxableCents * taxRate);
  const safeTipCents = Math.max(0, Math.round(Number(tipCents) || 0));
  const baseTotalCents = discountedSubtotalCents + salesTaxCents;
  const grandTotalCents = baseTotalCents + safeTipCents;

  return {
    baseSubtotalCents,
    baseSubtotal: baseSubtotalCents / 100,
    taxableSubtotalCents: discountedTaxableCents,
    taxableSubtotal: discountedTaxableCents / 100,
    nonTaxableSubtotalCents: discountedNonTaxableCents,
    nonTaxableSubtotal: discountedNonTaxableCents / 100,
    discountCents,
    discountTotal: discountCents / 100,
    discountedSubtotalCents,
    discountedSubtotal: discountedSubtotalCents / 100,
    salesTaxCents,
    salesTax: salesTaxCents / 100,
    taxRate,
    baseTotalCents,
    baseTotal: baseTotalCents / 100,
    tipCents: safeTipCents,
    tipAmount: safeTipCents / 100,
    grandTotalCents,
    grandTotal: grandTotalCents / 100
  };
}

function getSessionBaseTotalCents(session) {
  const f = session?.financials || {};
  if (Number.isInteger(f.discountedSubtotalCents) && Number.isInteger(f.salesTaxCents)) {
    return f.discountedSubtotalCents + f.salesTaxCents;
  }
  const sub = Math.round((Number(f.discountedSubtotal ?? f.baseSubtotal ?? 0) || 0) * 100);
  const tax = Math.round((Number(f.salesTax ?? 0) || 0) * 100);
  return sub + tax;
}

function recalculateLedgerTotals(ledger, session) {
  const baseTotalCents = getSessionBaseTotalCents(session);
  const tipMode = ledger.tipMode || 'PER_TENDER';
  const frozenTipCents = tipMode === 'ORDER_FROZEN' ? Math.max(0, Number(ledger.frozenTipCents || 0)) : 0;
  const splitTargetCents = baseTotalCents + frozenTipCents;
  const tenders = Array.isArray(ledger.tenders) ? ledger.tenders : [];

  const activeTenders = tenders.filter(t => ['CAPTURED', 'AUTHORIZED'].includes(t.status));
  let collectedCashCents = 0;
  let authorizedCardPrincipalCents = 0;
  let capturedCardPrincipalCents = 0;
  let authorizedCardTipCents = 0;
  let capturedTipCents = 0;
  let allocatedPrincipalCents = 0;
  let allocatedFrozenTipCents = 0;

  for (const t of activeTenders) {
    const pCents = Number(t.principalAmountCents || 0);
    const tipCents = Number(t.tipAmountCents || 0);
    const fTipShare = Number(t.frozenTipShareCents || 0);
    allocatedPrincipalCents += pCents;
    allocatedFrozenTipCents += fTipShare;

    if (t.method === 'CASH') {
      collectedCashCents += pCents + fTipShare;
      if (t.status === 'CAPTURED') capturedTipCents += tipCents;
    } else if (t.status === 'AUTHORIZED') {
      authorizedCardPrincipalCents += pCents + fTipShare;
      authorizedCardTipCents += tipCents;
    } else if (t.status === 'CAPTURED') {
      capturedCardPrincipalCents += pCents + fTipShare;
      capturedTipCents += tipCents;
    }
  }

  const totalAppliedToBalanceCents = collectedCashCents + authorizedCardPrincipalCents + capturedCardPrincipalCents;
  const remainingBalanceCents = Math.max(0, splitTargetCents - totalAppliedToBalanceCents);
  const remainingPrincipalCents = Math.max(0, baseTotalCents - allocatedPrincipalCents);
  const remainingFrozenTipCents = Math.max(0, frozenTipCents - allocatedFrozenTipCents);

  const totalIndividualTipCents = tipMode === 'PER_TENDER'
    ? activeTenders.reduce((sum, t) => sum + Number(t.tipAmountCents || 0), 0)
    : 0;
  const totalTipCents = tipMode === 'ORDER_FROZEN'
    ? frozenTipCents
    : totalIndividualTipCents;
  const collectedTipSoFarCents = activeTenders.reduce((sum, t) => sum + Number(t.tipAmountCents || 0), 0);

  const activeSplit = ledger.activeSplitTender || null;
  let ledgerStatus = ledger.ledgerStatus || 'UNPAID';
  if (ledger.settled === true || session?.paymentStatus === 'PAID') {
    ledgerStatus = 'PAID';
  } else if (ledgerStatus === 'CANCELED' || ledgerStatus === 'REFUND_PENDING') {
    // preserve explicit void/refund state
  } else if (activeSplit && activeSplit.status === 'PAYMENT_PROCESSING') {
    ledgerStatus = 'PAYMENT_PROCESSING';
  } else if (remainingBalanceCents === 0 && activeTenders.length > 0) {
    ledgerStatus = 'READY_TO_SETTLE';
  } else if (totalAppliedToBalanceCents > 0) {
    ledgerStatus = 'PARTIALLY_PAID';
  } else {
    ledgerStatus = 'UNPAID';
  }

  return {
    ...ledger,
    baseTotalCents,
    tipMode,
    frozenTipCents,
    splitTargetCents,
    collectedCashCents,
    authorizedCardPrincipalCents,
    capturedCardPrincipalCents,
    authorizedCardTipCents,
    capturedTipCents,
    collectedTipSoFarCents,
    totalTipCents,
    totalAppliedToBalanceCents,
    remainingBalanceCents,
    remainingPrincipalCents,
    remainingFrozenTipCents,
    orderSnapshotLocked: activeTenders.length > 0 || ledger.orderSnapshotLocked === true,
    hasCompletedOrAuthorizedTenders: activeTenders.length > 0,
    ledgerStatus
  };
}

function buildEmptyLedger(session) {
  const baseTotalCents = getSessionBaseTotalCents(session);
  const existingTip = Number(session?.tipCents || 0);
  const tipMode = existingTip > 0 ? 'ORDER_FROZEN' : 'PER_TENDER';
  return recalculateLedgerTotals({
    baseTotalCents,
    tipMode,
    frozenTipCents: existingTip,
    squareOrderId: null,
    settled: false,
    orderSnapshotLocked: false,
    hasCompletedOrAuthorizedTenders: false,
    ledgerStatus: 'UNPAID',
    tenders: [],
    activeSplitTender: null,
    equalSplitPlan: null,
    reversals: []
  }, session);
}

function allocateSplitAmountParts(ledger, requestedAmountCents) {
  const remainingPrincipal = Math.max(0, ledger.remainingPrincipalCents || 0);
  const remainingFrozenTip = ledger.tipMode === 'ORDER_FROZEN'
    ? Math.max(0, ledger.remainingFrozenTipCents || 0)
    : 0;
  const principalAmountCents = Math.min(requestedAmountCents, remainingPrincipal);
  const frozenTipShareCents = Math.min(remainingFrozenTip, Math.max(0, requestedAmountCents - principalAmountCents));
  return {
    principalAmountCents,
    frozenTipShareCents
  };
}

function computeEqualSplitShares(totalCents, count) {
  const safeTotal = Math.max(0, Math.round(Number(totalCents) || 0));
  const safeCount = Math.max(2, Math.min(12, parseInt(count, 10) || 2));
  const base = Math.floor(safeTotal / safeCount);
  const remainder = safeTotal % safeCount;
  const shares = [];
  for (let i = 0; i < safeCount; i++) {
    shares.push({
      shareIndex: i + 1,
      label: `Guest ${i + 1}`,
      amountCents: base + (i < remainder ? 1 : 0),
      status: 'UNPAID',
      tenderId: null
    });
  }
  return shares;
}

async function squareApiRequest(sqToken, method, endpoint, body = null) {
  const res = await fetch(`https://connect.squareupsandbox.com${endpoint}`, {
    method,
    headers: {
      'Authorization': `Bearer ${sqToken}`,
      'Square-Version': '2026-01-22',
      'Content-Type': 'application/json'
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

async function ensureSquareOrderForSession(sessRef, session, sqToken, locationId) {
  const ledger = session.paymentLedger || buildEmptyLedger(session);
  const f = session.financials || {};
  const expectedBaseTotalCents = getSessionBaseTotalCents(session);

  if (ledger.squareOrderId && ledger.squareOrderBaseCents === expectedBaseTotalCents) {
    return ledger.squareOrderId;
  }

  const lines = Array.isArray(session.lines) ? session.lines.filter(l => l && !l.isPromotionalReward) : [];
  const sqLineItems = lines.map((l, idx) => {
    const qty = Math.max(1, parseInt(l.quantity || 1, 10) || 1);
    const unitCents = Number.isInteger(l.unitPriceCents)
      ? l.unitPriceCents
      : Math.round((Number(l.unitPrice ?? l.price ?? 0) || 0) * 100);
    return {
      uid: String(l.lineId || `li_${idx}`).slice(0, 60),
      name: String(l.name || 'Item').slice(0, 500),
      quantity: String(qty),
      base_price_money: {
        amount: Math.max(0, unitCents),
        currency: 'USD'
      },
      ...(l.notes ? { note: String(l.notes).slice(0, 500) } : {})
    };
  });

  if (sqLineItems.length === 0) {
    sqLineItems.push({
      uid: 'pos_order_balance',
      name: 'Bigi Awasaana POS Order',
      quantity: '1',
      base_price_money: { amount: expectedBaseTotalCents, currency: 'USD' }
    });
  }

  const discountCents = Number(f.discountCents || 0);
  const salesTaxCents = Number(f.salesTaxCents || 0);

  const orderIdempotencyKey = `sqo_${crypto
    .createHash('md5')
    .update(`${session.sessionId}_${expectedBaseTotalCents}_${(ledger.tenders || []).length}`)
    .digest('hex')
    .slice(0, 32)}`;
  const orderPayload = {
    idempotency_key: orderIdempotencyKey,
    order: {
      location_id: locationId,
      reference_id: String(session.sessionId || sessRef.id).slice(0, 40),
      line_items: sqLineItems,
      ...(discountCents > 0 ? {
        discounts: [{
          uid: 'pos_discount',
          name: 'POS Discount',
          amount_money: { amount: discountCents, currency: 'USD' },
          scope: 'ORDER'
        }]
      } : {}),
      // Service charge carries the exact CDTFA 10.25% integer-cent sales tax so Square Order
      // total_money ALWAYS matches internal integer-cents total without Banker's rounding drift.
      ...(salesTaxCents > 0 ? {
        service_charges: [{
          uid: 'ca_sales_tax',
          name: 'CA Sales Tax (10.25%)',
          amount_money: { amount: salesTaxCents, currency: 'USD' },
          calculation_phase: 'SUBTOTAL_PHASE',
          taxable: false
        }]
      } : {})
    }
  };

  const sqRes = await squareApiRequest(sqToken, 'POST', '/v2/orders', orderPayload);
  if (!sqRes.ok || !sqRes.data.order?.id) {
    const errDetail = sqRes.data?.errors?.[0]?.detail || `Square Order creation failed (HTTP ${sqRes.status}).`;
    const err = new Error(errDetail);
    err.code = 'SQUARE_ORDER_CREATE_FAILED';
    err.httpStatus = 502;
    throw err;
  }

  const squareOrderId = sqRes.data.order.id;
  await sessRef.set({
    paymentLedger: {
      ...ledger,
      squareOrderId,
      squareOrderBaseCents: expectedBaseTotalCents
    },
    updatedAt: Date.now()
  }, { merge: true });

  return squareOrderId;
}

function buildTenderReceiptLabel(t) {
  if (t.method === 'CASH') return 'Cash';
  const brand = String(t.cardBrand || 'Card').trim();
  const formattedBrand = brand.charAt(0).toUpperCase() + brand.slice(1).toLowerCase();
  return t.last4 && t.last4 !== 'XXXX'
    ? `${formattedBrand} ending in ${t.last4}`
    : formattedBrand;
}

function summarizeMixedTenderType(tenders) {
  const active = (tenders || []).filter(t => ['CAPTURED', 'AUTHORIZED'].includes(t.status));
  if (active.length === 0) return 'Unpaid';
  if (active.length === 1) {
    const only = active[0];
    if (only.method === 'CASH') return 'Cash';
    return buildTenderReceiptLabel(only);
  }
  const cashCount = active.filter(t => t.method === 'CASH').length;
  const cardCount = active.filter(t => t.method !== 'CASH').length;
  if (cashCount > 0 && cardCount > 0) {
    return cardCount > 1 ? `Mixed (Cash + ${cardCount} Cards)` : 'Mixed (Cash + Card)';
  }
  if (cardCount > 1) return `Split Cards (${cardCount})`;
  return `Split Cash (${cashCount})`;
}

async function settleCompleteSplitOrder({
  db,
  admin,
  sessRef,
  targetDevice,
  sqToken,
  deductInventoryForPaidOrder,
  completeSplitIdempotency = null
}) {
  const preSnap = await sessRef.get();
  if (!preSnap.exists) {
    const err = new Error('Checkout session not found.');
    err.httpStatus = 404;
    throw err;
  }
  const session = preSnap.data();
  let ledger = recalculateLedgerTotals(session.paymentLedger || buildEmptyLedger(session), session);

  if ((session.paymentStatus === 'PAID' || ledger.ledgerStatus === 'PAID') && session.completedOrderId) {
    const existingOrderSnap = await db.collection('orders').doc(session.completedOrderId).get();
    return {
      alreadyPaid: true,
      orderId: session.completedOrderId,
      orderDoc: existingOrderSnap.exists ? existingOrderSnap.data() : null,
      session,
      ledger
    };
  }

  if (ledger.remainingBalanceCents > 0) {
    return { settled: false, remainingBalanceCents: ledger.remainingBalanceCents, session, ledger };
  }

  const activeTenders = (ledger.tenders || []).filter(t => ['AUTHORIZED', 'CAPTURED'].includes(t.status));
  const sqOrderId = ledger.squareOrderId;
  let squareOrderState = 'COMPLETED';

  // PayOrder settles all autocomplete=false Cash & Card authorizations associated with squareOrderId atomically
  if (sqOrderId) {
    const paymentIds = activeTenders
      .map(t => t.squarePaymentId)
      .filter(Boolean);

    if (paymentIds.length > 0) {
      // Check current Square Order state first for idempotency
      const sqGet = await squareApiRequest(sqToken, 'GET', `/v2/orders/${encodeURIComponent(sqOrderId)}`);
      if (sqGet.ok && sqGet.data.order?.state === 'COMPLETED') {
        squareOrderState = 'COMPLETED';
      } else {
        const payOrdIdemp = crypto.createHash('md5').update(String(completeSplitIdempotency || `payord_${session.sessionId}_${paymentIds.length}_${activeTenders.length}`)).digest('hex');
        const payRes = await squareApiRequest(sqToken, 'POST', `/v2/orders/${encodeURIComponent(sqOrderId)}/pay`, {
          idempotency_key: payOrdIdemp,
          payment_ids: paymentIds
        });
        if (!payRes.ok || payRes.data.order?.state !== 'COMPLETED') {
          const sqErrMsg = payRes.data?.errors?.[0]?.detail || `Square PayOrder settlement failed (HTTP ${payRes.status}).`;
          await sessRef.update({
            'paymentLedger.ledgerStatus': 'READY_TO_SETTLE',
            lastError: sqErrMsg,
            updatedAt: Date.now()
          });
          const err = new Error(sqErrMsg);
          err.code = 'SQUARE_SETTLEMENT_FAILED';
          err.httpStatus = 402;
          throw err;
        }
        squareOrderState = payRes.data.order.state;
      }
    }
  }

  const now = Date.now();
  const capturedTenders = (ledger.tenders || []).map(t => {
    if (t.status === 'AUTHORIZED' || t.status === 'CAPTURED') {
      const principalCents = Number(t.principalAmountCents || 0);
      const frozenShare = Number(t.frozenTipShareCents || 0);
      const individualTip = Number(t.tipAmountCents || 0);
      const effectiveTipCents = ledger.tipMode === 'ORDER_FROZEN' ? frozenShare : individualTip;
      return {
        ...t,
        status: 'CAPTURED',
        capturedAt: t.capturedAt || now,
        receiptLabel: buildTenderReceiptLabel(t),
        appliedAmountCents: principalCents + frozenShare,
        tipAmountCents: effectiveTipCents,
        totalChargedCents: principalCents + effectiveTipCents
      };
    }
    return t;
  });

  const finalLedger = recalculateLedgerTotals({
    ...ledger,
    tenders: capturedTenders,
    settled: true,
    settledAt: now,
    squareOrderState,
    activeSplitTender: null,
    ledgerStatus: 'PAID'
  }, session);

  const f = session.financials || {};
  const cashTotalCents = capturedTenders
    .filter(t => t.status === 'CAPTURED' && t.method === 'CASH')
    .reduce((sum, t) => sum + Number(t.appliedAmountCents || 0), 0);
  const cardTotalCents = capturedTenders
    .filter(t => t.status === 'CAPTURED' && t.method !== 'CASH')
    .reduce((sum, t) => sum + Number(t.totalChargedCents || 0), 0);
  const totalTipsCents = finalLedger.tipMode === 'ORDER_FROZEN'
    ? finalLedger.frozenTipCents
    : capturedTenders.filter(t => t.status === 'CAPTURED').reduce((sum, t) => sum + Number(t.tipAmountCents || 0), 0);
  const totalGrandCents = finalLedger.baseTotalCents + totalTipsCents;

  // Deterministic per-session orderId ensures transactional deduplication -> NEVER 2 orders/KDS tickets
  const cleanSessSuffix = String(session.sessionId || `sess_${now}`).replace(/[^a-zA-Z0-9_]/g, '').slice(-14);
  const orderId = `pos_split_${now}_${cleanSessSuffix}`;
  const orderRef = db.collection('orders').doc(orderId);

  const receiptTenders = capturedTenders
    .filter(t => t.status === 'CAPTURED')
    .map(t => ({
      tenderId: t.tenderId,
      sequence: t.sequence,
      type: t.method === 'CASH' ? 'CASH' : 'CARD',
      method: t.method,
      label: buildTenderReceiptLabel(t),
      principalCents: t.principalAmountCents || 0,
      amountCents: t.appliedAmountCents || t.principalAmountCents || 0,
      amount: (t.appliedAmountCents || t.principalAmountCents || 0) / 100,
      tipCents: t.tipAmountCents || 0,
      tipAmount: (t.tipAmountCents || 0) / 100,
      totalChargedCents: t.totalChargedCents || 0,
      totalCharged: (t.totalChargedCents || 0) / 100,
      cashReceivedCents: t.cashReceivedCents || 0,
      changeDueCents: t.changeDueCents || 0,
      cardBrand: t.cardBrand || null,
      last4: t.last4 || null,
      squarePaymentId: t.squarePaymentId || null,
      squareOrderId: sqOrderId || null,
      authorizationCode: t.authorizationCode || null,
      status: 'CAPTURED',
      createdAt: t.createdAt,
      capturedAt: t.capturedAt
    }));

  const tenderTypeSummary = summarizeMixedTenderType(capturedTenders);
  const customItemCount = (session.lines || []).filter(l => l && l.isCustomItem).length;

  const paidOrderDoc = {
    id: orderId,
    orderId,
    source: receiptTenders.some(t => t.type === 'CARD') ? 'pos_pixel8a_square_sdk' : 'pos',
    registerId: session.registerId || 'reg_chromebook_01',
    deviceId: targetDevice,
    sessionId: session.sessionId,
    squareOrderId: sqOrderId || null,
    orderType: session.orderType || 'walk_in',
    customerName: session.customerName || 'Walk-in Guest',
    items: session.lines || [],
    lines: session.lines || [],
    customItemCount,
    hasCustomItems: customItemCount > 0,
    baseSubtotal: f.baseSubtotal || 0,
    taxableSubtotal: f.taxableSubtotal ?? f.discountedSubtotal ?? f.baseSubtotal ?? 0,
    nonTaxableSubtotal: f.nonTaxableSubtotal || 0,
    discountTotal: f.discountTotal || 0,
    discountedSubtotal: f.discountedSubtotal || f.baseSubtotal || 0,
    salesTax: f.salesTax || 0,
    tax: f.salesTax || 0,
    taxCents: f.salesTaxCents || Math.round((f.salesTax || 0) * 100),
    taxRate: f.taxRate || 0.1025,
    tipAmount: totalTipsCents / 100.0,
    tip: totalTipsCents / 100.0,
    tipCents: totalTipsCents,
    grandTotal: totalGrandCents / 100.0,
    total: totalGrandCents / 100.0,
    totalCents: totalGrandCents,
    grossTotalCents: totalGrandCents,
    financials: {
      ...f,
      tipCents: totalTipsCents,
      tipAmount: totalTipsCents / 100.0,
      grandTotalCents: totalGrandCents,
      grandTotal: totalGrandCents / 100.0
    },
    status: 'received',
    kdsHidden: false,
    paymentStatus: 'PAID',
    tenderType: tenderTypeSummary,
    isSplitPayment: receiptTenders.length > 1,
    tenders: receiptTenders,
    cashCollectedCents: cashTotalCents,
    cashCollected: cashTotalCents / 100.0,
    cardCollectedCents: cardTotalCents,
    cardCollected: cardTotalCents / 100.0,
    balanceDueCents: 0,
    balanceDue: 0.0,
    paymentDetails: {
      method: tenderTypeSummary,
      isSplitPayment: receiptTenders.length > 1,
      squareOrderId: sqOrderId || null,
      paymentId: receiptTenders.find(t => t.squarePaymentId)?.squarePaymentId || null,
      tenders: receiptTenders,
      totalCents: totalGrandCents,
      tipCents: totalTipsCents,
      sandbox: true
    },
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  };

  // Transaction ensures no second concurrent settlement creates another order for the same session
  const settledResult = await db.runTransaction(async (tx) => {
    const freshSnap = await tx.get(sessRef);
    const freshData = freshSnap.exists ? freshSnap.data() : {};
    if (freshData.completedOrderId) {
      return { orderId: freshData.completedOrderId, createdNew: false };
    }
    tx.set(orderRef, paidOrderDoc);
    tx.update(sessRef, {
      status: 'PAYMENT_SUCCESS',
      paymentStatus: 'PAID',
      completedOrderId: orderId,
      paymentLedger: finalLedger,
      paymentDetails: paidOrderDoc.paymentDetails,
      tipCents: totalTipsCents,
      tipAmount: totalTipsCents / 100.0,
      finalTotalCents: totalGrandCents,
      finalTotal: totalGrandCents / 100.0,
      editRequested: false,
      editRequestedAt: null,
      paymentAttemptId: null,
      lastError: null,
      updatedAt: now
    });
    return { orderId, createdNew: true };
  });

  if (settledResult.createdNew) {
    await deductInventoryForPaidOrder(orderId, paidOrderDoc);
  }

  return {
    settled: true,
    createdNew: settledResult.createdNew,
    orderId: settledResult.orderId,
    orderDoc: paidOrderDoc,
    ledger: finalLedger
  };
}

async function handleSplitAndCustomRoutes({
  req,
  res,
  urlPath,
  db,
  admin,
  TAX_RATE,
  getSquareSandboxAccessToken,
  getSquareExpectedLocationId,
  deductInventoryForPaidOrder,
  resolveLinePricingFromMenu
}) {
  // ─── 1. CUSTOM ITEM CONFIG & AUTHORIZATION ─────────────────────────────────
  if (urlPath.includes('/customItem/config')) {
    const ref = db.collection('pos_custom_item_config').doc('default');
    if (req.method === 'GET') {
      const cfg = await getCustomItemConfig(db);
      const { managerPin: _redactedPin, authSecret: _redactedSec, ...safeConfig } = cfg;
      return res.status(200).json({
        success: true,
        config: safeConfig
      });
    }
    if (req.method === 'POST') {
      const body = req.body || {};
      const allowedPatch = {};
      if (typeof body.allowCustomItems === 'boolean') allowedPatch.allowCustomItems = body.allowCustomItems;
      if (typeof body.maxCashierUnitPriceCents === 'number') allowedPatch.maxCashierUnitPriceCents = Math.max(0, Math.round(body.maxCashierUnitPriceCents));
      if (typeof body.maxManagerUnitPriceCents === 'number') allowedPatch.maxManagerUnitPriceCents = Math.max(100, Math.round(body.maxManagerUnitPriceCents));
      if (typeof body.requirePinForTaxExempt === 'boolean') allowedPatch.requirePinForTaxExempt = body.requirePinForTaxExempt;
      if (typeof body.requireManagerPinAlways === 'boolean') allowedPatch.requireManagerPinAlways = body.requireManagerPinAlways;
      if (typeof body.managerPin === 'string' && body.managerPin.trim().length >= 4) allowedPatch.managerPin = body.managerPin.trim().slice(0, 12);
      allowedPatch.updatedAt = Date.now();
      await ref.set(allowedPatch, { merge: true });
      const updated = await getCustomItemConfig(db);
      const { managerPin: _redactedPin, authSecret: _redactedSec, ...safeConfig } = updated;
      return res.status(200).json({ success: true, config: safeConfig });
    }
  }

  if (req.method === 'POST' && urlPath.includes('/customItem/validate')) {
    const body = req.body || {};
    const line = body.line || body;
    try {
      const authRes = await validateCustomLinesAuthorization({
        db,
        lines: [{ ...line, isCustomItem: true }],
        bodyManagerPin: body.managerPin || '',
        registerId: body.registerId || 'reg_chromebook_01'
      });
      return res.status(200).json({
        success: true,
        line: authRes.validatedCustomLines[0]
      });
    } catch (e) {
      return res.status(e.httpStatus || 403).json({
        error: `${e.code || 'CUSTOM_ITEM_ERROR'}: ${e.message}`,
        code: e.code || 'CUSTOM_ITEM_ERROR',
        message: e.message
      });
    }
  }

  // ─── 2. SPLIT TIP MODE & FREEZE WHOLE-ORDER TIP ─────────────────────────────
  if (req.method === 'POST' && urlPath.includes('/split/tipMode')) {
    const body = req.body || {};
    const deviceId = String(body.deviceId || 'pixel8a_terminal_01').trim() || 'pixel8a_terminal_01';
    const requestedMode = String(body.tipMode || 'PER_TENDER').toUpperCase() === 'ORDER_FROZEN'
      ? 'ORDER_FROZEN'
      : 'PER_TENDER';
    const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
    const snap = await sessRef.get();
    if (!snap.exists) return res.status(404).json({ error: 'Checkout session not found.' });
    const s = snap.data();

    const curLedger = recalculateLedgerTotals(s.paymentLedger || buildEmptyLedger(s), s);
    if (curLedger.hasCompletedOrAuthorizedTenders) {
      return res.status(409).json({
        error: 'CANNOT_CHANGE_TIP_MODE_AFTER_TENDER',
        code: 'CANNOT_CHANGE_TIP_MODE_AFTER_TENDER',
        message: 'Tip mode cannot be changed after a split payment has started.'
      });
    }

    const frozenTipCents = requestedMode === 'ORDER_FROZEN'
      ? Math.max(0, Math.min(10000, Number.isInteger(body.frozenTipCents) ? body.frozenTipCents : Math.round((Number(body.frozenTipAmount ?? s.tipAmount ?? 0) || 0) * 100)))
      : 0;

    const nextLedger = recalculateLedgerTotals({
      ...curLedger,
      tipMode: requestedMode,
      frozenTipCents,
      equalSplitPlan: null
    }, s);

    await sessRef.update({
      paymentLedger: nextLedger,
      tipCents: frozenTipCents,
      tipAmount: frozenTipCents / 100,
      updatedAt: Date.now()
    });
    return res.status(200).json({ success: true, paymentLedger: nextLedger });
  }

  // ─── 3. EQUAL BILL SPLIT PLANNER (DETERMINISTIC CENTS) ─────────────────────
  if (req.method === 'POST' && urlPath.includes('/split/equalPlan')) {
    const body = req.body || {};
    const deviceId = String(body.deviceId || 'pixel8a_terminal_01').trim() || 'pixel8a_terminal_01';
    const splitCount = parseInt(body.splitCount || 2, 10) || 2;
    const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
    const snap = await sessRef.get();
    if (!snap.exists) return res.status(404).json({ error: 'Checkout session not found.' });
    const s = snap.data();
    const ledger = recalculateLedgerTotals(s.paymentLedger || buildEmptyLedger(s), s);

    if (splitCount < 2 || splitCount > 12) {
      return res.status(400).json({
        error: 'INVALID_SPLIT_COUNT',
        code: 'INVALID_SPLIT_COUNT',
        message: 'Split count must be between 2 and 12 people.'
      });
    }

    const existingPaidShares = (ledger.equalSplitPlan?.shares || []).filter(sh => sh.status === 'PAID');
    const targetToSplit = ledger.remainingBalanceCents;
    const newShares = computeEqualSplitShares(targetToSplit, splitCount).map((sh, idx) => ({
      ...sh,
      shareIndex: existingPaidShares.length + idx + 1,
      label: `Share ${existingPaidShares.length + idx + 1}`
    }));

    const equalSplitPlan = {
      splitCount,
      totalSplitCents: targetToSplit,
      shares: [...existingPaidShares, ...newShares],
      updatedAt: Date.now()
    };

    const nextLedger = recalculateLedgerTotals({ ...ledger, equalSplitPlan }, s);
    await sessRef.update({ paymentLedger: nextLedger, updatedAt: Date.now() });
    return res.status(200).json({ success: true, paymentLedger: nextLedger, equalSplitPlan });
  }

  // ─── 4. PARTIAL OR FINAL SPLIT CASH TENDER ──────────────────────────────────
  if (req.method === 'POST' && urlPath.includes('/split/cash')) {
    const body = req.body || {};
    const deviceId = String(body.deviceId || 'pixel8a_terminal_01').trim() || 'pixel8a_terminal_01';
    const amountCents = Number.isInteger(body.amountCents)
      ? body.amountCents
      : Math.round((Number(body.amount || 0) || 0) * 100);
    const cashReceivedCents = Number.isInteger(body.cashReceivedCents)
      ? body.cashReceivedCents
      : Math.round((Number(body.cashReceived ?? (amountCents / 100)) || 0) * 100);
    const idempotencyKey = String(body.idempotencyKey || `scash_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`).trim().slice(0, 100);

    if (amountCents <= 0) {
      return res.status(400).json({
        error: 'INVALID_SPLIT_AMOUNT',
        code: 'INVALID_SPLIT_AMOUNT',
        message: 'Payment amount must be greater than $0.00.'
      });
    }
    if (cashReceivedCents < amountCents) {
      return res.status(400).json({
        error: 'INSUFFICIENT_CASH',
        code: 'INSUFFICIENT_CASH',
        message: 'Cash received must cover the allocated cash payment amount.'
      });
    }

    const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
    const sqToken = getSquareSandboxAccessToken();
    const locationId = getSquareExpectedLocationId();

    const preSnap = await sessRef.get();
    if (!preSnap.exists || !Array.isArray(preSnap.data().lines) || preSnap.data().lines.length === 0) {
      return res.status(400).json({ error: 'EMPTY_CART', code: 'EMPTY_CART', message: 'Add dishes before taking payment.' });
    }
    const preSess = preSnap.data();
    const preLedger = recalculateLedgerTotals(preSess.paymentLedger || buildEmptyLedger(preSess), preSess);

    // Ensure 1 Square Order exists before recording Square CASH payment with autocomplete=false
    const sqOrderId = await ensureSquareOrderForSession(sessRef, { ...preSess, paymentLedger: preLedger }, sqToken, locationId);

    const txRes = await db.runTransaction(async (tx) => {
      const snap = await tx.get(sessRef);
      const s = snap.data();
      let ledger = recalculateLedgerTotals(s.paymentLedger || buildEmptyLedger(s), s);
      ledger.squareOrderId = ledger.squareOrderId || sqOrderId;

      if (ledger.ledgerStatus === 'PAID' || s.paymentStatus === 'PAID') {
        return { alreadyPaid: true, orderId: s.completedOrderId, ledger };
      }
      if (ledger.activeSplitTender && ledger.activeSplitTender.status === 'PAYMENT_PROCESSING') {
        return { conflict: 'CARD_IN_FLIGHT', message: 'Wait for active card tap on Pixel to finish before taking cash.' };
      }
      const dup = (ledger.tenders || []).find(t => t.idempotencyKey === idempotencyKey && ['CAPTURED', 'AUTHORIZED'].includes(t.status));
      if (dup) {
        return { duplicateTender: true, tender: dup, ledger };
      }
      if (amountCents > ledger.remainingBalanceCents) {
        return {
          invalidAmount: true,
          message: `Amount exceeds remaining balance ($${(ledger.remainingBalanceCents / 100).toFixed(2)}).`
        };
      }

      const tenderId = `tnd_cash_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
      const sequence = (ledger.tenders || []).length + 1;
      const { principalAmountCents, frozenTipShareCents } = allocateSplitAmountParts(ledger, amountCents);
      const changeDueCents = Math.max(0, cashReceivedCents - amountCents);

      const newTender = {
        tenderId,
        sequence,
        method: 'CASH',
        paymentAttemptId: idempotencyKey,
        idempotencyKey,
        principalAmountCents,
        frozenTipShareCents,
        tipAmountCents: frozenTipShareCents,
        appliedAmountCents: amountCents,
        totalChargedCents: amountCents,
        cashReceivedCents,
        changeDueCents,
        status: 'AUTHORIZED', // Upgraded to CAPTURED when Square Payment is created + settled
        squarePaymentId: null,
        squareOrderId: ledger.squareOrderId,
        shareIndex: Number.isInteger(body.shareIndex) ? body.shareIndex : null,
        createdAt: Date.now()
      };

      const nextTenders = [...(ledger.tenders || []), newTender];
      let nextPlan = ledger.equalSplitPlan;
      if (nextPlan && Array.isArray(nextPlan.shares) && Number.isInteger(body.shareIndex)) {
        nextPlan = {
          ...nextPlan,
          shares: nextPlan.shares.map(sh => sh.shareIndex === body.shareIndex ? { ...sh, status: 'PAID', tenderId } : sh)
        };
      }

      const nextLedger = recalculateLedgerTotals({
        ...ledger,
        tenders: nextTenders,
        equalSplitPlan: nextPlan,
        activeSplitTender: null,
        orderSnapshotLocked: true
      }, s);

      tx.update(sessRef, {
        status: nextLedger.remainingBalanceCents > 0 ? 'PARTIALLY_PAID' : 'READY_TO_SETTLE',
        paymentLedger: nextLedger,
        editRequested: false,
        lastError: null,
        updatedAt: Date.now()
      });

      return { reserved: true, tender: newTender, ledger: nextLedger, sqOrderId: ledger.squareOrderId };
    });

    if (txRes.alreadyPaid) {
      return res.status(200).json({ success: true, alreadyPaid: true, orderId: txRes.orderId, paymentLedger: txRes.ledger });
    }
    if (txRes.duplicateTender) {
      return res.status(200).json({ success: true, duplicateReplay: true, tender: txRes.tender, paymentLedger: txRes.ledger });
    }
    if (txRes.conflict) {
      return res.status(409).json({ error: txRes.conflict, code: txRes.conflict, message: txRes.message });
    }
    if (txRes.invalidAmount) {
      return res.status(400).json({ error: 'EXCEEDS_REMAINING_BALANCE', code: 'EXCEEDS_REMAINING_BALANCE', message: txRes.message });
    }

    // Record documented Square Cash Payment (autocomplete=false) tied to squareOrderId
    const t = txRes.tender;
    const cashSqIdemp = crypto.createHash('md5').update(String(t.idempotencyKey || `scash_${Date.now()}`)).digest('hex');
    const cashSqPayload = {
      idempotency_key: cashSqIdemp,
      source_id: 'CASH',
      order_id: txRes.sqOrderId,
      autocomplete: false,
      amount_money: { amount: t.principalAmountCents, currency: 'USD' },
      ...(t.frozenTipShareCents > 0 ? { tip_money: { amount: t.frozenTipShareCents, currency: 'USD' } } : {}),
      cash_details: {
        buyer_supplied_money: {
          amount: Math.max(t.principalAmountCents, t.cashReceivedCents - t.frozenTipShareCents),
          currency: 'USD'
        }
      },
      reference_id: t.tenderId.slice(0, 40)
    };

    const sqCashRes = await squareApiRequest(sqToken, 'POST', '/v2/payments', cashSqPayload);
    if (!sqCashRes.ok || !sqCashRes.data.payment?.id) {
      // Rollback reserved cash tender cleanly since Square Cash recording failed before settlement
      const failSnap = await sessRef.get();
      const failSess = failSnap.data();
      const rolledTenders = (failSess.paymentLedger?.tenders || []).map(x =>
        x.tenderId === t.tenderId ? { ...x, status: 'FAILED', errorMessage: sqCashRes.data?.errors?.[0]?.detail || 'Square cash recording failed' } : x
      );
      const rolledLedger = recalculateLedgerTotals({ ...failSess.paymentLedger, tenders: rolledTenders }, failSess);
      await sessRef.update({
        paymentLedger: rolledLedger,
        status: rolledLedger.remainingBalanceCents < rolledLedger.splitTargetCents ? 'PARTIALLY_PAID' : 'DRAFT',
        updatedAt: Date.now()
      });
      return res.status(502).json({
        error: 'SQUARE_CASH_RECORD_FAILED',
        code: 'SQUARE_CASH_RECORD_FAILED',
        message: sqCashRes.data?.errors?.[0]?.detail || 'Unable to record cash payment on Square.'
      });
    }

    // Attach Square Cash payment ID & upgrade cash tender to CAPTURED
    const curSnap = await sessRef.get();
    const curSess = curSnap.data();
    const updatedTenders = (curSess.paymentLedger?.tenders || []).map(x =>
      x.tenderId === t.tenderId
        ? { ...x, status: 'CAPTURED', squarePaymentId: sqCashRes.data.payment.id, capturedAt: Date.now() }
        : x
    );
    const updatedLedger = recalculateLedgerTotals({ ...curSess.paymentLedger, tenders: updatedTenders }, curSess);
    await sessRef.update({
      paymentLedger: updatedLedger,
      status: updatedLedger.remainingBalanceCents > 0 ? 'PARTIALLY_PAID' : 'READY_TO_SETTLE',
      updatedAt: Date.now()
    });

    if (updatedLedger.remainingBalanceCents === 0) {
      const settled = await settleCompleteSplitOrder({
        db,
        admin,
        sessRef,
        targetDevice: deviceId,
        sqToken,
        deductInventoryForPaidOrder
      });
      return res.status(200).json({
        success: true,
        settled: true,
        orderId: settled.orderId,
        paymentLedger: settled.ledger,
        cashReceived: t.cashReceivedCents / 100,
        changeDue: t.changeDueCents / 100,
        amountApplied: t.appliedAmountCents / 100
      });
    }

    return res.status(200).json({
      success: true,
      settled: false,
      tender: { ...t, squarePaymentId: sqCashRes.data.payment.id, status: 'CAPTURED' },
      paymentLedger: updatedLedger,
      cashReceived: t.cashReceivedCents / 100,
      changeDue: t.changeDueCents / 100,
      amountApplied: t.appliedAmountCents / 100
    });
  }

  // ─── 5. INITIATE PARTIAL / SPLIT CARD PAYMENT ON PIXEL ──────────────────────
  if (req.method === 'POST' && urlPath.includes('/split/card/start')) {
    const body = req.body || {};
    const deviceId = String(body.deviceId || 'pixel8a_terminal_01').trim() || 'pixel8a_terminal_01';
    const amountCents = Number.isInteger(body.amountCents)
      ? body.amountCents
      : Math.round((Number(body.amount || 0) || 0) * 100);

    if (amountCents <= 0) {
      return res.status(400).json({ error: 'INVALID_SPLIT_AMOUNT', code: 'INVALID_SPLIT_AMOUNT', message: 'Card payment amount must be greater than $0.00.' });
    }

    const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
    const sqToken = getSquareSandboxAccessToken();
    const locationId = getSquareExpectedLocationId();

    const preSnap = await sessRef.get();
    if (!preSnap.exists || !Array.isArray(preSnap.data().lines) || preSnap.data().lines.length === 0) {
      return res.status(400).json({ error: 'EMPTY_CART', code: 'EMPTY_CART', message: 'Add dishes before charging card.' });
    }
    const preSess = preSnap.data();
    const preLedger = recalculateLedgerTotals(preSess.paymentLedger || buildEmptyLedger(preSess), preSess);
    const sqOrderId = await ensureSquareOrderForSession(sessRef, { ...preSess, paymentLedger: preLedger }, sqToken, locationId);

    const txRes = await db.runTransaction(async (tx) => {
      const snap = await tx.get(sessRef);
      const s = snap.data();
      let ledger = recalculateLedgerTotals(s.paymentLedger || buildEmptyLedger(s), s);
      ledger.squareOrderId = ledger.squareOrderId || sqOrderId;

      if (ledger.ledgerStatus === 'PAID' || s.paymentStatus === 'PAID') {
        return { conflict: 'SESSION_ALREADY_PAID', message: 'Order is already paid.' };
      }
      if (s.status === 'PAYMENT_PROCESSING' || ledger.activeSplitTender?.status === 'PAYMENT_PROCESSING') {
        return { conflict: 'TENDER_ALREADY_IN_FLIGHT', message: 'A card payment is already processing. Complete or check it first.' };
      }
      if (amountCents > ledger.remainingBalanceCents) {
        return { invalidAmount: true, message: `Amount exceeds remaining balance ($${(ledger.remainingBalanceCents / 100).toFixed(2)}).` };
      }

      const tenderId = `tnd_card_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
      const sequence = (ledger.tenders || []).length + 1;
      const { principalAmountCents, frozenTipShareCents } = allocateSplitAmountParts(ledger, amountCents);
      const f = s.financials || {};
      const discountedSubCents = Number(f.discountedSubtotalCents || 0);
      const baseTotCents = Math.max(1, getSessionBaseTotalCents(s));
      const allocatedPreTaxBasisCents = Math.round(principalAmountCents * (discountedSubCents / baseTotCents));
      const allowCustomerTip = ledger.tipMode !== 'ORDER_FROZEN';
      const initialTipCents = allowCustomerTip ? 0 : frozenTipShareCents;
      const totalToTapCents = principalAmountCents + initialTipCents;
      const attemptId = crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : crypto.randomBytes(16).toString('hex');
      const nonce = crypto.createHmac('sha256', 'sec_token_pixel8a_abc123xyz789')
        .update(`${s.sessionId}:${tenderId}:${totalToTapCents}:0`)
        .digest('hex');

      const activeSplitTender = {
        tenderId,
        sequence,
        method: 'CARD_PIXEL',
        squareOrderId: ledger.squareOrderId,
        amountCents,
        principalAmountCents,
        frozenTipShareCents,
        allocatedPreTaxBasisCents,
        allowCustomerTip,
        selectedTipType: allowCustomerTip ? 'tip_not_selected' : 'frozen',
        tipCents: initialTipCents,
        tipRevision: 0,
        totalToTapCents,
        paymentAttemptId: attemptId,
        paymentNonce: nonce,
        shareIndex: Number.isInteger(body.shareIndex) ? body.shareIndex : null,
        status: 'READY_FOR_PAYMENT',
        startedAt: Date.now(),
        expiresAt: Date.now() + (8 * 60 * 1000)
      };

      const nextLedger = recalculateLedgerTotals({
        ...ledger,
        activeSplitTender
      }, s);

      tx.update(sessRef, {
        status: 'SPLIT_CARD_PAYMENT',
        paymentStatus: nextLedger.hasCompletedOrAuthorizedTenders ? 'PARTIALLY_PAID' : 'UNPAID',
        paymentLedger: nextLedger,
        paymentAttemptId: attemptId,
        editRequested: false,
        lastError: null,
        updatedAt: Date.now(),
        expiresAt: Date.now() + (8 * 60 * 1000)
      });

      return { activeSplitTender, ledger: nextLedger };
    });

    if (txRes.conflict) {
      return res.status(409).json({ error: txRes.conflict, code: txRes.conflict, message: txRes.message });
    }
    if (txRes.invalidAmount) {
      return res.status(400).json({ error: 'EXCEEDS_REMAINING_BALANCE', code: 'EXCEEDS_REMAINING_BALANCE', message: txRes.message });
    }

    return res.status(200).json({
      success: true,
      activeSplitTender: txRes.activeSplitTender,
      paymentLedger: txRes.ledger
    });
  }

  // ─── 6. PER-TENDER TIP FOR SPLIT CARD PAYMENT (MODE B ONLY) ────────────────
  if (req.method === 'POST' && urlPath.includes('/split/card/tip')) {
    const body = req.body || {};
    const deviceId = String(body.deviceId || 'pixel8a_terminal_01').trim() || 'pixel8a_terminal_01';
    const { sessionId, tenderId, selectedTipType, customTipAmount, tipRevision } = body;
    const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
    const snap = await sessRef.get();
    if (!snap.exists) return res.status(404).json({ error: 'Session not found.' });
    const s = snap.data();

    if (sessionId && s.sessionId !== sessionId) {
      return res.status(409).json({ error: 'STALE_SESSION_TIP', message: 'Stale checkout session.' });
    }

    const ledger = recalculateLedgerTotals(s.paymentLedger || buildEmptyLedger(s), s);
    const active = ledger.activeSplitTender;
    if (!active || (tenderId && active.tenderId !== tenderId)) {
      return res.status(409).json({ error: 'STALE_SPLIT_TENDER', message: 'Active split tender has changed.' });
    }
    if (ledger.tipMode === 'ORDER_FROZEN' || !active.allowCustomerTip) {
      return res.status(409).json({
        error: 'TIP_ALREADY_FROZEN',
        code: 'TIP_ALREADY_FROZEN',
        message: 'Order tip is already finalized for this order.'
      });
    }
    if (active.status === 'PAYMENT_PROCESSING' || s.status === 'PAYMENT_PROCESSING') {
      return res.status(409).json({ error: 'TENDER_LOCKED_FOR_PAYMENT', message: 'Card payment already in progress.' });
    }

    const incomingRev = Number(tipRevision || 0);
    const existingRev = Number(active.tipRevision || 0);
    if (incomingRev > 0 && existingRev > 0 && incomingRev < existingRev) {
      return res.status(409).json({ error: 'STALE_TIP_REVISION', message: 'Newer tip already applied.' });
    }

    const basisCents = Math.max(0, Number(active.allocatedPreTaxBasisCents || active.principalAmountCents || 0));
    let tipCents = 0;
    if (selectedTipType === '10%') tipCents = Math.round(basisCents * 0.10);
    else if (selectedTipType === '15%') tipCents = Math.round(basisCents * 0.15);
    else if (selectedTipType === '18%') tipCents = Math.round(basisCents * 0.18);
    else if (selectedTipType === '20%') tipCents = Math.round(basisCents * 0.20);
    else if (selectedTipType === 'custom') {
      tipCents = Math.max(0, Math.min(10000, Math.round((Number(customTipAmount || 0) || 0) * 100)));
    }

    const newRev = Math.max(incomingRev, existingRev + 1);
    const totalToTapCents = active.principalAmountCents + tipCents;
    const nonce = crypto.createHmac('sha256', 'sec_token_pixel8a_abc123xyz789')
      .update(`${s.sessionId}:${active.tenderId}:${totalToTapCents}:${newRev}`)
      .digest('hex');

    const updatedActive = {
      ...active,
      selectedTipType: selectedTipType || 'no_tip',
      tipCents,
      tipRevision: newRev,
      totalToTapCents,
      paymentNonce: nonce
    };

    const nextLedger = recalculateLedgerTotals({ ...ledger, activeSplitTender: updatedActive }, s);
    await sessRef.update({
      paymentLedger: nextLedger,
      updatedAt: Date.now()
    });

    return res.status(200).json({
      success: true,
      activeSplitTender: updatedActive,
      paymentLedger: nextLedger
    });
  }

  // ─── 7. SPLIT CARD STATUS (PROCESSING LOCK BEFORE TAP) ──────────────────────
  if (req.method === 'POST' && urlPath.includes('/split/card/status')) {
    const body = req.body || {};
    const deviceId = String(body.deviceId || 'pixel8a_terminal_01').trim() || 'pixel8a_terminal_01';
    const { sessionId, tenderId, status, paymentAttemptId, lastError } = body;
    const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
    const snap = await sessRef.get();
    if (!snap.exists) return res.status(404).json({ error: 'Session not found.' });
    const s = snap.data();

    if (sessionId && s.sessionId !== sessionId) {
      return res.status(409).json({ error: 'STALE_SESSION_STATUS', message: 'Session changed.' });
    }
    const ledger = recalculateLedgerTotals(s.paymentLedger || buildEmptyLedger(s), s);
    const active = ledger.activeSplitTender;
    if (!active || (tenderId && active.tenderId !== tenderId)) {
      return res.status(409).json({ error: 'STALE_SPLIT_TENDER', message: 'Active tender already closed.' });
    }

    const reqStatus = String(status || 'PAYMENT_PROCESSING');
    const updatedActive = {
      ...active,
      status: reqStatus,
      ...(paymentAttemptId ? { paymentAttemptId: String(paymentAttemptId) } : {}),
      ...(reqStatus === 'PAYMENT_PROCESSING' ? { paymentStartedAt: active.paymentStartedAt || Date.now() } : {})
    };
    const nextLedger = recalculateLedgerTotals({ ...ledger, activeSplitTender: updatedActive }, s);
    const topStatus = reqStatus === 'PAYMENT_PROCESSING'
      ? 'PAYMENT_PROCESSING'
      : 'SPLIT_CARD_PAYMENT';

    await sessRef.update({
      status: topStatus,
      paymentLedger: nextLedger,
      paymentAttemptId: updatedActive.paymentAttemptId || null,
      paymentStartedAt: reqStatus === 'PAYMENT_PROCESSING' ? (updatedActive.paymentStartedAt || Date.now()) : s.paymentStartedAt,
      ...(lastError !== undefined ? { lastError: lastError || null } : {}),
      updatedAt: Date.now(),
      expiresAt: Math.max(Number(s.expiresAt || 0), Date.now() + (8 * 60 * 1000))
    });

    return res.status(200).json({ success: true, activeSplitTender: updatedActive, paymentLedger: nextLedger });
  }

  // ─── 7.5. CANCEL PENDING UNCHARGED SPLIT CARD PROMPT ───────────────────────
  if (req.method === 'POST' && urlPath.includes('/split/card/cancel')) {
    const body = req.body || {};
    const deviceId = String(body.deviceId || 'pixel8a_terminal_01').trim() || 'pixel8a_terminal_01';
    const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
    const snap = await sessRef.get();
    if (!snap.exists) return res.status(404).json({ error: 'Session not found.' });
    const s = snap.data();

    const ledger = recalculateLedgerTotals(s.paymentLedger || buildEmptyLedger(s), s);
    const active = ledger.activeSplitTender;
    if (!active) {
      return res.status(200).json({ success: true, alreadyIdle: true, paymentLedger: ledger });
    }
    if (active.status === 'PAYMENT_PROCESSING' || s.status === 'PAYMENT_PROCESSING') {
      return res.status(409).json({
        error: 'PAYMENT_IN_FLIGHT',
        code: 'PAYMENT_IN_FLIGHT',
        message: 'Card tap is processing. Verify payment status before canceling.'
      });
    }

    const nextLedger = recalculateLedgerTotals({ ...ledger, activeSplitTender: null }, s);
    const nextStatus = nextLedger.hasCompletedOrAuthorizedTenders ? 'PARTIALLY_PAID' : 'DRAFT';

    await sessRef.update({
      status: nextStatus,
      paymentLedger: nextLedger,
      paymentAttemptId: null,
      lastError: null,
      updatedAt: Date.now()
    });

    return res.status(200).json({
      success: true,
      status: nextStatus,
      paymentLedger: nextLedger
    });
  }

  // ─── 8. COMPLETE / AUTHORIZE SPLIT CARD PAYMENT & SETTLE IF BALANCE == 0 ────
  if (req.method === 'POST' && urlPath.includes('/split/card/complete')) {
    const body = req.body || {};
    const deviceId = String(body.deviceId || 'pixel8a_terminal_01').trim() || 'pixel8a_terminal_01';
    const { sessionId, tenderId, paymentNonce, squarePaymentResult, paymentStatus, errorMessage } = body;
    const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
    const snap = await sessRef.get();
    if (!snap.exists) return res.status(404).json({ error: 'Session not found.' });
    const s = snap.data();

    if (sessionId && s.sessionId !== sessionId) {
      return res.status(409).json({ error: 'STALE_SESSION', message: 'Session superseded.' });
    }

    let ledger = recalculateLedgerTotals(s.paymentLedger || buildEmptyLedger(s), s);
    if ((ledger.ledgerStatus === 'PAID' || s.paymentStatus === 'PAID') && s.completedOrderId) {
      return res.status(200).json({ success: true, settled: true, alreadyPaid: true, orderId: s.completedOrderId, paymentLedger: ledger });
    }

    const active = ledger.activeSplitTender;
    // Replay check: if tender already committed cleanly to ledger.tenders[], return idempotently
    if (!active || (tenderId && active.tenderId !== tenderId)) {
      const existingDone = (ledger.tenders || []).find(t =>
        (tenderId && t.tenderId === tenderId) ||
        (squarePaymentResult?.paymentId && t.squarePaymentId === squarePaymentResult.paymentId)
      );
      if (existingDone && ['AUTHORIZED', 'CAPTURED'].includes(existingDone.status)) {
        return res.status(200).json({ success: true, settled: ledger.ledgerStatus === 'PAID', orderId: s.completedOrderId || null, tender: existingDone, paymentLedger: ledger });
      }
      return res.status(409).json({ error: 'STALE_SPLIT_TENDER', code: 'STALE_SPLIT_TENDER', message: 'Split tender is no longer active.' });
    }

    // Handle customer declined or canceled current partial card attempt (preserve earlier tenders!)
    const rawPayStatus = String(paymentStatus || squarePaymentResult?.status || '').toUpperCase();
    if (rawPayStatus === 'DECLINED' || rawPayStatus === 'FAILED' || rawPayStatus === 'CANCELLED' || rawPayStatus === 'CANCELED') {
      const normalizedStatus = (rawPayStatus === 'CANCELLED' || rawPayStatus === 'CANCELED') ? 'CANCELED' : 'FAILED';
      const failedRecord = {
        ...active,
        status: normalizedStatus,
        errorMessage: errorMessage || (normalizedStatus === 'CANCELED' ? 'Card prompt canceled.' : 'Card declined ($0 charged).'),
        completedAt: Date.now()
      };
      const cleanTenders = [...(ledger.tenders || []).filter(t => t.tenderId !== active.tenderId), failedRecord];
      const nextLedger = recalculateLedgerTotals({
        ...ledger,
        tenders: cleanTenders,
        activeSplitTender: null
      }, s);
      const nextTopStatus = normalizedStatus === 'CANCELED'
        ? (nextLedger.hasCompletedOrAuthorizedTenders ? 'PARTIALLY_PAID' : 'CANCELLED')
        : 'PAYMENT_DECLINED';

      await sessRef.update({
        status: nextTopStatus,
        paymentLedger: nextLedger,
        paymentAttemptId: null,
        lastError: failedRecord.errorMessage,
        updatedAt: Date.now()
      });

      return res.status(200).json({
        success: false,
        settled: false,
        status: nextTopStatus,
        tenderStatus: normalizedStatus,
        paymentLedger: nextLedger,
        message: failedRecord.errorMessage
      });
    }

    if (paymentNonce && active.paymentNonce && paymentNonce !== active.paymentNonce) {
      return res.status(403).json({ error: 'INVALID_PAYMENT_NONCE', code: 'INVALID_PAYMENT_NONCE', message: 'Payment security token mismatch.' });
    }

    const paymentId = squarePaymentResult?.paymentId || body.paymentId;
    if (!paymentId) {
      return res.status(400).json({ error: 'MISSING_PAYMENT_ID', code: 'MISSING_PAYMENT_ID', message: 'Square payment ID required.' });
    }

    const sqToken = getSquareSandboxAccessToken();
    const sqRes = await squareApiRequest(sqToken, 'GET', `/v2/payments/${encodeURIComponent(paymentId)}`).catch(() => null);
    if (!sqRes || !sqRes.ok || !sqRes.data.payment) {
      await sessRef.update({
        status: 'PAYMENT_VERIFICATION_FAILED',
        'paymentLedger.activeSplitTender.status': 'PAYMENT_VERIFICATION_FAILED',
        lastError: `Unable to verify Square payment ${paymentId}.`,
        updatedAt: Date.now()
      });
      return res.status(402).json({
        error: 'SQUARE_PAYMENT_UNVERIFIED',
        code: 'SQUARE_PAYMENT_UNVERIFIED',
        message: 'Could not verify card payment with Square yet. Do not charge card again.'
      });
    }

    const sqPay = sqRes.data.payment;
    if (!['APPROVED', 'COMPLETED'].includes(sqPay.status)) {
      return res.status(402).json({
        error: 'SQUARE_PAYMENT_NOT_APPROVED',
        message: `Square payment status is ${sqPay.status}.`
      });
    }

    if (sqPay.location_id !== getSquareExpectedLocationId()) {
      return res.status(400).json({ error: 'LOCATION_MISMATCH', message: 'Square payment location mismatch.' });
    }
    if (sqPay.amount_money?.amount !== active.principalAmountCents) {
      return res.status(400).json({
        error: 'FINANCIAL_MISMATCH',
        message: `Expected tender base ${active.principalAmountCents} cents, Square reported ${sqPay.amount_money?.amount} cents.`
      });
    }
    const sqTipCents = Number(sqPay.tip_money?.amount || 0);
    if (active.tipCents && sqTipCents !== active.tipCents) {
      return res.status(400).json({
        error: 'TIP_MISMATCH',
        message: `Expected tip ${active.tipCents} cents, Square reported ${sqTipCents} cents.`
      });
    }
    if (active.squareOrderId && sqPay.order_id && sqPay.order_id !== active.squareOrderId) {
      return res.status(400).json({ error: 'ORDER_ID_MISMATCH', message: 'Square payment order_id mismatch.' });
    }

    // Anti-replay check across historical orders
    const dupOrderSnap = await db.collection('orders').where('paymentDetails.paymentId', '==', sqPay.id).limit(1).get();
    if (!dupOrderSnap.empty && dupOrderSnap.docs[0].data().sessionId !== s.sessionId) {
      return res.status(409).json({ error: 'PAYMENT_ALREADY_CLAIMED', message: 'Square payment ID already claimed on another order.' });
    }

    const committedTender = await db.runTransaction(async (tx) => {
      const fSnap = await tx.get(sessRef);
      const fSess = fSnap.data();
      let fLedger = recalculateLedgerTotals(fSess.paymentLedger || buildEmptyLedger(fSess), fSess);
      const dupInLedger = (fLedger.tenders || []).find(t => t.squarePaymentId === sqPay.id && ['AUTHORIZED', 'CAPTURED'].includes(t.status));
      if (dupInLedger) {
        return { duplicate: true, tender: dupInLedger, ledger: fLedger };
      }

      const cardBrand = sqPay.card_details?.card?.card_brand || sqPay.source_type || 'CARD';
      const last4 = sqPay.card_details?.card?.last_4 || 'XXXX';
      const entryMethod = sqPay.card_details?.entry_method || 'CONTACTLESS';
      const authorizationCode = sqPay.card_details?.auth_result_code || sqPay.id.slice(-6);

      const newTender = {
        tenderId: active.tenderId,
        sequence: active.sequence,
        method: 'CARD_PIXEL',
        paymentAttemptId: active.paymentAttemptId,
        idempotencyKey: active.paymentAttemptId,
        principalAmountCents: active.principalAmountCents,
        frozenTipShareCents: active.frozenTipShareCents || 0,
        appliedAmountCents: active.amountCents,
        tipAmountCents: active.tipCents || sqTipCents,
        totalChargedCents: sqPay.total_money?.amount || (active.principalAmountCents + sqTipCents),
        status: sqPay.status === 'COMPLETED' ? 'CAPTURED' : 'AUTHORIZED',
        squarePaymentId: sqPay.id,
        squareOrderId: sqPay.order_id || active.squareOrderId || null,
        cardBrand,
        last4,
        entryMethod,
        authorizationCode,
        authorizedAt: Date.now(),
        createdAt: active.startedAt || Date.now()
      };

      const updatedTenders = [...(fLedger.tenders || []).filter(t => t.tenderId !== active.tenderId), newTender];
      let nextPlan = fLedger.equalSplitPlan;
      if (nextPlan && Array.isArray(nextPlan.shares) && Number.isInteger(active.shareIndex)) {
        nextPlan = {
          ...nextPlan,
          shares: nextPlan.shares.map(sh => sh.shareIndex === active.shareIndex ? { ...sh, status: 'PAID', tenderId: newTender.tenderId } : sh)
        };
      }

      const nextLedger = recalculateLedgerTotals({
        ...fLedger,
        tenders: updatedTenders,
        equalSplitPlan: nextPlan,
        activeSplitTender: null,
        orderSnapshotLocked: true
      }, fSess);

      tx.update(sessRef, {
        status: nextLedger.remainingBalanceCents > 0 ? 'PARTIALLY_PAID' : 'READY_TO_SETTLE',
        paymentStatus: 'PARTIALLY_PAID',
        paymentLedger: nextLedger,
        paymentAttemptId: null,
        lastError: null,
        updatedAt: Date.now()
      });

      return { tender: newTender, ledger: nextLedger };
    });

    if (committedTender.ledger.remainingBalanceCents === 0) {
      const settled = await settleCompleteSplitOrder({
        db,
        admin,
        sessRef,
        targetDevice: deviceId,
        sqToken,
        deductInventoryForPaidOrder
      });
      return res.status(200).json({
        success: true,
        settled: true,
        status: 'PAYMENT_SUCCESS',
        orderId: settled.orderId,
        paymentId: sqPay.id,
        tender: committedTender.tender,
        paymentLedger: settled.ledger
      });
    }

    return res.status(200).json({
      success: true,
      settled: false,
      status: 'PARTIALLY_PAID',
      paymentId: sqPay.id,
      tender: committedTender.tender,
      paymentLedger: committedTender.ledger
    });
  }

  // ─── 9. SQUARE TERMINAL SPLIT TENDER FALLBACK (/split/terminal/start & status) ─
  if (req.method === 'POST' && urlPath.includes('/split/terminal/start')) {
    const body = req.body || {};
    const deviceId = String(body.deviceId || 'pixel8a_terminal_01').trim() || 'pixel8a_terminal_01';
    const terminalDeviceId = String(body.terminalDeviceId || '').trim();
    const amountCents = Number.isInteger(body.amountCents)
      ? body.amountCents
      : Math.round((Number(body.amount || 0) || 0) * 100);

    if (!terminalDeviceId) {
      return res.status(400).json({
        error: 'TERMINAL_NOT_PAIRED',
        code: 'TERMINAL_NOT_PAIRED',
        message: 'No paired Square Terminal selected. Use Pixel 8a or pair a Square Terminal first.'
      });
    }
    if (amountCents <= 0) {
      return res.status(400).json({ error: 'INVALID_SPLIT_AMOUNT', message: 'Amount must be greater than $0.00.' });
    }

    const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
    const snap = await sessRef.get();
    if (!snap.exists) return res.status(404).json({ error: 'Session not found.' });
    const s = snap.data();
    const ledger = recalculateLedgerTotals(s.paymentLedger || buildEmptyLedger(s), s);
    if (amountCents > ledger.remainingBalanceCents) {
      return res.status(400).json({ error: 'EXCEEDS_REMAINING_BALANCE', message: 'Amount exceeds remaining balance.' });
    }

    const sqToken = getSquareSandboxAccessToken();
    const locationId = getSquareExpectedLocationId();
    const sqOrderId = await ensureSquareOrderForSession(sessRef, { ...s, paymentLedger: ledger }, sqToken, locationId);
    const { principalAmountCents, frozenTipShareCents } = allocateSplitAmountParts(ledger, amountCents);
    const tenderId = `tnd_term_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    const attemptId = `term_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    const termPayload = {
      idempotency_key: attemptId,
      checkout: {
        amount_money: { amount: principalAmountCents, currency: 'USD' },
        order_id: sqOrderId,
        payment_options: { autocomplete: false },
        ...(frozenTipShareCents > 0 ? { tip_money: { amount: frozenTipShareCents, currency: 'USD' } } : {}),
        device_options: {
          device_id: terminalDeviceId,
          show_itemized_cart: true,
          tip_settings: {
            allow_tipping: ledger.tipMode !== 'ORDER_FROZEN'
          }
        },
        reference_id: tenderId.slice(0, 40)
      }
    };

    const sqTermRes = await squareApiRequest(sqToken, 'POST', '/v2/terminals/checkouts', termPayload);
    if (!sqTermRes.ok || !sqTermRes.data.checkout?.id) {
      return res.status(502).json({
        error: 'SQUARE_TERMINAL_UNSUPPORTED_OR_OFFLINE',
        code: 'SQUARE_TERMINAL_UNSUPPORTED_OR_OFFLINE',
        message: sqTermRes.data?.errors?.[0]?.detail || 'Square Terminal declined split checkout creation.'
      });
    }

    const activeSplitTender = {
      tenderId,
      sequence: (ledger.tenders || []).length + 1,
      method: 'CARD_TERMINAL',
      squareOrderId: sqOrderId,
      squareTerminalCheckoutId: sqTermRes.data.checkout.id,
      amountCents,
      principalAmountCents,
      frozenTipShareCents,
      tipCents: frozenTipShareCents,
      paymentAttemptId: attemptId,
      status: 'PAYMENT_PROCESSING',
      startedAt: Date.now()
    };

    const nextLedger = recalculateLedgerTotals({ ...ledger, activeSplitTender }, s);
    await sessRef.update({
      status: 'PAYMENT_PROCESSING',
      paymentLedger: nextLedger,
      paymentAttemptId: attemptId,
      updatedAt: Date.now()
    });

    return res.status(200).json({
      success: true,
      checkoutId: sqTermRes.data.checkout.id,
      status: sqTermRes.data.checkout.status,
      activeSplitTender,
      paymentLedger: nextLedger
    });
  }

  // ─── 10. AUTHORIZED CANCEL / VOID / REFUND SPLIT PAYMENT & REVERSE CASH ─────
  if (req.method === 'POST' && urlPath.includes('/split/cancelAndReverse')) {
    const body = req.body || {};
    const deviceId = String(body.deviceId || 'pixel8a_terminal_01').trim() || 'pixel8a_terminal_01';
    const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
    const snap = await sessRef.get();
    if (!snap.exists) return res.status(404).json({ error: 'Session not found.' });
    const s = snap.data();

    const ledger = recalculateLedgerTotals(s.paymentLedger || buildEmptyLedger(s), s);
    const activeTenders = (ledger.tenders || []).filter(t => ['AUTHORIZED', 'CAPTURED'].includes(t.status));
    if (activeTenders.length > 0 || ledger.settled) {
      const pinCheck = await verifyManagerPinServer({ db, candidatePin: body.managerPin });
      if (!pinCheck.valid) {
        const errCode = pinCheck.reason === 'MANAGER_PIN_NOT_CONFIGURED'
          ? 'MANAGER_PIN_NOT_CONFIGURED'
          : (pinCheck.reason === 'MISSING_PIN' ? 'MANAGER_PIN_REQUIRED' : 'INVALID_MANAGER_PIN');
        return res.status(403).json({
          error: errCode,
          code: errCode,
          message: pinCheck.reason === 'MANAGER_PIN_NOT_CONFIGURED'
            ? 'Manager PIN is not configured in POS settings or employee records.'
            : 'Manager PIN is required to void or reverse collected payments.'
        });
      }
    }

    const sqToken = getSquareSandboxAccessToken();
    const reversedResults = [];
    const updatedTenders = [...(ledger.tenders || [])];

    for (let i = 0; i < updatedTenders.length; i++) {
      const t = updatedTenders[i];
      if (!['AUTHORIZED', 'CAPTURED'].includes(t.status)) continue;

      if (t.method !== 'CASH' && t.squarePaymentId) {
        // Inspect live payment status on Square first
        const checkSq = await squareApiRequest(sqToken, 'GET', `/v2/payments/${encodeURIComponent(t.squarePaymentId)}`);
        const sqState = checkSq.data?.payment?.status || (t.status === 'AUTHORIZED' ? 'APPROVED' : 'COMPLETED');

        if (sqState === 'APPROVED') {
          const cancelRes = await squareApiRequest(sqToken, 'POST', `/v2/payments/${encodeURIComponent(t.squarePaymentId)}/cancel`, {});
          if (!cancelRes.ok) {
            return res.status(502).json({
              error: 'SQUARE_VOID_FAILED',
              code: 'SQUARE_VOID_FAILED',
              message: cancelRes.data?.errors?.[0]?.detail || `Could not void card payment ${t.squarePaymentId}.`
            });
          }
          updatedTenders[i] = { ...t, status: 'CANCELED', canceledAt: Date.now(), reversalType: 'VOID_UNCAPTURED_AUTH' };
          reversedResults.push({ tenderId: t.tenderId, action: 'VOIDED', squarePaymentId: t.squarePaymentId, amountCents: t.totalChargedCents });
        } else if (sqState === 'COMPLETED') {
          const refIdemp = crypto.createHash('md5').update(`rev_${t.tenderId}_${Date.now()}`).digest('hex');
          const refRes = await squareApiRequest(sqToken, 'POST', '/v2/refunds', {
            idempotency_key: refIdemp,
            payment_id: t.squarePaymentId,
            amount_money: { amount: Number(t.totalChargedCents || t.principalAmountCents || 0), currency: 'USD' },
            reason: String(body.reason || 'Cashier split payment reversal').slice(0, 180)
          });
          if (!refRes.ok) {
            return res.status(502).json({
              error: 'SQUARE_REFUND_FAILED',
              code: 'SQUARE_REFUND_FAILED',
              message: refRes.data?.errors?.[0]?.detail || `Refund failed for ${t.squarePaymentId}.`
            });
          }
          updatedTenders[i] = {
            ...t,
            status: 'REFUNDED',
            refundId: refRes.data?.refund?.id || null,
            refundedAt: Date.now(),
            reversalType: 'SQUARE_REFUND'
          };
          reversedResults.push({ tenderId: t.tenderId, action: 'REFUNDED', refundId: refRes.data?.refund?.id, amountCents: t.totalChargedCents });
        }
      } else if (t.method === 'CASH') {
        if (t.squarePaymentId) {
          await squareApiRequest(sqToken, 'POST', `/v2/payments/${encodeURIComponent(t.squarePaymentId)}/cancel`, {}).catch(() => null);
        }
        updatedTenders[i] = {
          ...t,
          status: 'REVERSED',
          reversedAt: Date.now(),
          cashReturnedCents: t.appliedAmountCents || t.principalAmountCents || 0,
          reversalType: 'CASH_RETURNED_TO_CUSTOMER'
        };
        reversedResults.push({ tenderId: t.tenderId, action: 'CASH_RETURNED', amountCents: t.appliedAmountCents || t.principalAmountCents });
      }
    }

    const nextLedger = recalculateLedgerTotals({
      ...ledger,
      tenders: updatedTenders,
      activeSplitTender: null,
      ledgerStatus: 'CANCELED',
      reversals: [...(ledger.reversals || []), { timestamp: Date.now(), reason: body.reason || 'Canceled', actions: reversedResults }]
    }, s);

    // If an order was already committed (post-settlement refund), preserve order & mark refunded
    if (s.completedOrderId) {
      const totalReversedCents = reversedResults.reduce((acc, r) => acc + Number(r.amountCents || 0), 0);
      await db.collection('orders').doc(s.completedOrderId).set({
        status: 'cancelled',
        paymentStatus: 'REFUNDED',
        refundedAmountCents: totalReversedCents,
        refundedAmount: totalReversedCents / 100,
        refundReason: body.reason || 'Authorized split refund',
        tenders: updatedTenders,
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      }, { merge: true });
    }

    await db.collection('pos_split_reversals').add({
      sessionId: s.sessionId,
      deviceId,
      registerId: s.registerId || 'reg_chromebook_01',
      orderId: s.completedOrderId || null,
      actions: reversedResults,
      tendersSnapshot: updatedTenders,
      reason: body.reason || 'Split checkout canceled',
      timestamp: admin.firestore.FieldValue.serverTimestamp()
    }).catch(() => {});

    // Archive reversed split session in pos_closed_sessions before resetting display to CANCELLED
    await db.collection('pos_closed_sessions').doc(`${s.sessionId}_rev_${Date.now()}`).set({
      ...s,
      paymentLedger: nextLedger,
      status: 'CLOSED_REVERSED',
      closedAt: Date.now()
    }).catch(() => {});

    await sessRef.update({
      status: 'CANCELLED',
      paymentStatus: reversedResults.some(r => r.action === 'REFUNDED') ? 'REFUNDED' : 'CANCELED',
      paymentLedger: nextLedger,
      lastError: null,
      paymentAttemptId: null,
      editRequested: false,
      updatedAt: Date.now()
    });

    return res.status(200).json({
      success: true,
      reversedCount: reversedResults.length,
      reversals: reversedResults,
      paymentLedger: nextLedger
    });
  }

  return null;
}

async function reconcileSplitSessionTender({
  db,
  admin,
  sessRef,
  s,
  targetDevice,
  paymentId,
  paymentAttemptId,
  unlockIfUnpaid,
  forceUnlock,
  sqToken,
  deductInventoryForPaidOrder
}) {
  const ledger = recalculateLedgerTotals(s.paymentLedger || buildEmptyLedger(s), s);
  const active = ledger.activeSplitTender;
  if (!active) return null;

  let matchedSuccessPayment = null;
  let matchedPendingPayment = null;
  let matchedFailedPayment = null;
  let squareReachable = false;

  const knownId = paymentId || active.squarePaymentId || null;
  if (knownId) {
    const singleRes = await squareApiRequest(sqToken, 'GET', `/v2/payments/${encodeURIComponent(knownId)}`).catch(() => null);
    if (singleRes) {
      if (singleRes.ok && singleRes.data.payment) {
        squareReachable = true;
        const p = singleRes.data.payment;
        if (p.status === 'APPROVED' || p.status === 'COMPLETED') matchedSuccessPayment = p;
        else if (p.status === 'PENDING') matchedPendingPayment = p;
        else matchedFailedPayment = p;
      } else if (singleRes.status === 404) {
        squareReachable = true;
      }
    }
  }

  if (!matchedSuccessPayment) {
    const earliestMs = Math.min(Number(active.paymentStartedAt || active.startedAt || Date.now()), Date.now());
    const lookbackMs = Math.min(24 * 60 * 60 * 1000, Math.max(30 * 60 * 1000, (Date.now() - earliestMs) + 15 * 60 * 1000));
    const beginIso = new Date(Date.now() - lookbackMs).toISOString();
    const listRes = await squareApiRequest(
      sqToken,
      'GET',
      `/v2/payments?begin_time=${encodeURIComponent(beginIso)}&sort_order=DESC&limit=100`
    ).catch(() => null);

    if (listRes && listRes.ok) {
      squareReachable = true;
      const list = Array.isArray(listRes.data.payments) ? listRes.data.payments : [];
      const targetAttempt = paymentAttemptId || active.paymentAttemptId || null;
      const matches = list.filter(p =>
        (active.squareOrderId && p.order_id === active.squareOrderId && (!targetAttempt || p.idempotency_key === targetAttempt || p.reference_id === active.tenderId)) ||
        (targetAttempt && p.idempotency_key === targetAttempt) ||
        p.reference_id === active.tenderId
      );
      matchedSuccessPayment = matches.find(p => p.status === 'APPROVED' || p.status === 'COMPLETED') || null;
      if (!matchedSuccessPayment) {
        matchedPendingPayment = matchedPendingPayment || matches.find(p => p.status === 'PENDING') || null;
        matchedFailedPayment = matchedFailedPayment || matches.find(p => p.status === 'FAILED' || p.status === 'CANCELED') || null;
      }
    }
  }

  if (matchedSuccessPayment) {
    const committedTender = {
      tenderId: active.tenderId,
      sequence: active.sequence,
      method: active.method || 'CARD_PIXEL',
      paymentAttemptId: active.paymentAttemptId,
      idempotencyKey: active.paymentAttemptId,
      principalAmountCents: active.principalAmountCents,
      frozenTipShareCents: active.frozenTipShareCents || 0,
      appliedAmountCents: active.amountCents,
      tipAmountCents: Number(matchedSuccessPayment.tip_money?.amount || active.tipCents || 0),
      totalChargedCents: Number(matchedSuccessPayment.total_money?.amount || active.totalToTapCents || 0),
      status: matchedSuccessPayment.status === 'COMPLETED' ? 'CAPTURED' : 'AUTHORIZED',
      squarePaymentId: matchedSuccessPayment.id,
      squareOrderId: matchedSuccessPayment.order_id || active.squareOrderId || null,
      cardBrand: matchedSuccessPayment.card_details?.card?.card_brand || 'CARD',
      last4: matchedSuccessPayment.card_details?.card?.last_4 || 'XXXX',
      entryMethod: matchedSuccessPayment.card_details?.entry_method || 'CONTACTLESS',
      authorizationCode: matchedSuccessPayment.card_details?.auth_result_code || matchedSuccessPayment.id.slice(-6),
      authorizedAt: Date.now(),
      reconciled: true
    };
    const nextTenders = [...(ledger.tenders || []).filter(t => t.tenderId !== active.tenderId), committedTender];
    const nextLedger = recalculateLedgerTotals({ ...ledger, tenders: nextTenders, activeSplitTender: null, orderSnapshotLocked: true }, s);

    await sessRef.update({
      status: nextLedger.remainingBalanceCents > 0 ? 'PARTIALLY_PAID' : 'READY_TO_SETTLE',
      paymentLedger: nextLedger,
      paymentAttemptId: null,
      lastError: null,
      updatedAt: Date.now()
    });

    if (nextLedger.remainingBalanceCents === 0) {
      const settled = await settleCompleteSplitOrder({
        db, admin, sessRef, targetDevice, sqToken, deductInventoryForPaidOrder
      });
      return {
        success: true,
        status: 'PAID',
        completedOrderId: settled.orderId,
        reconciledWithSquare: true,
        unlocked: false,
        paymentLedger: settled.ledger
      };
    }

    return {
      success: true,
      status: 'PARTIALLY_PAID',
      reconciledWithSquare: true,
      unlocked: true,
      tender: committedTender,
      paymentLedger: nextLedger,
      message: `Verified partial card payment ($${(committedTender.totalChargedCents / 100).toFixed(2)}). Remaining balance $${(nextLedger.remainingBalanceCents / 100).toFixed(2)}.`
    };
  }

  if (matchedPendingPayment) {
    return {
      success: true,
      verified: true,
      unlocked: false,
      status: 'PAYMENT_PROCESSING',
      paymentStatus: 'PENDING',
      reconciliationState: 'IN_FLIGHT_ON_SQUARE',
      message: 'Square card payment is still processing. Keep screen open and verify again.'
    };
  }

  if (!squareReachable) {
    return {
      httpStatus: 503,
      success: false,
      verified: false,
      unlocked: false,
      code: 'SQUARE_VERIFICATION_UNAVAILABLE',
      error: 'SQUARE_VERIFICATION_UNAVAILABLE',
      message: 'Unable to reach Square right now. Active tender stays protected.'
    };
  }

  if (unlockIfUnpaid !== false) {
    const GRACE_MS = 15000;
    const startedMs = Number(active.paymentStartedAt || active.startedAt || s.updatedAt || 0);
    const ageMs = startedMs > 0 ? Math.max(0, Date.now() - startedMs) : GRACE_MS;
    if (!matchedFailedPayment && ageMs < GRACE_MS && !forceUnlock) {
      return {
        success: true,
        verified: true,
        unlocked: false,
        status: 'PAYMENT_PROCESSING',
        reconciliationState: 'RECENT_ATTEMPT_GRACE_WAIT',
        retryAfterMs: Math.min(16000, Math.max(2500, (GRACE_MS - ageMs) + 500)),
        message: 'Checking partial card payment with Square. Please wait a few seconds.'
      };
    }

    const failedRecord = {
      ...active,
      status: matchedFailedPayment?.status === 'FAILED' ? 'FAILED' : 'CANCELED',
      errorMessage: matchedFailedPayment?.status === 'FAILED'
        ? 'Card was declined ($0 charged for this tender). Earlier payments preserved.'
        : 'No card charge completed for this tender. Remaining balance preserved.',
      completedAt: Date.now()
    };
    const nextTenders = [...(ledger.tenders || []).filter(t => t.tenderId !== active.tenderId), failedRecord];
    const nextLedger = recalculateLedgerTotals({ ...ledger, tenders: nextTenders, activeSplitTender: null }, s);
    const restoredStatus = nextLedger.hasCompletedOrAuthorizedTenders
      ? 'PARTIALLY_PAID'
      : (failedRecord.status === 'FAILED' ? 'PAYMENT_DECLINED' : 'CANCELLED');

    await sessRef.update({
      status: restoredStatus,
      paymentLedger: nextLedger,
      paymentAttemptId: null,
      lastError: failedRecord.errorMessage,
      updatedAt: Date.now()
    });

    return {
      success: true,
      verified: true,
      unlocked: true,
      status: restoredStatus,
      paymentLedger: nextLedger,
      reconciliationState: failedRecord.status === 'FAILED' ? 'SPLIT_TENDER_FAILED_UNLOCKED' : 'SPLIT_TENDER_NO_PAYMENT_UNLOCKED',
      message: failedRecord.errorMessage
    };
  }

  return null;
}

module.exports = {
  TAX_CLASSES,
  DEFAULT_CUSTOM_ITEM_CONFIG,
  normalizeTaxClass,
  isLineTaxable,
  getCustomItemConfig,
  verifyManagerPinServer,
  parseCustomSaleLine,
  validateCustomLinesAuthorization,
  computeOrderFinancialTotals,
  getSessionBaseTotalCents,
  recalculateLedgerTotals,
  buildEmptyLedger,
  computeEqualSplitShares,
  handleSplitAndCustomRoutes,
  reconcileSplitSessionTender,
  summarizeMixedTenderType,
  buildTenderReceiptLabel
};
