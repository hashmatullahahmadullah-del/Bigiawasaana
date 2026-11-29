/**
 * BIGI AWASAANA — POINT OF SALE (POS) ENGINE
 * Phase 2: Menu, Modifiers, Multi-Register Persistent Drafts & Concurrency Locking
 * 
 * Strict Server Authority • 100% Zabiha Halal • Zero Client Price Trust
 */

const { functions, admin, db, TAX_RATE, isAdminContext } = require('./shared');
const crypto = require('crypto');
const splitEngine = require('./pos-split-ledger');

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

function getSquareSandboxAccessToken() {
  return process.env.SQUARE_SANDBOX_ACCESS_TOKEN ||
    process.env.SQUARE_ACCESS_TOKEN ||
    'EAAAl-VKojPGWEdgJ3jHChaFDJ7gSZGQtsJ6KFlb2OudCHNRprEmI7vwpmsbxZXN';
}

function getSquareExpectedLocationId() {
  return process.env.VITE_SQUARE_LOCATION_ID || 'LJ4AWXEJR57YW';
}

const HEARTBEAT_ONLINE_THRESHOLD_MS = 45000;

function isPosAuthorized(context) {
  if (!context?.auth) return false;
  if (isAdminContext(context)) return true;
  if (context.auth.token?.employee === true || context.auth.token?.cashier === true) return true;
  return false;
}

// ─── FINANCIAL & MODIFIER VALIDATION (Pure Server Authority) ────────────────
function resolveMenuImgUrl(rawImg) {
  let imgUrl = typeof rawImg === 'string' ? rawImg.trim() : '';
  if (!imgUrl) return '';
  if (imgUrl.includes('firebasestorage.googleapis.com') && imgUrl.includes('menu-images')) {
    const match = imgUrl.match(/menu-images%2F([^?&]+)/);
    if (match && match[1]) {
      return `https://www.bigiawasaana.com/m-img/${match[1]}?cb=2`;
    }
  }
  if (imgUrl.startsWith('/')) {
    return `https://www.bigiawasaana.com${imgUrl}`;
  }
  if (!imgUrl.startsWith('http://') && !imgUrl.startsWith('https://')) {
    return `https://www.bigiawasaana.com/${imgUrl}`;
  }
  return imgUrl;
}

function isGroupVariantType(group) {
  if (!group) return false;
  if (group.isVariant === true) return true;
  const gnLower = String(group.name || '').toLowerCase();
  return gnLower.includes('variant') ||
    gnLower.includes('size') ||
    (gnLower.includes('option') && Boolean(group.required));
}

function isGroupSurchargeMode(group) {
  if (!group) return true;
  if (group.priceMode === 'surcharge') return true;
  if (group.priceMode === 'replacement') return false;
  if (!isGroupVariantType(group)) return true;
  const opts = Array.isArray(group.options) ? group.options : [];
  if (opts.length === 0) return true;
  // Baseline $0.00 option means positive variant prices act as surcharges;
  // all options > $0 means each variant carries the full unit price and replaces basePrice.
  return opts.some(o => Math.round((Number(o.price) || 0) * 100) === 0);
}

function synthesizeMenuModifierGroups(menuData) {
  if (!menuData) return [];
  if (Array.isArray(menuData.modifierGroups) && menuData.modifierGroups.length > 0) {
    return menuData.modifierGroups.map(g => ({
      ...g,
      isVariant: isGroupVariantType(g),
      priceMode: isGroupSurchargeMode(g) ? 'surcharge' : 'replacement'
    }));
  }
  if (Array.isArray(menuData.modifiers) && menuData.modifiers.length > 0) {
    return menuData.modifiers.map(g => ({
      ...g,
      isVariant: isGroupVariantType(g),
      priceMode: isGroupSurchargeMode(g) ? 'surcharge' : 'replacement'
    }));
  }
  const synth = [];
  if (Array.isArray(menuData.variants) && menuData.variants.length > 0) {
    const variantGroup = {
      name: 'Size / Variant',
      required: true,
      minSelections: 1,
      maxSelections: 1,
      multi: false,
      isVariant: true,
      options: menuData.variants.map(v => ({
        name: v.name,
        price: Number(v.price) || 0
      }))
    };
    variantGroup.priceMode = isGroupSurchargeMode(variantGroup) ? 'surcharge' : 'replacement';
    synth.push(variantGroup);
  }
  if (Array.isArray(menuData.addOns) && menuData.addOns.length > 0) {
    synth.push({
      name: 'Add-Ons',
      required: false,
      minSelections: 0,
      maxSelections: 10,
      multi: true,
      isVariant: false,
      priceMode: 'surcharge',
      options: menuData.addOns.map(a => ({
        name: a.name,
        price: Number(a.price) || 0
      }))
    });
  }
  return synth;
}

function findMatchingOptionInList(options, mod) {
  if (!Array.isArray(options) || options.length === 0 || !mod) return null;
  if (Number.isInteger(mod.optionIndex) && mod.optionIndex >= 0 && mod.optionIndex < options.length) {
    const byIdx = options[mod.optionIndex];
    if (!mod.name || byIdx.name === mod.name) {
      return { opt: byIdx, index: mod.optionIndex };
    }
  }
  const modName = String(mod.name || '');
  const candidates = [];
  options.forEach((opt, idx) => {
    if (String(opt.name || '') === modName) {
      candidates.push({ opt, index: idx });
    }
  });
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];
  if (mod.price !== undefined && mod.price !== null && mod.price !== '') {
    const targetCents = Math.round((Number(mod.price) || 0) * 100);
    const exactPrice = candidates.find(c => Math.round((Number(c.opt.price) || 0) * 100) === targetCents);
    if (exactPrice) return exactPrice;
  }
  return candidates[0];
}

function resolveLinePricingFromMenu(line, menuData, options = {}) {
  const { enforceExplicitRequired = true, checkSoldOut = true } = options;
  const itemId = line.itemId || line.id || '';
  const qty = Math.max(1, Math.min(100, parseInt(line.quantity || line.qty || 1, 10) || 1));

  if (line.isCustomItem === true || String(line.itemId || line.id || '').startsWith('custom_')) {
    return splitEngine.parseCustomSaleLine(line);
  }

  if (line.isPromotionalReward === true) {
    const promoBasePrice = Math.max(0, Number(line.basePrice || (menuData && menuData.price) || 0));
    return {
      lineId: line.lineId || `line_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      itemId,
      name: line.name || (menuData && menuData.name) || 'Promotional Reward',
      img: resolveMenuImgUrl(line.img || line.imageUrl || (menuData ? (menuData.img || menuData.image || menuData.imageUrl) : '')),
      basePrice: promoBasePrice,
      price: 0.0,
      unitPrice: 0.0,
      unitPriceCents: 0,
      quantity: qty,
      lineTotal: 0.0,
      lineTotalCents: 0,
      modifiers: Array.isArray(line.modifiers) ? line.modifiers : [],
      notes: (line.notes || '').toString().slice(0, 150),
      isPromotionalReward: true
    };
  }

  if (menuData) {
    if (checkSoldOut && (menuData.isSoldOut || menuData.soldOut)) {
      throw new functions.https.HttpsError('failed-precondition', `"${menuData.name || 'Item'}" is currently sold out (86-ed).`);
    }

    const basePrice = Number(menuData.price) || 0;
    if (basePrice <= 0) {
      throw new functions.https.HttpsError('internal', `Invalid price recorded for item "${menuData.name}".`);
    }

    let configuredBaseCents = Math.round(basePrice * 100);
    let modSurchargeCents = 0;
    const verifiedModifiers = [];

    const explicitGroups = (Array.isArray(menuData.modifierGroups) && menuData.modifierGroups.length > 0)
      ? menuData.modifierGroups
      : (Array.isArray(menuData.modifiers) ? menuData.modifiers : []);
    const synthesizedGroups = synthesizeMenuModifierGroups(menuData);
    const availableVariants = Array.isArray(menuData.variants) ? menuData.variants : [];
    const availableAddOns = Array.isArray(menuData.addOns) ? menuData.addOns : [];
    const selectedMods = Array.isArray(line.modifiers) ? line.modifiers : [];

    if (enforceExplicitRequired) {
      for (const group of explicitGroups) {
        if (group.required) {
          const hasSelection = selectedMods.some(m => m.groupName === group.name);
          if (!hasSelection) {
            throw new functions.https.HttpsError('invalid-argument', `Missing required modifier "${group.name}" for "${menuData.name}".`);
          }
        }
      }
    }

    const variantArraySurcharge = availableVariants.some(v => Math.round((Number(v.price) || 0) * 100) === 0);

    for (const mod of selectedMods) {
      let authoritativeModPrice = 0;
      let isVariantOption = false;
      let isSurcharge = true;
      let resolvedGroupName = mod.groupName || '';
      let resolvedOptionIndex = Number.isInteger(mod.optionIndex) ? mod.optionIndex : -1;
      let matched = false;

      for (const group of synthesizedGroups) {
        if (!mod.groupName || group.name === mod.groupName) {
          const hit = findMatchingOptionInList(group.options || [], mod);
          if (hit) {
            authoritativeModPrice = Number(hit.opt.price) || 0;
            resolvedGroupName = group.name;
            resolvedOptionIndex = hit.index;
            isVariantOption = isGroupVariantType(group);
            isSurcharge = isGroupSurchargeMode(group);
            matched = true;
            break;
          }
        }
      }

      if (!matched && availableVariants.length > 0) {
        const hit = findMatchingOptionInList(availableVariants, mod);
        if (hit) {
          authoritativeModPrice = Number(hit.opt.price) || 0;
          resolvedGroupName = mod.groupName || 'Size / Variant';
          resolvedOptionIndex = hit.index;
          isVariantOption = true;
          isSurcharge = variantArraySurcharge || mod.priceMode === 'surcharge';
          matched = true;
        }
      }

      if (!matched && availableAddOns.length > 0) {
        const hit = findMatchingOptionInList(availableAddOns, mod);
        if (hit) {
          authoritativeModPrice = Number(hit.opt.price) || 0;
          resolvedGroupName = mod.groupName || 'Add-Ons';
          resolvedOptionIndex = hit.index;
          isVariantOption = false;
          isSurcharge = true;
          matched = true;
        }
      }

      if (!matched) {
        for (const group of synthesizedGroups) {
          const hit = findMatchingOptionInList(group.options || [], mod);
          if (hit) {
            authoritativeModPrice = Number(hit.opt.price) || 0;
            resolvedGroupName = group.name;
            resolvedOptionIndex = hit.index;
            isVariantOption = isGroupVariantType(group);
            isSurcharge = isGroupSurchargeMode(group);
            matched = true;
            break;
          }
        }
      }

      const optCents = Math.round(authoritativeModPrice * 100);
      if (isVariantOption && !isSurcharge && optCents > 0) {
        configuredBaseCents = optCents;
      } else {
        modSurchargeCents += optCents;
      }

      verifiedModifiers.push({
        groupName: resolvedGroupName || (isVariantOption ? 'Size / Variant' : 'Customization'),
        name: mod.name,
        price: authoritativeModPrice,
        isVariant: isVariantOption,
        priceMode: isVariantOption && !isSurcharge ? 'replacement' : 'surcharge',
        ...(resolvedOptionIndex >= 0 ? { optionIndex: resolvedOptionIndex } : {})
      });
    }

    const unitPriceCents = configuredBaseCents + modSurchargeCents;
    const unitPrice = unitPriceCents / 100;
    const lineTotalCents = unitPriceCents * qty;
    const lineTotal = lineTotalCents / 100;

    return {
      lineId: line.lineId || `line_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      itemId,
      name: menuData.name,
      img: resolveMenuImgUrl(line.img || line.imageUrl || menuData.img || menuData.image || menuData.imageUrl || ''),
      basePrice: configuredBaseCents / 100,
      price: unitPrice,
      unitPrice,
      unitPriceCents,
      quantity: qty,
      lineTotal,
      lineTotalCents,
      modifiers: verifiedModifiers,
      notes: (line.notes || '').toString().slice(0, 150),
      taxClass: splitEngine.normalizeTaxClass(menuData.taxClass, menuData.taxExempt ? false : (menuData.taxable !== false)),
      taxable: !(menuData.taxExempt === true || menuData.taxable === false)
    };
  }

  // Fallback for offline/synthetic items without a Firestore catalog record
  const rawBaseCents = Math.round((Number(line.basePrice ?? line.unitPrice ?? line.price ?? 0) || 0) * 100);
  const selectedMods = Array.isArray(line.modifiers) ? line.modifiers : [];
  let configuredBaseCents = rawBaseCents;
  let modSurchargeCents = 0;
  const cleanedMods = [];

  for (const mod of selectedMods) {
    const optCents = Math.round((Number(mod.price) || 0) * 100);
    const gnLower = String(mod.groupName || '').toLowerCase();
    const looksVariant = mod.isVariant === true || gnLower.includes('variant') || gnLower.includes('size');
    const isReplacement = mod.priceMode === 'replacement' || (looksVariant && mod.priceMode !== 'surcharge' && optCents > 0);
    if (isReplacement) {
      configuredBaseCents = optCents;
    } else {
      modSurchargeCents += optCents;
    }
    cleanedMods.push({
      groupName: mod.groupName || (looksVariant ? 'Size / Variant' : 'Customization'),
      name: mod.name || '',
      price: optCents / 100,
      isVariant: looksVariant,
      priceMode: isReplacement ? 'replacement' : 'surcharge'
    });
  }

  const unitPriceCents = configuredBaseCents + modSurchargeCents;
  const lineTotalCents = unitPriceCents * qty;
  const resolvedTaxClass = splitEngine.normalizeTaxClass(line.taxClass, line.taxable);
  return {
    lineId: line.lineId || `line_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
    itemId,
    name: line.name || 'Item',
    img: resolveMenuImgUrl(line.img || line.imageUrl || ''),
    basePrice: configuredBaseCents / 100,
    price: unitPriceCents / 100,
    unitPrice: unitPriceCents / 100,
    unitPriceCents,
    quantity: qty,
    lineTotal: lineTotalCents / 100,
    lineTotalCents,
    modifiers: cleanedMods,
    notes: (line.notes || '').toString().slice(0, 150),
    taxClass: resolvedTaxClass,
    taxable: resolvedTaxClass === splitEngine.TAX_CLASSES.PREPARED_FOOD_TAXABLE
  };
}

async function deductInventoryForPaidOrder(orderId, orderDoc, customDb = db) {
  if (!orderId || !orderDoc || !Array.isArray(orderDoc.lines || orderDoc.items)) {
    return { deducted: false, reason: 'NO_LINES' };
  }
  const orderRef = customDb.collection('orders').doc(orderId);
  const lines = (orderDoc.lines || orderDoc.items).filter(l =>
    l &&
    !l.isPromotionalReward &&
    !l.isCustomItem &&
    !String(l.itemId || l.id || '').startsWith('custom_')
  );
  const itemIds = [...new Set(lines.map(l => l.itemId || l.id).filter(Boolean))];
  if (itemIds.length === 0) {
    return { deducted: false, reason: 'NO_MENU_IDS' };
  }

  try {
    return await customDb.runTransaction(async (tx) => {
      const orderSnap = await tx.get(orderRef);
      if (orderSnap.exists && orderSnap.data().inventoryDeducted === true) {
        return { deducted: false, reason: 'ALREADY_DEDUCTED' };
      }

      const menuSnaps = await Promise.all(itemIds.map(id => tx.get(customDb.collection('menu').doc(id))));
      const menuMap = new Map();
      menuSnaps.forEach(s => {
        if (s.exists) menuMap.set(s.id, s);
      });

      const invSnap = await tx.get(customDb.collection('inventory'));
      const invById = new Map();
      const invByName = new Map();
      invSnap.forEach(d => {
        invById.set(d.id, d);
        const nm = String(d.data().name || '').trim().toLowerCase();
        if (nm) invByName.set(nm, d);
      });

      const ingSnap = await tx.get(customDb.collection('unitEconomics_ingredients'));
      const ingNameById = new Map();
      ingSnap.forEach(d => {
        ingNameById.set(d.id, String(d.data().name || '').trim().toLowerCase());
      });

      const invDeltaByDocId = new Map();
      const menuStockDeltaById = new Map();

      for (const line of lines) {
        const mId = line.itemId || line.id;
        const mSnap = menuMap.get(mId);
        if (!mSnap) continue;
        const mData = mSnap.data();
        const qty = Math.max(1, parseInt(line.quantity || line.qty || 1, 10) || 1);

        if (typeof mData.dailyStock === 'number') {
          menuStockDeltaById.set(mId, (menuStockDeltaById.get(mId) || 0) + qty);
        }

        const ingredients = Array.isArray(mData.economics?.ingredients) ? mData.economics.ingredients : [];
        for (const ing of ingredients) {
          const usage = (Number(ing.quantity) || 0) * qty;
          if (usage <= 0) continue;
          const targetInv = invById.get(ing.inventoryId || ing.ingredientId) ||
            invByName.get(ingNameById.get(ing.ingredientId) || String(ing.name || '').trim().toLowerCase());
          if (targetInv) {
            invDeltaByDocId.set(targetInv.id, (invDeltaByDocId.get(targetInv.id) || 0) + usage);
          }
        }

        if (mData.inventoryItemId && invById.has(mData.inventoryItemId)) {
          invDeltaByDocId.set(mData.inventoryItemId, (invDeltaByDocId.get(mData.inventoryItemId) || 0) + qty);
        }
      }

      const adjustments = [];
      for (const [invId, dec] of invDeltaByDocId.entries()) {
        const docSnap = invById.get(invId);
        const curStock = Number(docSnap.data().stockQuantity || 0);
        const nextStock = Math.max(0, Math.round((curStock - dec) * 1000) / 1000);
        tx.update(docSnap.ref, {
          stockQuantity: nextStock,
          updatedAt: admin.firestore.FieldValue.serverTimestamp()
        });
        adjustments.push({ inventoryId: invId, deducted: dec, previousStock: curStock, newStock: nextStock });
      }

      for (const [mId, dec] of menuStockDeltaById.entries()) {
        const mSnap = menuMap.get(mId);
        const curDaily = Number(mSnap.data().dailyStock || 0);
        const nextDaily = Math.max(0, curDaily - dec);
        const updatePayload = {
          dailyStock: nextDaily,
          updatedAt: admin.firestore.FieldValue.serverTimestamp()
        };
        if (mSnap.data().trackStock === true && nextDaily <= 0) {
          updatePayload.soldOut = true;
          updatePayload.isSoldOut = true;
        }
        tx.update(mSnap.ref, updatePayload);
        adjustments.push({ menuId: mId, deducted: dec, previousDailyStock: curDaily, newDailyStock: nextDaily });
      }

      tx.set(orderRef, {
        inventoryDeducted: true,
        inventoryDeductedAt: admin.firestore.FieldValue.serverTimestamp(),
        inventoryAdjustments: adjustments
      }, { merge: true });

      return { deducted: true, adjustments };
    });
  } catch (err) {
    console.warn(`[Inventory] Non-blocking deduction notice for ${orderId}:`, err.message);
    return { deducted: false, error: err.message };
  }
}

async function validateOrderFinancials(lines, discountPercent = 0, discountAmount = 0, tipPercent = 0, customTip = 0, menuDocsMap = null) {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new functions.https.HttpsError('invalid-argument', 'Order must contain at least one line item.');
  }

  const itemIds = [...new Set(
    lines
      .filter(l => !l.isPromotionalReward && !l.isCustomItem && !String(l.itemId || l.id || '').startsWith('custom_'))
      .map(l => l.itemId || l.id)
      .filter(Boolean)
  )];
  const map = menuDocsMap || new Map();
  if (!menuDocsMap && itemIds.length > 0) {
    const itemSnaps = await Promise.all(itemIds.map(id => db.collection('menu').doc(id).get()));
    itemSnaps.forEach(snap => {
      if (snap.exists) map.set(snap.id, snap.data());
    });
  }

  const verifiedLines = [];

  for (const line of lines) {
    const itemId = line.itemId || line.id;
    const isCustom = line.isCustomItem === true || String(itemId || '').startsWith('custom_');
    const menuData = isCustom ? null : map.get(itemId);

    if (!line.isPromotionalReward && !isCustom && !menuData) {
      throw new functions.https.HttpsError('not-found', `Menu item "${itemId}" not found in catalog.`);
    }

    const resolvedLine = resolveLinePricingFromMenu(line, menuData, { enforceExplicitRequired: !isCustom, checkSoldOut: !isCustom });
    verifiedLines.push(resolvedLine);
  }

  let tipCents = 0;
  const numCustomTip = Number(customTip) || 0;
  const numTipPercent = Number(tipPercent) || 0;
  const prelim = splitEngine.computeOrderFinancialTotals(verifiedLines, { discountPercent, discountAmount, taxRate: TAX_RATE });

  if (numCustomTip > 0) {
    tipCents = Math.round(numCustomTip * 100);
  } else if (numTipPercent > 0) {
    tipCents = Math.round(prelim.discountedSubtotalCents * (numTipPercent / 100));
  }
  tipCents = Math.max(0, Math.min(10000, tipCents));

  const totals = splitEngine.computeOrderFinancialTotals(verifiedLines, {
    discountPercent,
    discountAmount,
    tipCents,
    taxRate: TAX_RATE
  });

  return {
    ...totals,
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
  await deductInventoryForPaidOrder(orderId, orderDoc);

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
    // ─── DELEGATED V2.2 ROUTES: /customItem/* & /split/* ───────────────────────
    if (urlPath.includes('/customItem/') || urlPath.includes('/split/')) {
      const handled = await splitEngine.handleSplitAndCustomRoutes({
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
      });
      if (handled !== null) return handled;
    }

    // ─── ROUTE 0: GET /menu (Authoritative Menu Snapshot for Native Cashier App)
    if (req.method === 'GET' && (urlPath.includes('/menu') || urlPath.includes('/catalog'))) {
      const snap = await db.collection('menu').get();
      const items = [];
      const categoriesSet = new Set();
      snap.forEach(docSnap => {
        const d = docSnap.data();
        const channels = Array.isArray(d.channels) ? d.channels : ['pos', 'web', 'delivery'];
        if (d.channels && !channels.includes('pos')) return;

        let mods = synthesizeMenuModifierGroups(d);
        let imgUrl = resolveMenuImgUrl(d.img || d.image || d.imageUrl || '');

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
      const { deviceId, sessionId, lines, cashReceived, orderType, customerName, notes, discountPercent, discountAmount, idempotencyKey } = body;
      const targetDevice = deviceId || 'pixel8a_terminal_01';

      if (!Array.isArray(lines) || lines.length === 0) {
        return res.status(400).json({ error: 'Cart is empty. Add dishes first.' });
      }

      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${targetDevice}`);
      const curSessSnap = await sessRef.get();
      const curSess = curSessSnap.exists ? curSessSnap.data() : {};

      // Guard against duplicate cash charges on an already-PAID session
      if (sessionId && curSess.sessionId === sessionId && (curSess.paymentStatus === 'PAID' || curSess.status === 'PAYMENT_SUCCESS') && curSess.completedOrderId) {
        return res.status(200).json({
          success: true,
          alreadyPaid: true,
          orderId: curSess.completedOrderId,
          grandTotal: curSess.finalTotal || curSess.financials?.grandTotal || 0,
          cashReceived: curSess.paymentDetails?.cashReceived || curSess.finalTotal || 0,
          changeDue: curSess.paymentDetails?.changeDue || 0,
          status: 'PAID'
        });
      }

      if (curSess.status === 'PAYMENT_PROCESSING') {
        return res.status(409).json({
          error: 'PAYMENT_IN_PROGRESS: Card payment is currently processing on Pixel 8a.'
        });
      }

      if (curSess.paymentLedger?.hasCompletedOrAuthorizedTenders && curSess.paymentStatus !== 'PAID') {
        return res.status(409).json({
          error: 'SPLIT_PAYMENT_ACTIVE: Finish remaining balance or void collected tenders via Split Payment.',
          code: 'SPLIT_PAYMENT_ACTIVE',
          message: 'Partial payments already exist on this order. Use Split Pay to complete or cancel.'
        });
      }

      try {
        await splitEngine.validateCustomLinesAuthorization({
          db,
          lines,
          bodyManagerPin: body.managerPin || '',
          registerId: 'reg_chromebook_01'
        });
      } catch (authErr) {
        return res.status(authErr.httpStatus || 403).json({
          error: `${authErr.code || 'CUSTOM_ITEM_ERROR'}: ${authErr.message}`,
          code: authErr.code || 'CUSTOM_ITEM_ERROR',
          message: authErr.message
        });
      }

      // Optional client idempotency check
      const cleanIdempKey = (typeof idempotencyKey === 'string' && idempotencyKey.trim()) ? idempotencyKey.trim().slice(0, 100) : null;
      if (cleanIdempKey) {
        const existingIdemp = await db.collection('orders').where('cashIdempotencyKey', '==', cleanIdempKey).limit(1).get();
        if (!existingIdemp.empty) {
          const ex = existingIdemp.docs[0].data();
          return res.status(200).json({
            success: true,
            alreadyPaid: true,
            orderId: ex.orderId || existingIdemp.docs[0].id,
            grandTotal: ex.grandTotal || 0,
            cashReceived: ex.paymentDetails?.cashReceived || ex.grandTotal || 0,
            changeDue: ex.paymentDetails?.changeDue || 0,
            status: 'PAID'
          });
        }
      }

      const serverFinancials = await validateOrderFinancials(lines, discountPercent, discountAmount, 0, 0);
      const grandTotalCents = serverFinancials.grandTotalCents;
      const grandTotal = serverFinancials.grandTotal;
      const hasExplicitCash = cashReceived !== undefined && cashReceived !== null && Number(cashReceived) > 0;
      const receivedCents = hasExplicitCash ? Math.round(Number(cashReceived) * 100) : grandTotalCents;
      const received = receivedCents / 100;
      if (receivedCents < grandTotalCents) {
        return res.status(400).json({ error: `Insufficient cash tendered. Total is $${grandTotal.toFixed(2)}, received $${received.toFixed(2)}.` });
      }

      const changeDueCents = Math.max(0, receivedCents - grandTotalCents);
      const changeDue = changeDueCents / 100;
      const orderId = `pos_cash_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
      const resolvedSessionId = sessionId || (curSess.paymentStatus !== 'PAID' ? curSess.sessionId : null) || `sess_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;

      const cashTenderId = `tnd_cash_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`;
      const cashTenderRecord = {
        tenderId: cashTenderId,
        sequence: 1,
        type: 'CASH',
        method: 'CASH',
        label: 'Cash',
        principalCents: grandTotalCents,
        amountCents: grandTotalCents,
        amount: grandTotal,
        tipCents: 0,
        tipAmount: 0.0,
        totalChargedCents: grandTotalCents,
        totalCharged: grandTotal,
        cashReceivedCents: receivedCents,
        changeDueCents,
        status: 'CAPTURED',
        createdAt: Date.now(),
        capturedAt: Date.now()
      };

      const orderDoc = {
        orderId,
        id: orderId,
        source: 'pos',
        registerId: 'reg_chromebook_01',
        deviceId: targetDevice,
        sessionId: resolvedSessionId,
        ...(cleanIdempKey ? { cashIdempotencyKey: cleanIdempKey } : {}),
        orderType: orderType || 'walk_in',
        customerName: (customerName || '').trim().slice(0, 80) || 'Walk-in Guest',
        items: serverFinancials.verifiedLines,
        lines: serverFinancials.verifiedLines,
        financials: serverFinancials,
        baseSubtotal: serverFinancials.baseSubtotal,
        taxableSubtotal: serverFinancials.taxableSubtotal,
        nonTaxableSubtotal: serverFinancials.nonTaxableSubtotal,
        discountTotal: serverFinancials.discountTotal,
        discountedSubtotal: serverFinancials.discountedSubtotal,
        salesTax: serverFinancials.salesTax,
        tax: serverFinancials.salesTax,
        taxCents: serverFinancials.salesTaxCents,
        taxRate: serverFinancials.taxRate,
        tipAmount: 0.0,
        tip: 0.0,
        tipCents: 0,
        grandTotal: serverFinancials.grandTotal,
        total: serverFinancials.grandTotal,
        totalCents: serverFinancials.grandTotalCents,
        grossTotalCents: serverFinancials.grandTotalCents,
        status: 'pending',
        kdsHidden: false,
        tenderType: 'Cash',
        isSplitPayment: false,
        tenders: [cashTenderRecord],
        cashCollectedCents: grandTotalCents,
        cashCollected: grandTotal,
        cardCollectedCents: 0,
        cardCollected: 0,
        balanceDueCents: 0,
        balanceDue: 0,
        paymentStatus: 'PAID',
        paymentDetails: {
          method: 'Cash',
          cashReceived: received,
          changeDue,
          tenders: [cashTenderRecord],
          status: 'COMPLETED'
        },
        notes: (notes || '').trim().slice(0, 200),
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      };

      await db.collection('orders').doc(orderId).set(orderDoc);
      await deductInventoryForPaidOrder(orderId, orderDoc);

      await sessRef.set({
        sessionId: resolvedSessionId,
        registerId: 'reg_chromebook_01',
        deviceId: targetDevice,
        status: 'PAYMENT_SUCCESS',
        paymentStatus: 'PAID',
        completedOrderId: orderId,
        paymentLedger: null,
        editRequested: false,
        finalTotal: grandTotal,
        finalTotalCents: serverFinancials.grandTotalCents,
        lines: serverFinancials.verifiedLines,
        financials: serverFinancials,
        paymentDetails: {
          method: 'Cash',
          cashReceived: received,
          changeDue,
          tenders: [cashTenderRecord]
        },
        updatedAt: Date.now()
      }, { merge: true });

      return res.status(200).json({
        success: true,
        orderId,
        sessionId: resolvedSessionId,
        financials: serverFinancials,
        grandTotal,
        cashReceived: received,
        changeDue,
        status: 'PAID'
      });
    }

    // ─── ROUTE: GET /orders (Unified Omnichannel Orders + Confirmed Catering for Native POS)
    if (req.method === 'GET' && urlPath.includes('/orders')) {
      const toMillis = (val) => {
        if (!val) return 0;
        if (typeof val === 'number') return val;
        if (typeof val.toMillis === 'function') return val.toMillis();
        if (val._seconds) return val._seconds * 1000;
        const parsed = Date.parse(String(val));
        return Number.isNaN(parsed) ? 0 : parsed;
      };

      const normalizeFulfillmentStatus = (raw) => {
        const s = String(raw || 'pending').trim().toLowerCase();
        if (['cancelled', 'canceled', 'refunded', 'void', 'declined'].includes(s)) return 'canceled';
        if (['completed', 'fulfilled', 'delivered', 'picked_up', 'done'].includes(s)) return 'completed';
        if (['ready', 'ready_for_pickup', 'out_for_delivery'].includes(s)) return 'ready';
        if (['preparing', 'in_progress', 'cooking', 'making'].includes(s)) return 'preparing';
        return 'pending';
      };

      const [ordersSnap, agreementsSnap, quotesSnap, menuSnap] = await Promise.all([
        db.collection('orders').orderBy('createdAt', 'desc').limit(100).get(),
        db.collection('catering_agreements').limit(40).get().catch(() => ({ forEach: () => {} })),
        db.collection('catering_quotes').limit(40).get().catch(() => ({ forEach: () => {} })),
        db.collection('menu').get().catch(() => ({ forEach: () => {} }))
      ]);

      const menuImgById = new Map();
      const menuImgByName = new Map();
      menuSnap.forEach(m => {
        const md = m.data();
        const url = resolveMenuImgUrl(md.img || md.image || md.imageUrl || '');
        if (url) {
          menuImgById.set(m.id, url);
          if (md.name) menuImgByName.set(String(md.name).trim().toLowerCase(), url);
        }
      });

      const normalizeOrderLines = (rawLines = []) => {
        if (!Array.isArray(rawLines)) return [];
        return rawLines.map((l, idx) => {
          const itemId = l.itemId || l.id || '';
          const name = l.name || l.dishName || l.title || 'Menu Item';
          const qty = Math.max(1, parseInt(l.quantity || l.qty || 1, 10) || 1);
          const unitPrice = Number(l.price ?? l.unitPrice ?? l.basePrice ?? 0) || 0;
          const basePrice = Number(l.basePrice ?? unitPrice) || unitPrice;
          const lineTotal = Number(l.lineTotal) > 0 ? Number(l.lineTotal) : (Number(l.lineTotalCents) > 0 ? Number(l.lineTotalCents) / 100 : (unitPrice * qty));

          let mods = [];
          if (Array.isArray(l.modifiers) && l.modifiers.length > 0) {
            mods = l.modifiers.map(m => ({
              groupName: m.groupName || (m.isVariant ? 'Size / Variant' : 'Option'),
              name: m.name || String(m),
              price: Number(m.price) || 0,
              isVariant: Boolean(m.isVariant),
              priceMode: m.priceMode || (m.isVariant ? 'replacement' : 'surcharge')
            }));
          } else {
            if (l.selectedVariant) {
              mods.push({ groupName: 'Variant', name: String(l.selectedVariant), price: 0, isVariant: true, priceMode: 'replacement' });
            }
            if (Array.isArray(l.selectedAddOns)) {
              l.selectedAddOns.forEach(a => {
                if (typeof a === 'string' && a.trim()) {
                  mods.push({ groupName: 'Add-On', name: a.trim(), price: 0, isVariant: false, priceMode: 'surcharge' });
                } else if (a && a.name) {
                  mods.push({ groupName: 'Add-On', name: String(a.name), price: Number(a.price) || 0, isVariant: false, priceMode: 'surcharge' });
                }
              });
            }
            if (l.spiceLevel) {
              mods.push({ groupName: 'Spice', name: String(l.spiceLevel), price: 0, isVariant: false, priceMode: 'surcharge' });
            }
            if (l.isMeal) {
              mods.push({ groupName: 'Meal', name: 'Make it a Meal', price: 0, isVariant: false, priceMode: 'surcharge' });
            }
          }

          const rawImg = resolveMenuImgUrl(l.img || l.imageUrl || l.image || '');
          const lookupImg = rawImg ||
            menuImgById.get(itemId) ||
            menuImgByName.get(String(l.baseName || name).replace(/^FREE\s+/i, '').trim().toLowerCase()) ||
            '';

          return {
            lineId: l.lineId || `line_${idx}`,
            itemId,
            name,
            quantity: qty,
            price: unitPrice,
            basePrice,
            lineTotal: Math.round(lineTotal * 100) / 100,
            modifiers: mods,
            notes: (l.notes || l.specialInstructions || '').toString(),
            img: lookupImg,
            isPromotionalReward: Boolean(l.isPromotionalReward),
            isCustomItem: Boolean(l.isCustomItem || String(itemId).startsWith('custom_')),
            taxClass: l.taxClass || 'PREPARED_FOOD_TAXABLE',
            taxable: l.taxable !== false
          };
        });
      };

      const ordersList = [];

      ordersSnap.forEach(docSnap => {
        const d = docSnap.data();
        if (d.isSimulation === true || d.kdsHidden === true) return;

        const lines = normalizeOrderLines(d.items || d.lines || []);
        const pickup = d.pickup || {};
        const deliveryAddr = d.deliveryAddress || d.address || pickup.deliveryAddress || pickup.address || '';
        const scheduledTime = d.scheduledTime || pickup.scheduledTime || d.estimatedReadyAt || '';

        let orderType = d.orderType || '';
        if (!orderType) {
          if (deliveryAddr) orderType = 'delivery';
          else if (pickup.type === 'scheduled' || String(d.status || '').toLowerCase() === 'scheduled') orderType = 'scheduled';
          else if (String(d.source || '').toLowerCase() === 'website') orderType = 'pickup';
          else orderType = 'walk_in';
        }

        const rawStatus = d.status || 'pending';
        const status = normalizeFulfillmentStatus(rawStatus);
        const f = d.financials || {};
        const grandTotal = Number(d.grandTotal ?? d.total ?? f.grandTotal ?? 0) || 0;
        const baseSubtotal = Number(d.baseSubtotal ?? d.subtotal ?? f.baseSubtotal ?? grandTotal) || 0;
        const discountTotal = Number(d.discountTotal ?? d.discount ?? f.discountTotal ?? 0) || 0;
        const salesTax = Number(d.salesTax ?? d.tax ?? f.salesTax ?? 0) || 0;
        const tipAmount = Number(d.tipAmount ?? d.tip ?? f.tipAmount ?? 0) || 0;
        const itemCount = lines.reduce((acc, i) => acc + (i.quantity || 1), 0);

        let tenderType = d.tenderType || d.paymentDetails?.method || '';
        if (!tenderType && d.cardBrand) {
          tenderType = `Square Card (${d.cardBrand}${d.cardLast4 ? ` ••${d.cardLast4}` : ''})`;
        } else if (!tenderType) {
          tenderType = String(d.source || '').toLowerCase() === 'website' ? 'Square Online' : 'Cash';
        }

        const rawPay = String(d.paymentStatus || (status === 'canceled' ? 'REFUNDED' : 'PAID')).toUpperCase();
        const paymentStatus = rawPay === 'PAID' || rawPay === 'COMPLETED' ? 'PAID'
          : (rawPay === 'DEPOSIT_PAID' ? 'DEPOSIT_PAID' : rawPay);

        ordersList.push({
          orderId: d.orderId || docSnap.id,
          displayNumber: d.orderNumber || (d.orderId || docSnap.id).slice(-6).toUpperCase(),
          collectionName: 'orders',
          orderType,
          source: d.source || (orderType === 'walk_in' ? 'pos' : 'website'),
          isCatering: orderType === 'catering' || Boolean(d.isCatering),
          isScheduled: Boolean(scheduledTime) || orderType === 'scheduled' || orderType === 'preorder' || String(rawStatus).toLowerCase() === 'scheduled',
          customerName: d.customerName || 'Walk-in Guest',
          customerPhone: d.customerPhone || d.phone || d.customerPhoneMasked || '',
          customerEmail: d.customerEmail || '',
          deliveryAddress: String(deliveryAddr || ''),
          driverNote: String(d.driverNote || d.deliveryNotes || pickup.instructions || ''),
          baseSubtotal,
          discountTotal,
          salesTax,
          tipAmount,
          grandTotal,
          depositPaid: Number(d.depositPaid || (paymentStatus === 'PAID' ? grandTotal : 0)),
          balanceDue: Number(d.balanceDue ?? (paymentStatus === 'PAID' ? 0 : grandTotal)),
          paymentStatus,
          tenderType,
          isSplitPayment: Boolean(d.isSplitPayment || (Array.isArray(d.tenders) && d.tenders.length > 1)),
          tenders: Array.isArray(d.tenders) ? d.tenders : (Array.isArray(d.paymentDetails?.tenders) ? d.paymentDetails.tenders : []),
          cashCollected: Number(d.cashCollected || 0),
          cardCollected: Number(d.cardCollected || 0),
          refundedAmount: Number(d.refundedAmount || 0),
          squareOrderId: d.squareOrderId || d.paymentDetails?.squareOrderId || '',
          customItemCount: Number(d.customItemCount || lines.filter(l => l.isCustomItem).length),
          status,
          rawStatus,
          itemCount,
          scheduledTime: String(scheduledTime || ''),
          notes: d.notes || pickup.notes || '',
          lines,
          createdAt: toMillis(d.createdAt) || Date.now(),
          updatedAt: toMillis(d.updatedAt) || toMillis(d.createdAt) || Date.now()
        });
      });

      // Confirmed Catering Agreements (exclude drafts/declined/expired unconfirmed requests)
      agreementsSnap.forEach(docSnap => {
        const a = docSnap.data();
        const stLower = String(a.status || '').toLowerCase();
        const depositPaid = Number(a.pricing?.depositPaid || 0);
        const isConfirmed = ['deposit_paid', 'signed_cash_pending', 'awaiting_card_deposit', 'confirmed', 'preparing', 'ready', 'completed'].includes(stLower) || depositPaid > 0 || Boolean(a.legalProof);
        if (!isConfirmed) return;

        const evt = a.event || {};
        const pricing = a.pricing || {};
        const client = a.client || {};
        const fulfillmentRaw = a.fulfillmentStatus || stLower;
        const normStatus = normalizeFulfillmentStatus(
          ['preparing', 'ready', 'completed', 'canceled', 'cancelled'].includes(String(fulfillmentRaw).toLowerCase())
            ? fulfillmentRaw
            : 'pending'
        );

        const rawDishes = Array.isArray(evt.dishes) && evt.dishes.length > 0
          ? evt.dishes
          : (evt.menuSummary ? [{ name: evt.menuSummary, quantity: 1, price: Number(pricing.foodSubtotal || pricing.estimatedTotal || 0), notes: `${evt.guestCount || ''} guests`.trim() }] : [{ name: `Catering Event (${evt.guestCount || 20} Guests)`, quantity: 1, price: Number(pricing.estimatedTotal || 0) }]);

        const lines = normalizeOrderLines(rawDishes);
        const estTotal = Number(pricing.estimatedTotal || 0);
        const balDue = Number(pricing.balanceDue ?? Math.max(0, estTotal - depositPaid));
        const payStatus = balDue <= 0 && estTotal > 0 ? 'PAID' : (depositPaid > 0 ? 'DEPOSIT_PAID' : 'UNPAID');

        ordersList.push({
          orderId: a.agreementNumber || docSnap.id,
          displayNumber: a.agreementNumber || docSnap.id.slice(-6).toUpperCase(),
          collectionName: 'catering_agreements',
          orderType: 'catering',
          source: 'catering_agreement',
          isCatering: true,
          isScheduled: true,
          customerName: client.name || 'Catering Client',
          customerPhone: client.phone || '',
          customerEmail: client.email || '',
          deliveryAddress: evt.deliveryAddress || client.confirmedAddress || '',
          driverNote: evt.fulfillment === 'delivery' ? 'Catering Delivery' : 'Catering Pickup',
          baseSubtotal: Number(pricing.foodSubtotal || estTotal),
          discountTotal: 0,
          salesTax: 0,
          tipAmount: 0,
          grandTotal: estTotal,
          depositPaid,
          balanceDue: balDue,
          paymentStatus: payStatus,
          tenderType: a.payment?.method || (depositPaid > 0 ? 'Catering Deposit' : 'Pending'),
          status: normStatus,
          rawStatus: a.fulfillmentStatus || a.status || 'confirmed',
          itemCount: lines.reduce((acc, l) => acc + (l.quantity || 1), 0),
          scheduledTime: [evt.date, evt.time].filter(Boolean).join(' ').trim(),
          notes: [evt.specialInstructions, client.notes, client.allergies ? `Allergies: ${client.allergies}` : ''].filter(Boolean).join(' | '),
          lines,
          createdAt: toMillis(a.createdAt) || Date.now(),
          updatedAt: toMillis(a.updatedAt) || toMillis(a.createdAt) || Date.now()
        });
      });

      // Accepted / Confirmed / Paid Catering Quotes ONLY (exclude unaccepted inquiries/sent/draft quotes)
      quotesSnap.forEach(docSnap => {
        const q = docSnap.data();
        const stLower = String(q.status || '').toLowerCase();
        const isConfirmed = ['accepted', 'confirmed', 'deposit_paid', 'paid', 'preparing', 'ready', 'completed'].includes(stLower);
        if (!isConfirmed) return;

        const evt = q.event || {};
        const pricing = q.pricing || {};
        const cust = q.customer || {};
        const estTotal = Number(pricing.total ?? q.grandTotal ?? 0);
        const depositPaid = Number(pricing.depositPaid ?? (stLower === 'paid' ? estTotal : 0));
        const balDue = Number(pricing.balanceDue ?? Math.max(0, estTotal - depositPaid));
        const payStatus = balDue <= 0 && estTotal > 0 ? 'PAID' : (depositPaid > 0 ? 'DEPOSIT_PAID' : 'UNPAID');

        const rawItems = Array.isArray(q.items) && q.items.length > 0
          ? q.items
          : (Array.isArray(evt.dishes) && evt.dishes.length > 0
            ? evt.dishes
            : [{ name: q.packageName || `Accepted Catering Quote #${q.quoteNumber || ''}`, quantity: 1, price: estTotal }]);

        const lines = normalizeOrderLines(rawItems);
        const normStatus = normalizeFulfillmentStatus(q.fulfillmentStatus || (stLower === 'completed' ? 'completed' : (stLower === 'preparing' ? 'preparing' : (stLower === 'ready' ? 'ready' : 'pending'))));

        ordersList.push({
          orderId: q.quoteNumber || docSnap.id,
          displayNumber: q.quoteNumber || docSnap.id.slice(-6).toUpperCase(),
          collectionName: 'catering_quotes',
          orderType: 'catering',
          source: 'catering_quote',
          isCatering: true,
          isScheduled: true,
          customerName: cust.name || q.clientName || 'Catering Client',
          customerPhone: cust.phone || q.clientPhone || '',
          customerEmail: cust.email || q.clientEmail || '',
          deliveryAddress: evt.address || q.deliveryAddress || '',
          driverNote: evt.fulfillment || '',
          baseSubtotal: Number(pricing.subtotal || estTotal),
          discountTotal: Number(pricing.discount || 0),
          salesTax: Number(pricing.tax || 0),
          tipAmount: Number(pricing.tip || 0),
          grandTotal: estTotal,
          depositPaid,
          balanceDue: balDue,
          paymentStatus: payStatus,
          tenderType: q.paymentMethod || (depositPaid > 0 ? 'Catering Deposit' : 'Accepted Quote'),
          status: normStatus,
          rawStatus: q.fulfillmentStatus || q.status || 'accepted',
          itemCount: lines.reduce((acc, l) => acc + (l.quantity || 1), 0),
          scheduledTime: [evt.date || q.eventDate, evt.time || q.eventTime].filter(Boolean).join(' ').trim(),
          notes: q.notes || evt.notes || '',
          lines,
          createdAt: toMillis(q.createdAt) || Date.now(),
          updatedAt: toMillis(q.updatedAt) || toMillis(q.createdAt) || Date.now()
        });
      });

      ordersList.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

      return res.status(200).json({
        success: true,
        count: ordersList.length,
        orders: ordersList
      });
    }

    // ─── ROUTE: POST /orders/status (Update Order Fulfillment Status Without Re-Charging)
    if (req.method === 'POST' && urlPath.includes('/orders/status')) {
      const { orderId, status, collectionName } = req.body || {};
      if (!orderId || !status) {
        return res.status(400).json({ error: 'orderId and status required' });
      }
      const cleanStatus = String(status).trim().toLowerCase();
      const allowedStatuses = ['pending', 'preparing', 'ready', 'completed', 'canceled'];
      if (!allowedStatuses.includes(cleanStatus)) {
        return res.status(400).json({ error: `Invalid fulfillment status '${status}'. Allowed: ${allowedStatuses.join(', ')}` });
      }

      if (collectionName === 'catering_agreements' || String(orderId).startsWith('CWB-') || String(orderId).startsWith('CAT-')) {
        const directRef = db.collection('catering_agreements').doc(orderId);
        const directSnap = await directRef.get();
        let targetRef = directSnap.exists ? directRef : null;
        if (!targetRef) {
          const qSnap = await db.collection('catering_agreements').where('agreementNumber', '==', orderId).limit(1).get();
          if (!qSnap.empty) targetRef = qSnap.docs[0].ref;
        }
        if (targetRef) {
          await targetRef.set({
            fulfillmentStatus: cleanStatus,
            updatedAt: admin.firestore.FieldValue.serverTimestamp()
          }, { merge: true });
          return res.status(200).json({ success: true, orderId, status: cleanStatus, collectionName: 'catering_agreements' });
        }
      }

      if (collectionName === 'catering_quotes' || String(orderId).startsWith('QT-') || String(orderId).startsWith('Q-')) {
        const directRef = db.collection('catering_quotes').doc(orderId);
        const directSnap = await directRef.get();
        let targetRef = directSnap.exists ? directRef : null;
        if (!targetRef) {
          const qSnap = await db.collection('catering_quotes').where('quoteNumber', '==', orderId).limit(1).get();
          if (!qSnap.empty) targetRef = qSnap.docs[0].ref;
        }
        if (targetRef) {
          await targetRef.set({
            fulfillmentStatus: cleanStatus,
            updatedAt: admin.firestore.FieldValue.serverTimestamp()
          }, { merge: true });
          return res.status(200).json({ success: true, orderId, status: cleanStatus, collectionName: 'catering_quotes' });
        }
      }

      const orderRef = db.collection('orders').doc(orderId);
      const oSnap = await orderRef.get();
      if (!oSnap.exists) {
        return res.status(404).json({ error: `Order "${orderId}" not found.` });
      }

      await orderRef.set({
        status: cleanStatus,
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      }, { merge: true });
      return res.status(200).json({ success: true, orderId, status: cleanStatus, collectionName: 'orders' });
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
      const deviceId = String(req.query.deviceId || req.headers['x-device-id'] || 'pixel8a_terminal_01').trim() || 'pixel8a_terminal_01';

      // Record device heartbeat in background without overwriting pairing credentials
      if (String(req.query.skipHeartbeat || '') !== 'true') {
        const devRef = db.collection('pos_devices').doc(deviceId);
        devRef.set({
          deviceId,
          lastHeartbeatMs: Date.now(),
          isOnline: true,
          status: 'active'
        }, { merge: true }).catch(() => {});
      }

      const now = Date.now();
      // Look up active checkout session for device
      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
      const sSnap = await sessRef.get();

      if (!sSnap.exists) {
        return res.status(200).json({ success: true, session: null, state: 'WELCOME_IDLE' });
      }

      const s = sSnap.data();
      const paymentProtectedStatuses = [
        'PAYMENT_PROCESSING',
        'PAYMENT_VERIFICATION_FAILED',
        'PAYMENT_SUCCESS',
        'SPLIT_CARD_PAYMENT',
        'PARTIALLY_PAID',
        'READY_TO_SETTLE'
      ];
      const isPaymentProtected = paymentProtectedStatuses.includes(s.status) || Boolean(s.paymentLedger?.hasCompletedOrAuthorizedTenders);

      // Idle/closed states always present welcome screen
      if (!s.lines || s.lines.length === 0 || s.status === 'WELCOME_IDLE' || s.status === 'CANCELLED' || s.status === 'CLOSED' || s.status === 'EXPIRED') {
        return res.status(200).json({ success: true, session: null, state: 'WELCOME_IDLE' });
      }

      // Never hide PAYMENT_PROCESSING / PAYMENT_SUCCESS / SPLIT active states behind WELCOME_IDLE on TTL expiration
      if (!isPaymentProtected && s.expiresAt && s.expiresAt < now) {
        return res.status(200).json({ success: true, session: null, state: 'WELCOME_IDLE', expiredSessionId: s.sessionId || null });
      }

      return res.status(200).json({ success: true, session: s });
    }

    // ─── ROUTE 2: POST /cart/update (Called by Cashier POS on Line Item Edits)
    if (req.method === 'POST' && urlPath.includes('/cart/update')) {
      const body = req.body || {};
      const { lines, discountPercent, discountAmount, orderType, customerName, activeTicketId } = body;
      const deviceId = String(body.deviceId || 'pixel8a_terminal_01').trim() || 'pixel8a_terminal_01';

      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
      const curSnap = await sessRef.get();
      const curData = curSnap.exists ? curSnap.data() : {};

      // Protection: If payment is actively processing or awaiting verification, do not allow cart mutation
      if (curData.status === 'PAYMENT_PROCESSING' || curData.status === 'PAYMENT_VERIFICATION_FAILED') {
        return res.status(409).json({
          error: 'CANNOT_MODIFY_CART_DURING_PAYMENT: Payment is actively processing.',
          code: 'CANNOT_MODIFY_CART_DURING_PAYMENT',
          message: 'Payment is actively processing.',
          sessionId: curData.sessionId,
          status: curData.status,
          paymentStatus: curData.paymentStatus || 'UNPAID',
          paymentAttemptId: curData.paymentAttemptId || null,
          completedOrderId: curData.completedOrderId || null
        });
      }

      // If client explicitly requests updating an existing session that is already paid or has partial tenders, return 409
      if (body.sessionId && body.sessionId === curData.sessionId && (curData.paymentStatus === 'PAID' || curData.status === 'PAYMENT_SUCCESS')) {
        return res.status(409).json({
          error: 'CANNOT_MODIFY_PAID_SESSION: Session is already paid.',
          code: 'CANNOT_MODIFY_PAID_SESSION',
          message: 'Order has already been paid.',
          sessionId: curData.sessionId,
          status: curData.status,
          paymentStatus: curData.paymentStatus,
          completedOrderId: curData.completedOrderId || null
        });
      }

      if (curData.paymentLedger?.hasCompletedOrAuthorizedTenders || curData.paymentLedger?.orderSnapshotLocked) {
        return res.status(409).json({
          error: 'ORDER_FINANCIAL_LOCKED_AFTER_TENDER: Cannot edit cart items after partial payment has been collected.',
          code: 'ORDER_FINANCIAL_LOCKED_AFTER_TENDER',
          message: 'Partial payment collected. Finish split checkout or authorize void/reversal first.',
          sessionId: curData.sessionId,
          status: curData.status,
          paymentStatus: curData.paymentStatus || 'PARTIALLY_PAID'
        });
      }

      const isPrePaymentExpired = Boolean(
        curData.expiresAt &&
        Date.now() > curData.expiresAt &&
        curData.status !== 'PAYMENT_PROCESSING' &&
        curData.status !== 'PAYMENT_VERIFICATION_FAILED' &&
        curData.paymentStatus !== 'PAID'
      );
      const isNewSession = !curData.sessionId ||
        curData.status === 'WELCOME_IDLE' ||
        curData.status === 'CANCELLED' ||
        curData.status === 'PAYMENT_SUCCESS' ||
        curData.status === 'COMPLETED' ||
        curData.status === 'CLOSED' ||
        curData.status === 'EXPIRED' ||
        isPrePaymentExpired ||
        Boolean(curData.completedOrderId);
      const sessionId = isNewSession ? `sess_${Date.now()}_${Math.random().toString(36).substr(2, 6)}` : curData.sessionId;

      const incomingRev = Number(body.cartRevision || 0);
      const existingRev = Number(curData.cartRevision || 0);
      if (!isNewSession && body.sessionId && body.sessionId === curData.sessionId && incomingRev > 0 && existingRev > 0 && incomingRev < existingRev) {
        return res.status(409).json({
          error: 'STALE_CART_REVISION: A newer cart revision has already been persisted.',
          sessionId: curData.sessionId,
          cartRevision: existingRev,
          financials: curData.financials || {}
        });
      }

      const rawLines = Array.isArray(lines) ? lines : [];
      if (rawLines.length === 0 && body.sessionId && curData.sessionId && body.sessionId !== curData.sessionId) {
        return res.status(200).json({
          success: true,
          ignoredStaleReset: true,
          session: curData,
          cartRevision: existingRev
        });
      }

      try {
        await splitEngine.validateCustomLinesAuthorization({
          db,
          lines: rawLines,
          bodyManagerPin: body.managerPin || '',
          registerId: body.registerId || 'reg_chromebook_01',
          skipAudit: true
        });
      } catch (authErr) {
        return res.status(authErr.httpStatus || 403).json({
          error: `${authErr.code || 'CUSTOM_ITEM_ERROR'}: ${authErr.message}`,
          code: authErr.code || 'CUSTOM_ITEM_ERROR',
          message: authErr.message
        });
      }

      const itemIds = [...new Set(
        rawLines
          .filter(l => l && !l.isPromotionalReward && !l.isCustomItem && !String(l.itemId || l.id || '').startsWith('custom_'))
          .map(l => l.itemId || l.id)
          .filter(Boolean)
      )];
      const menuMap = new Map();
      if (itemIds.length > 0) {
        const menuSnaps = await Promise.all(itemIds.map(id => db.collection('menu').doc(id).get()));
        menuSnaps.forEach(s => {
          if (s.exists) menuMap.set(s.id, s.data());
        });
      }

      const verifiedLines = [];
      try {
        for (const l of rawLines) {
          if (!l) continue;
          const mId = l.itemId || l.id;
          const resolved = resolveLinePricingFromMenu(l, menuMap.get(mId) || null, {
            enforceExplicitRequired: false,
            checkSoldOut: true
          });
          verifiedLines.push(resolved);
        }
      } catch (lineErr) {
        return res.status(400).json({ error: lineErr.message || 'Invalid cart line configuration.' });
      }

      const promoDiscCents = (!isNewSession && curData.promotionStatus === 'APPROVED' && curData.promotionRequest?.type === 'discount_2')
        ? 200
        : 0;
      const financials = splitEngine.computeOrderFinancialTotals(verifiedLines, {
        discountPercent,
        discountAmount,
        promoDiscountCents: promoDiscCents,
        tipCents: 0,
        taxRate: TAX_RATE
      });
      const discountedSubtotalCents = financials.discountedSubtotalCents;
      const salesTaxCents = financials.salesTaxCents;
      const grandTotalCents = financials.grandTotalCents;

      const nextCartRevision = isNewSession ? Math.max(1, incomingRev) : Math.max(incomingRev, existingRev + 1);
      const quoteVersion = crypto.createHash('sha256')
        .update(`${discountedSubtotalCents}:${salesTaxCents}:${verifiedLines.length}:${nextCartRevision}:${Date.now()}`)
        .digest('hex').slice(0, 16);

      const status = verifiedLines.length === 0
        ? 'WELCOME_IDLE'
        : (body.isDraft === true ? 'DRAFT' : 'PROMOTION');

      const sessionDoc = {
        sessionId,
        registerId: body.registerId || (!isNewSession ? curData.registerId : null) || 'reg_chromebook_01',
        deviceId,
        status,
        orderType: orderType || 'walk_in',
        customerName: customerName || 'Walk-in Guest',
        activeTicketId: activeTicketId || (!isNewSession ? (curData.activeTicketId || null) : null),
        lines: verifiedLines,
        financials,
        quoteVersion,
        cartRevision: nextCartRevision,
        tipRevision: isNewSession ? 0 : (curData.tipRevision || 0),
        editRequested: false,
        editRequestedAt: null,
        promotionRequest: isNewSession ? null : (curData.promotionRequest || null),
        promotionStatus: isNewSession ? 'IDLE' : (curData.promotionStatus || 'IDLE'),
        appliedRewardLabel: isNewSession ? '' : (curData.appliedRewardLabel || ''),
        tipSelection: null,
        selectedTipType: 'tip_not_selected',
        tipCents: 0,
        tipAmount: 0.0,
        finalTotalCents: grandTotalCents,
        finalTotal: grandTotalCents / 100,
        paymentNonce: null,
        completedOrderId: null,
        paymentStatus: 'UNPAID',
        paymentDetails: null,
        paymentLedger: null,
        updatedAt: Date.now(),
        expiresAt: Date.now() + (8 * 60 * 1000)
      };

      await sessRef.set(sessionDoc);

      return res.status(200).json({
        success: true,
        session: sessionDoc,
        cartRevision: nextCartRevision,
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
      if (s.paymentStatus === 'PAID' || s.status === 'PAYMENT_SUCCESS') {
        return res.status(409).json({
          error: 'SESSION_ALREADY_PAID: Start Next Customer before charging again.',
          sessionId: s.sessionId,
          completedOrderId: s.completedOrderId || null
        });
      }
      if (s.status === 'PAYMENT_PROCESSING' || s.status === 'PAYMENT_VERIFICATION_FAILED') {
        return res.status(409).json({
          error: 'PAYMENT_IN_FLIGHT: Customer payment is already processing.',
          code: 'PAYMENT_IN_FLIGHT',
          message: 'Payment is actively processing.',
          sessionId: s.sessionId
        });
      }
      if (s.paymentLedger?.hasCompletedOrAuthorizedTenders) {
        return res.status(409).json({
          error: 'SPLIT_PAYMENT_ACTIVE: Use Split Payment to charge remaining balance.',
          code: 'SPLIT_PAYMENT_ACTIVE',
          message: 'Partial payments already exist on this order. Use Split Pay for remaining balance.',
          sessionId: s.sessionId
        });
      }

      const updatedSession = {
        ...s,
        sessionId: s.sessionId || `sess_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
        status: 'WAITING_FOR_TIP',
        paymentStatus: 'UNPAID',
        editRequested: false,
        editRequestedAt: null,
        lastError: null,
        paymentAttemptId: null,
        paymentStartedAt: null,
        tipSelection: null,
        selectedTipType: 'tip_not_selected',
        tipCents: 0,
        tipAmount: 0.0,
        finalTotalCents: s.financials?.grandTotalCents || 0,
        finalTotal: s.financials?.grandTotal || 0,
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
        quoteVersion: updatedSession.quoteVersion,
        cartRevision: updatedSession.cartRevision || 1,
        tipRevision: updatedSession.tipRevision || 0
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

      if (sessionId && s.sessionId && sessionId !== s.sessionId) {
        return res.status(409).json({
          error: 'STALE_SESSION_TIP',
          message: 'Tip update belongs to an older closed checkout session.',
          activeSessionId: s.sessionId
        });
      }

      if (s.paymentStatus === 'PAID' || s.status === 'PAYMENT_SUCCESS' || s.status === 'PAYMENT_PROCESSING') {
        return res.status(409).json({
          error: 'SESSION_LOCKED_FOR_PAYMENT',
          message: 'Cannot modify tip while payment is processing or completed.',
          status: s.status
        });
      }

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
      } else if (selectedTipType === '18%') {
        tipCents = Math.round(subtotalCents * 0.18);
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
      const { sessionId, deviceId, status, lastError, paymentAttemptId, sdkState } = body;
      const targetDevice = String(deviceId || 'pixel8a_terminal_01').trim() || 'pixel8a_terminal_01';

      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${targetDevice}`);
      const sSnap = await sessRef.get();
      if (!sSnap.exists) {
        return res.status(404).json({ error: 'Checkout session not found.' });
      }
      const s = sSnap.data();
      if (sessionId && s.sessionId && sessionId !== s.sessionId) {
        return res.status(409).json({ error: 'STALE_SESSION_STATUS', message: 'Status update belongs to an older session.' });
      }
      if (s.paymentStatus === 'PAID' || s.status === 'PAYMENT_SUCCESS') {
        return res.status(409).json({ error: 'SESSION_ALREADY_PAID', message: 'Cannot downgrade an already-paid checkout session.' });
      }

      const requestedStatus = String(status || 'READY_FOR_PAYMENT');
      const now = Date.now();
      const updateData = {
        status: requestedStatus,
        updatedAt: now
      };
      if (lastError !== undefined) {
        updateData.lastError = lastError ? String(lastError) : null;
      }
      if (paymentAttemptId) {
        updateData.paymentAttemptId = String(paymentAttemptId);
      }
      if (sdkState) {
        updateData.lastSdkState = String(sdkState);
      }
      if (requestedStatus === 'PAYMENT_PROCESSING') {
        updateData.paymentStartedAt = s.paymentStartedAt || now;
        updateData.editRequested = false;
        updateData.expiresAt = Math.max(Number(s.expiresAt || 0), now + (8 * 60 * 1000));
      } else if (requestedStatus === 'READY_FOR_PAYMENT' || requestedStatus === 'CANCELLED' || requestedStatus === 'PAYMENT_DECLINED') {
        updateData.editRequested = false;
      }

      await sessRef.update(updateData);
      return res.status(200).json({ success: true, status: updateData.status, paymentAttemptId: updateData.paymentAttemptId || s.paymentAttemptId || null });
    }

    // ─── ROUTE 4.5: POST /editRequest (Customer requests order edit on Pixel 8a)
    if (req.method === 'POST' && urlPath.includes('/editRequest')) {
      const body = req.body || {};
      const deviceId = String(body.deviceId || 'pixel8a_terminal_01').trim() || 'pixel8a_terminal_01';
      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
      const sSnap = await sessRef.get();
      if (sSnap.exists) {
        const s = sSnap.data();
        if (s.paymentStatus === 'PAID' || s.status === 'PAYMENT_SUCCESS') {
          return res.status(409).json({
            error: 'CANNOT_EDIT_PAID_SESSION',
            code: 'CANNOT_EDIT_PAID_SESSION',
            message: 'Order has already been paid.'
          });
        }
        if (s.status === 'PAYMENT_PROCESSING' || s.status === 'PAYMENT_VERIFICATION_FAILED') {
          return res.status(409).json({
            error: 'CANNOT_MODIFY_CART_DURING_PAYMENT',
            code: 'CANNOT_MODIFY_CART_DURING_PAYMENT',
            message: 'Card payment is currently in progress.'
          });
        }
      }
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

        const baseDrinks = defaultDrinks.filter(d => eligibleIds.includes(d.id));
        const extraIds = eligibleIds.filter(id => !baseDrinks.some(d => d.id === id));
        const allIds = [...new Set([...baseDrinks.map(d => d.id), ...extraIds])];
        const menuSnaps = await Promise.all(allIds.map(id => db.collection('menu').doc(id).get().catch(() => null)));
        const menuById = new Map();
        menuSnaps.forEach(s => {
          if (s && s.exists) menuById.set(s.id, s.data());
        });

        const drinks = allIds.map(id => {
          const fallback = defaultDrinks.find(d => d.id === id);
          const mData = menuById.get(id);
          return {
            id,
            name: mData?.name || fallback?.name || 'Eligible Drink',
            price: Number(mData?.price ?? fallback?.price ?? 0),
            img: resolveMenuImgUrl(mData?.img || mData?.image || mData?.imageUrl || '')
          };
        }).filter(d => {
          const mData = menuById.get(d.id);
          return !mData || !mData.isSoldOut;
        });

        return res.status(200).json({ success: true, drinks: drinks.length > 0 ? drinks : baseDrinks });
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
      const s = sSnap.data();
      if (sessionId && s.sessionId && sessionId !== s.sessionId) {
        return res.status(409).json({ error: 'STALE_SESSION_PROMO', message: 'Promotion request belongs to an older session.' });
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
      if (body.sessionId && s.sessionId && body.sessionId !== s.sessionId) {
        return res.status(409).json({ error: 'STALE_SESSION_PROMO', message: 'Promotion approval belongs to an older session.' });
      }
      const promoReq = s.promotionRequest;
      if (!promoReq || promoReq.status !== 'PENDING_APPROVAL') {
        return res.status(400).json({ error: 'No pending promotion request to approve' });
      }

      // Check manager pin if configured (verified against Firestore config / active manager employees, no hardcoded fallback)
      const configSnap = await db.collection('pos_promotions_config').doc('default').get();
      const config = configSnap.exists ? configSnap.data() : {};
      if (config.requireManagerPin) {
        const pinCheck = await splitEngine.verifyManagerPinServer({ db, candidatePin: managerPin });
        if (!pinCheck.valid) {
          const errCode = pinCheck.reason === 'NOT_CONFIGURED'
            ? 'MANAGER_PIN_NOT_CONFIGURED'
            : (pinCheck.reason === 'MISSING_PIN' ? 'MANAGER_PIN_REQUIRED' : 'INVALID_MANAGER_PIN');
          return res.status(403).json({
            error: `${errCode}: Manager PIN verification failed for promotion override.`,
            code: errCode
          });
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
        const drinkId = promoReq.drinkId || 'kXWoq1hkNx4azjZcuuf0';
        let drinkImg = resolveMenuImgUrl(promoReq.drinkImg || '');
        if (!drinkImg && drinkId) {
          const drinkSnap = await db.collection('menu').doc(drinkId).get().catch(() => null);
          if (drinkSnap && drinkSnap.exists) {
            const dd = drinkSnap.data();
            drinkImg = resolveMenuImgUrl(dd.img || dd.image || dd.imageUrl || '');
          }
        }
        const freeDrinkLine = {
          lineId: `promo_free_drink_${Date.now()}`,
          itemId: drinkId,
          name: `FREE ${promoReq.drinkName || "Bigi's Doogh"}`,
          img: drinkImg,
          price: 0.00,
          unitPrice: 0.00,
          unitPriceCents: 0,
          basePrice: promoReq.drinkPrice || 4.99,
          quantity: 1,
          lineTotal: 0.00,
          lineTotalCents: 0,
          isPromotionalReward: true,
          notes: 'Customer Promotional Reward'
        };
        lines.push(freeDrinkLine);
        rewardLabel = `FREE DRINK: ${promoReq.drinkName || "Bigi's Doogh"}`;
      }

      const discountedSubtotalCents = Math.max(0, baseSubtotalCents - discountCents);
      const salesTaxCents = Math.round(discountedSubtotalCents * TAX_RATE);
      let tipCents = s.tipCents || s.financials?.tipCents || 0;
      if (s.selectedTipType === '10%') tipCents = Math.round(discountedSubtotalCents * 0.10);
      else if (s.selectedTipType === '15%') tipCents = Math.round(discountedSubtotalCents * 0.15);
      else if (s.selectedTipType === '20%') tipCents = Math.round(discountedSubtotalCents * 0.20);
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
      const paymentNonce = crypto.createHmac('sha256', 'sec_token_pixel8a_abc123xyz789')
        .update(`${s.sessionId}:${grandTotalCents}:${quoteVersion}:${s.tipRevision || 0}`)
        .digest('hex');

      const updatedPromoRequest = {
        ...promoReq,
        status: 'APPROVED',
        approvedAt: Date.now(),
        approvedBy: approvedBy || 'Cashier'
      };

      await sessRef.update({
        lines,
        financials,
        tipCents,
        tipAmount: tipCents / 100,
        finalTotal: grandTotalCents / 100,
        finalTotalCents: grandTotalCents,
        paymentNonce,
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
      const quoteVersion = crypto.createHash('sha256')
        .update(`${discountedSubtotalCents}:${salesTaxCents}:${lines.length}:${Date.now()}`)
        .digest('hex').slice(0, 16);
      const paymentNonce = crypto.createHmac('sha256', 'sec_token_pixel8a_abc123xyz789')
        .update(`${s.sessionId}:${grandTotalCents}:${quoteVersion}:${s.tipRevision || 0}`)
        .digest('hex');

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
        quoteVersion,
        paymentNonce,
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
        const rawConf = snap.exists ? { ...snap.data() } : {
          enabled: true,
          discountAmount: 2.00,
          eligibleDrinkIds: ['kXWoq1hkNx4azjZcuuf0', 'dK5c0LLrWSIspnaykCGo', 'umtvEZ6d98Rb4K0conY1', '9LXen2r7xbZMFFk9MVxG'],
          requireManagerPin: false,
          showGoogleReviewQr: true,
          googleReviewUrl: 'https://g.page/r/CXEcJzTgaJCvEBE/review'
        };
        const pinConfigured = Boolean(rawConf.managerPin);
        delete rawConf.managerPin;
        return res.status(200).json({ success: true, config: { ...rawConf, pinConfigured } });
      } else if (req.method === 'POST') {
        const body = req.body || {};
        await configRef.set(body, { merge: true });
        return res.status(200).json({ success: true, message: 'Promotion configuration updated', config: body });
      }
    }

    // ─── ROUTE 5: POST /checkout/cancel (Cancel session safely without clearing cashier cart draft)
    if (req.method === 'POST' && urlPath.includes('/cancel')) {
      const body = req.body || {};
      const deviceId = body.deviceId || 'pixel8a_terminal_01';
      const targetSessionId = body.sessionId;
      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
      const sSnap = await sessRef.get();
      const curData = sSnap.exists ? sSnap.data() : null;

      if (curData && targetSessionId && curData.sessionId && curData.sessionId !== targetSessionId) {
        return res.status(409).json({ error: 'STALE_SESSION_CANCEL', message: 'Checkout session already superseded.' });
      }
      if (curData && (curData.paymentStatus === 'PAID' || curData.status === 'PAYMENT_SUCCESS')) {
        return res.status(409).json({ error: 'CANNOT_CANCEL_PAID_SESSION', message: 'Order is already PAID.' });
      }
      if (curData && (curData.status === 'PAYMENT_PROCESSING' || curData.status === 'PAYMENT_VERIFICATION_FAILED')) {
        return res.status(409).json({
          error: 'CANNOT_CANCEL_DURING_PAYMENT',
          code: 'CANNOT_CANCEL_DURING_PAYMENT',
          message: 'Verify active card payment before canceling checkout.',
          sessionId: curData.sessionId,
          status: curData.status
        });
      }
      if (curData && curData.paymentLedger?.hasCompletedOrAuthorizedTenders && curData.paymentStatus !== 'PAID') {
        return res.status(409).json({
          error: 'CANNOT_CANCEL_WITH_COLLECTED_TENDERS',
          code: 'CANNOT_CANCEL_WITH_COLLECTED_TENDERS',
          message: 'Partial payments are already collected. Finish split checkout or authorize Void/Refund.',
          sessionId: curData.sessionId,
          status: curData.status
        });
      }

      await sessRef.set({
        status: 'CANCELLED',
        tipCents: 0,
        tipAmount: 0.0,
        selectedTipType: 'no_tip',
        paymentNonce: null,
        paymentAttemptId: null,
        editRequested: false,
        editRequestedAt: null,
        updatedAt: Date.now()
      }, { merge: true });

      return res.status(200).json({ success: true, status: 'CANCELLED' });
    }

    // ─── ROUTE 5.5: POST /session/reset or /session/close (Cashier selects Next Customer / Reset)
    if (req.method === 'POST' && (urlPath.includes('/session/reset') || urlPath.includes('/session/close') || urlPath.includes('/nextCustomer'))) {
      const body = req.body || {};
      const deviceId = String(body.deviceId || 'pixel8a_terminal_01').trim() || 'pixel8a_terminal_01';
      const targetSessionId = body.sessionId;

      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${deviceId}`);
      const sSnap = await sessRef.get();
      const curData = sSnap.exists ? sSnap.data() : {};

      // If a specific sessionId was requested to close, check it
      if (targetSessionId && curData.sessionId && curData.sessionId !== targetSessionId) {
        return res.status(200).json({
          success: true,
          message: 'Session already closed or superseded',
          currentStatus: curData.status || 'WELCOME_IDLE'
        });
      }

      // Protection: Never wipe an unresolved active payment or partially paid session without reconciling/reversing first
      if (curData.status === 'PAYMENT_PROCESSING' || curData.status === 'PAYMENT_VERIFICATION_FAILED') {
        return res.status(409).json({
          error: 'CANNOT_RESET_DURING_PAYMENT',
          code: 'CANNOT_RESET_DURING_PAYMENT',
          message: 'Check previous card payment status before resetting checkout.',
          sessionId: curData.sessionId,
          status: curData.status
        });
      }
      if (curData.paymentLedger?.hasCompletedOrAuthorizedTenders && curData.paymentStatus !== 'PAID') {
        return res.status(409).json({
          error: 'CANNOT_RESET_PARTIALLY_PAID',
          code: 'CANNOT_RESET_PARTIALLY_PAID',
          message: 'Partial payments collected cannot be discarded. Collect remaining balance or authorize Void/Refund.',
          sessionId: curData.sessionId,
          status: curData.status
        });
      }

      // Archive / mark previous session as closed in history if it had an order
      if (curData.completedOrderId || curData.status === 'PAYMENT_SUCCESS') {
        const closedSessionDoc = {
          ...curData,
          status: 'CLOSED',
          closedAt: Date.now()
        };
        db.collection('pos_closed_sessions').doc(curData.sessionId || `closed_${Date.now()}`).set(closedSessionDoc).catch(() => {});
      }

      // Generate a fresh, distinct session ID for the next customer
      const newSessionId = `sess_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
      const cleanSession = {
        sessionId: newSessionId,
        registerId: curData.registerId || 'reg_chromebook_01',
        deviceId,
        status: 'WELCOME_IDLE',
        orderType: 'walk_in',
        customerName: 'Walk-in Guest',
        lines: [],
        financials: {
          baseSubtotal: 0,
          baseSubtotalCents: 0,
          discountTotal: 0,
          discountTotalCents: 0,
          discountedSubtotal: 0,
          discountedSubtotalCents: 0,
          salesTax: 0,
          salesTaxCents: 0,
          taxRate: TAX_RATE,
          tipCents: 0,
          tipAmount: 0.0,
          grandTotalCents: 0,
          grandTotal: 0
        },
        quoteVersion: null,
        promotionRequest: null,
        promotionStatus: 'IDLE',
        appliedRewardLabel: '',
        tipSelection: null,
        selectedTipType: 'tip_not_selected',
        tipCents: 0,
        tipAmount: 0.0,
        finalTotalCents: 0,
        finalTotal: 0,
        paymentNonce: null,
        completedOrderId: null,
        paymentStatus: 'UNPAID',
        paymentDetails: null,
        paymentLedger: null,
        previousClosedOrderId: curData.completedOrderId || null,
        previousClosedSessionId: curData.sessionId || null,
        updatedAt: Date.now(),
        expiresAt: Date.now() + (8 * 60 * 1000)
      };

      await sessRef.set(cleanSession);

      return res.status(200).json({
        success: true,
        status: 'WELCOME_IDLE',
        previousOrderId: curData.completedOrderId || null,
        previousSessionId: curData.sessionId || null,
        newSessionId,
        session: cleanSession
      });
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
      const deviceId = String(body.deviceId || req.headers['x-device-id'] || 'pixel8a_terminal_01').trim() || 'pixel8a_terminal_01';
      const devRef = db.collection('pos_devices').doc(deviceId);
      const existingDev = await devRef.get().catch(() => null);

      const devUpdate = {
        deviceId,
        lastHeartbeatMs: Date.now(),
        isOnline: body.isOnline !== false,
        status: 'active'
      };
      if (body.appVersion) devUpdate.appVersion = String(body.appVersion);
      if (body.currentScreen) devUpdate.lastScreen = String(body.currentScreen);

      // Never allow heartbeat callers to overwrite an existing paired deviceTokenHash
      const token = body.deviceToken || req.headers['x-device-token'];
      if (token && (!existingDev || !existingDev.exists || !existingDev.data().deviceTokenHash)) {
        devUpdate.deviceTokenHash = crypto.createHash('sha256').update(String(token)).digest('hex');
      }

      await devRef.set(devUpdate, { merge: true });

      return res.status(200).json({ success: true, deviceId, timestamp: Date.now() });
    }

    // ─── ROUTE 8: GET /status (Polled by Cashier POS for Customer Display Card & Auto-Discovery)
    if (req.method === 'GET' && urlPath.includes('/status')) {
      const now = Date.now();
      const requestedDeviceId = String(req.query.deviceId || '').trim();
      const registerId = String(req.query.registerId || '').trim();
      const preferBound = String(req.query.preferBound || '') === 'true';

      let targetDeviceId = requestedDeviceId || 'pixel8a_terminal_01';
      let boundDeviceId = null;
      let boundAtMs = 0;

      if (registerId) {
        const regSnap = await db.collection('pos_registers').doc(registerId).get().catch(() => null);
        if (regSnap && regSnap.exists) {
          const rData = regSnap.data();
          if (rData.boundDeviceId) {
            boundDeviceId = String(rData.boundDeviceId);
            boundAtMs = Number(rData.boundAtMs || 0);
          }
        }
      }

      if (preferBound && boundDeviceId) {
        targetDeviceId = boundDeviceId;
      }

      let devSnap = await db.collection('pos_devices').doc(targetDeviceId).get();
      let targetHeartbeatMs = devSnap.exists ? Number(devSnap.data().lastHeartbeatMs || 0) : 0;
      let targetIsOnline = devSnap.exists && (now - targetHeartbeatMs) < HEARTBEAT_ONLINE_THRESHOLD_MS;

      // Register-scoped fallback discovery ONLY when requested device is missing or stale (or default legacy ID)
      if (registerId && (!devSnap.exists || (!targetIsOnline && (preferBound || targetDeviceId === 'pixel8a_terminal_01')))) {
        if (boundDeviceId && boundDeviceId !== targetDeviceId) {
          const boundSnap = await db.collection('pos_devices').doc(boundDeviceId).get().catch(() => null);
          if (boundSnap && boundSnap.exists) {
            const bHb = Number(boundSnap.data().lastHeartbeatMs || 0);
            if (!devSnap.exists || bHb > targetHeartbeatMs || preferBound) {
              devSnap = boundSnap;
              targetDeviceId = boundSnap.id;
              targetHeartbeatMs = bHb;
              targetIsOnline = (now - bHb) < HEARTBEAT_ONLINE_THRESHOLD_MS;
            }
          }
        }

        if (!devSnap.exists || !targetIsOnline) {
          const regDevsSnap = await db.collection('pos_devices')
            .where('authorizedRegisterId', '==', registerId)
            .get()
            .catch(() => null);
          if (regDevsSnap && !regDevsSnap.empty) {
            let bestDoc = null;
            let bestHb = -1;
            regDevsSnap.docs.forEach(doc => {
              const d = doc.data();
              const hb = Number(d.lastHeartbeatMs || 0);
              if (hb > bestHb) {
                bestHb = hb;
                bestDoc = doc;
              }
            });
            if (bestDoc && (!devSnap.exists || bestHb > targetHeartbeatMs)) {
              devSnap = bestDoc;
              targetDeviceId = bestDoc.id;
              targetHeartbeatMs = bestHb;
              targetIsOnline = (now - bestHb) < HEARTBEAT_ONLINE_THRESHOLD_MS;
            }
          }
        }
      }

      const lastHeartbeatMs = devSnap.exists ? Number(devSnap.data().lastHeartbeatMs || 0) : 0;
      const isOnline = devSnap.exists && lastHeartbeatMs > 0 && (now - lastHeartbeatMs) < HEARTBEAT_ONLINE_THRESHOLD_MS;
      const heartbeatAgeMs = lastHeartbeatMs > 0 ? Math.max(0, now - lastHeartbeatMs) : -1;

      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${targetDeviceId}`);
      const sSnap = await sessRef.get();
      const s = sSnap.exists ? sSnap.data() : { status: 'WELCOME_IDLE', lines: [], financials: {} };
      const isSessionExpired = Boolean(s.expiresAt && s.expiresAt < now);

      return res.status(200).json({
        success: true,
        isDeviceConnected: isOnline,
        deviceId: targetDeviceId,
        boundDeviceId: boundDeviceId || (devSnap.exists && devSnap.data().authorizedRegisterId === registerId ? targetDeviceId : null),
        boundAtMs,
        lastHeartbeatMs,
        heartbeatAgeMs,
        serverNowMs: now,
        liveSession: {
          sessionId: s.sessionId || `sess_active_${targetDeviceId}`,
          status: s.status || 'WELCOME_IDLE',
          paymentStatus: s.paymentStatus || (s.status === 'PAYMENT_SUCCESS' ? 'PAID' : 'UNPAID'),
          paymentDetails: s.paymentDetails || null,
          paymentAttemptId: s.paymentAttemptId || null,
          orderType: s.orderType || 'walk_in',
          customerName: s.customerName || 'Walk-in Guest',
          activeTicketId: s.activeTicketId || null,
          lines: s.lines || [],
          linesCount: (s.lines || []).length,
          itemCount: (s.lines || []).reduce((acc, l) => acc + (l.quantity || 1), 0),
          financials: s.financials || {},
          quoteVersion: s.quoteVersion || null,
          cartRevision: s.cartRevision || 0,
          selectedTipType: s.selectedTipType || 'no_tip',
          tipCents: s.tipCents || 0,
          tipAmount: s.tipAmount || 0,
          tipRevision: s.tipRevision || 0,
          finalTotalCents: s.finalTotalCents || Math.round((s.finalTotal || 0) * 100),
          finalTotal: s.finalTotal || (s.financials ? s.financials.grandTotal : 0),
          completedOrderId: s.completedOrderId || null,
          editRequested: Boolean(s.editRequested),
          editRequestedAt: s.editRequestedAt || null,
          lastError: s.lastError || null,
          expiresAt: s.expiresAt || null,
          isExpired: isSessionExpired,
          promotionRequest: s.promotionRequest || null,
          promotionStatus: s.promotionStatus || null,
          appliedRewardLabel: s.appliedRewardLabel || null,
          paymentLedger: s.paymentLedger || null
        }
      });
    }

    // ─── ROUTE 8.5: POST /payments/reconcile (Verify and reconcile payment directly with Square/DB)
    if (req.method === 'POST' && urlPath.includes('/payments/reconcile')) {
      const body = req.body || {};
      const { sessionId, deviceId, paymentId, paymentAttemptId, unlockIfUnpaid } = body;
      const targetDevice = String(deviceId || 'pixel8a_terminal_01').trim() || 'pixel8a_terminal_01';

      const sessRef = db.collection('pos_checkout_sessions').doc(`sess_active_${targetDevice}`);
      const sSnap = await sessRef.get();
      if (!sSnap.exists) {
        return res.status(404).json({ error: 'Session not found' });
      }
      const s = sSnap.data();

      // If caller passed an explicit older sessionId, check historical order/closed session first without clobbering active session
      if (sessionId && s.sessionId && sessionId !== s.sessionId) {
        const prevOrdSnap = await db.collection('orders')
          .where('sessionId', '==', String(sessionId))
          .limit(1)
          .get();
        if (!prevOrdSnap.empty) {
          const ord = prevOrdSnap.docs[0].data();
          return res.status(200).json({
            success: true,
            status: 'PAID',
            completedOrderId: ord.orderId,
            finalTotal: ord.grandTotal,
            paymentDetails: ord.paymentDetails || null,
            unlocked: false
          });
        }
        const closedSnap = await db.collection('pos_closed_sessions').doc(String(sessionId)).get().catch(() => null);
        if (closedSnap && closedSnap.exists) {
          return res.status(200).json({
            success: true,
            status: closedSnap.data().status || 'CLOSED',
            completedOrderId: closedSnap.data().completedOrderId || null,
            unlocked: false
          });
        }
      }

      // If already marked PAID in session, return it idempotently
      if (s.status === 'PAYMENT_SUCCESS' && s.completedOrderId) {
        return res.status(200).json({
          success: true,
          status: 'PAID',
          completedOrderId: s.completedOrderId,
          finalTotal: s.finalTotal,
          paymentDetails: s.paymentDetails,
          unlocked: false
        });
      }

      // Check if an order already exists for this session in Firestore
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
          editRequested: false,
          lastError: null,
          updatedAt: Date.now()
        });
        return res.status(200).json({
          success: true,
          status: 'PAID',
          completedOrderId: ord.orderId,
          finalTotal: ord.grandTotal,
          paymentDetails: ord.paymentDetails,
          unlocked: false
        });
      }

      // V2.2 Split-Payment Active Tender Reconciliation (never restarts whole bill or discards prior tenders)
      if (s.paymentLedger && s.paymentLedger.activeSplitTender) {
        const splitRec = await splitEngine.reconcileSplitSessionTender({
          db,
          admin,
          sessRef,
          s,
          targetDevice,
          paymentId,
          paymentAttemptId,
          unlockIfUnpaid,
          forceUnlock: body.forceUnlock === true,
          sqToken: getSquareSandboxAccessToken(),
          deductInventoryForPaidOrder
        });
        if (splitRec) {
          return res.status(splitRec.httpStatus || 200).json(splitRec);
        }
      }

      const sqToken = getSquareSandboxAccessToken();
      let matchedCompletedPayment = null;
      let matchedPendingPayment = null;
      let matchedFailedPayment = null;
      let squareVerifiedReachable = false;

      const knownPaymentId = paymentId || s.paymentDetails?.paymentId || null;
      if (knownPaymentId) {
        const sqRes = await fetch(`https://connect.squareupsandbox.com/v2/payments/${encodeURIComponent(knownPaymentId)}`, {
          headers: {
            'Authorization': `Bearer ${sqToken}`,
            'Square-Version': '2024-05-15',
            'Content-Type': 'application/json'
          }
        }).catch(() => null);
        if (sqRes) {
          if (sqRes.ok) {
            squareVerifiedReachable = true;
            const sqData = await sqRes.json().catch(() => ({}));
            const p = sqData.payment;
            if (p) {
              if (p.status === 'COMPLETED') matchedCompletedPayment = p;
              else if (p.status === 'PENDING' || p.status === 'APPROVED') matchedPendingPayment = p;
              else if (p.status === 'FAILED' || p.status === 'CANCELED') matchedFailedPayment = p;
            }
          } else if (sqRes.status === 404) {
            squareVerifiedReachable = true;
          }
        }
      }

      if (!matchedCompletedPayment && s.sessionId) {
        // Search Square Payments across session lifetime (minimum 30m, capped at 24h back)
        const earliestSessionMs = Math.min(
          Number(s.paymentStartedAt || Date.now()),
          Number(s.updatedAt || Date.now())
        );
        const lookbackMs = Math.min(24 * 60 * 60 * 1000, Math.max(30 * 60 * 1000, (Date.now() - earliestSessionMs) + 15 * 60 * 1000));
        const beginIso = new Date(Date.now() - lookbackMs).toISOString();
        const sqListRes = await fetch(
          `https://connect.squareupsandbox.com/v2/payments?begin_time=${encodeURIComponent(beginIso)}&sort_order=DESC&limit=100`,
          {
            headers: {
              'Authorization': `Bearer ${sqToken}`,
              'Square-Version': '2024-05-15',
              'Content-Type': 'application/json'
            }
          }
        ).catch(() => null);
        if (sqListRes && sqListRes.ok) {
          squareVerifiedReachable = true;
          const sqListData = await sqListRes.json().catch(() => ({}));
          const candidates = Array.isArray(sqListData.payments) ? sqListData.payments : [];
          const attemptId = paymentAttemptId || s.paymentAttemptId || null;
          const matching = candidates.filter(p =>
            p.reference_id === s.sessionId ||
            p.reference_id === sSnap.id ||
            (sessionId && p.reference_id === sessionId) ||
            (attemptId && p.idempotency_key === attemptId)
          );
          matchedCompletedPayment = matching.find(p => p.status === 'COMPLETED') || null;
          if (!matchedCompletedPayment) {
            matchedPendingPayment = matchedPendingPayment || matching.find(p => p.status === 'PENDING' || p.status === 'APPROVED') || null;
            matchedFailedPayment = matchedFailedPayment || matching.find(p => p.status === 'FAILED' || p.status === 'CANCELED') || null;
          }
        }
      }

      if (matchedCompletedPayment) {
        // Re-check replay lock before writing
        const claimSnap = await db.collection('orders')
          .where('paymentDetails.paymentId', '==', matchedCompletedPayment.id)
          .limit(1)
          .get();
        if (!claimSnap.empty) {
          const existingOrd = claimSnap.docs[0].data();
          return res.status(200).json({
            success: true,
            status: 'PAID',
            completedOrderId: existingOrd.orderId,
            finalTotal: existingOrd.grandTotal,
            reconciledWithSquare: true,
            unlocked: false
          });
        }

        const f = s.financials || {};
        const totalCents = matchedCompletedPayment.total_money?.amount || 0;
        const tipCents = matchedCompletedPayment.tip_money?.amount || 0;
        const orderId = `pos_${Date.now()}_rec_${matchedCompletedPayment.id.slice(-4)}`;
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
          baseSubtotal: f.baseSubtotal || 0,
          discountTotal: f.discountTotal || 0,
          discountedSubtotal: f.discountedSubtotal || f.baseSubtotal || 0,
          salesTax: f.salesTax || 0,
          taxRate: f.taxRate || 0.1025,
          tipAmount: tipCents / 100.0,
          grandTotal: totalCents / 100.0,
          financials: {
            ...f,
            tipCents,
            tipAmount: tipCents / 100.0,
            grandTotalCents: totalCents,
            grandTotal: totalCents / 100.0
          },
          status: 'received',
          kdsHidden: false,
          paymentStatus: 'PAID',
          paymentDetails: {
            method: 'Square_MobilePaymentsSDK_Reconciled',
            paymentId: matchedCompletedPayment.id,
            cardBrand: matchedCompletedPayment.card_details?.card?.card_brand || 'CARD',
            last4: matchedCompletedPayment.card_details?.card?.last_4 || 'XXXX',
            totalCents,
            tipCents
          },
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
          updatedAt: admin.firestore.FieldValue.serverTimestamp()
        };
        await db.collection('orders').doc(orderId).set(paidOrderDoc);
        await deductInventoryForPaidOrder(orderId, paidOrderDoc);
        await sessRef.update({
          status: 'PAYMENT_SUCCESS',
          completedOrderId: orderId,
          paymentStatus: 'PAID',
          paymentDetails: paidOrderDoc.paymentDetails,
          editRequested: false,
          lastError: null,
          tipCents,
          tipAmount: tipCents / 100.0,
          finalTotalCents: totalCents,
          finalTotal: totalCents / 100.0,
          lastReconciledAt: Date.now(),
          lastReconciliationOutcome: 'SQUARE_COMPLETED_RECONCILED',
          updatedAt: Date.now()
        });
        return res.status(200).json({
          success: true,
          status: 'PAID',
          completedOrderId: orderId,
          finalTotal: paidOrderDoc.grandTotal,
          reconciledWithSquare: true,
          unlocked: false
        });
      }

      // Payment still settling on Square -> never unlock prematurely
      if (matchedPendingPayment) {
        return res.status(200).json({
          success: true,
          verified: true,
          unlocked: false,
          status: 'PAYMENT_PROCESSING',
          paymentStatus: 'PENDING',
          reconciliationState: 'IN_FLIGHT_ON_SQUARE',
          message: 'Square payment is still processing. Keep screen open and verify again.'
        });
      }

      // Square could not be reached -> never unlock blindly
      if (!squareVerifiedReachable) {
        return res.status(503).json({
          success: false,
          verified: false,
          unlocked: false,
          error: 'SQUARE_VERIFICATION_UNAVAILABLE: Unable to verify payment with Square right now.',
          code: 'SQUARE_VERIFICATION_UNAVAILABLE',
          status: s.status,
          paymentStatus: s.paymentStatus || 'UNPAID',
          message: 'Unable to reach Square to confirm payment state. Session stays protected; retry check shortly.'
        });
      }

      // Square verified reachable and confirmed ZERO completed or pending payments for this session.
      const isLockedState = s.status === 'PAYMENT_PROCESSING' || s.status === 'PAYMENT_VERIFICATION_FAILED';
      if (isLockedState && unlockIfUnpaid !== false) {
        const PAYMENT_ATTEMPT_GRACE_MS = 15000;
        const startedMs = Number(s.paymentStartedAt || s.updatedAt || 0);
        const paymentAgeMs = startedMs > 0 ? Math.max(0, Date.now() - startedMs) : PAYMENT_ATTEMPT_GRACE_MS;

        // Protect against Square list-search indexing lag or an active customer tap during the first 15s
        if (!matchedFailedPayment && paymentAgeMs < PAYMENT_ATTEMPT_GRACE_MS && body.forceUnlock !== true) {
          return res.status(200).json({
            success: true,
            verified: true,
            unlocked: false,
            status: 'PAYMENT_PROCESSING',
            paymentStatus: 'PENDING',
            reconciliationState: 'RECENT_ATTEMPT_GRACE_WAIT',
            retryAfterMs: Math.min(16000, Math.max(2500, (PAYMENT_ATTEMPT_GRACE_MS - paymentAgeMs) + 500)),
            message: 'Verifying card status with Square. Please wait a few seconds and check again.'
          });
        }

        const resolvedStatus = matchedFailedPayment?.status === 'FAILED' ? 'PAYMENT_DECLINED' : 'CANCELLED';
        const outcomeCode = matchedFailedPayment?.status === 'FAILED'
          ? 'SQUARE_FAILED_UNLOCKED'
          : (matchedFailedPayment?.status === 'CANCELED' ? 'SQUARE_CANCELED_UNLOCKED' : 'NO_PAYMENT_FOUND_UNLOCKED');
        const humanMsg = resolvedStatus === 'PAYMENT_DECLINED'
          ? 'Verified with Square: card was declined ($0 charged). You can edit or retry.'
          : 'Verified with Square: no payment was completed ($0 charged). Checkout unlocked.';

        await sessRef.update({
          status: resolvedStatus,
          paymentStatus: 'UNPAID',
          editRequested: false,
          paymentAttemptId: null,
          lastError: humanMsg,
          lastReconciledAt: Date.now(),
          lastReconciliationOutcome: outcomeCode,
          updatedAt: Date.now()
        });

        return res.status(200).json({
          success: true,
          verified: true,
          unlocked: true,
          status: resolvedStatus,
          paymentStatus: 'UNPAID',
          reconciliationState: outcomeCode,
          message: humanMsg
        });
      }

      return res.status(200).json({
        success: true,
        verified: true,
        unlocked: false,
        status: s.status,
        paymentStatus: s.paymentStatus || 'UNPAID',
        reconciliationState: 'NO_PAYMENT_FOUND',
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

      await db.collection('pos_registers').doc(registerId).set({
        registerId,
        pairingRequestedAt: Date.now()
      }, { merge: true }).catch(() => {});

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

      const cleanDeviceId = String(deviceId).trim();
      const deviceAuthToken = crypto.randomBytes(32).toString('hex');
      const deviceTokenHash = crypto.createHash('sha256').update(deviceAuthToken).digest('hex');
      const pairedAtMs = Date.now();

      await db.collection('pos_devices').doc(cleanDeviceId).set({
        deviceId: cleanDeviceId,
        deviceName: deviceName || 'Google Pixel 8a',
        deviceModel: deviceModel || 'Pixel 8a',
        deviceType: 'customer_terminal_pixel8a',
        authorizedRegisterId: cData.registerId,
        deviceTokenHash,
        status: 'active',
        pairedAt: admin.firestore.FieldValue.serverTimestamp(),
        pairedAtMs,
        lastHeartbeatMs: pairedAtMs,
        isOnline: true
      });

      await db.collection('pos_registers').doc(String(cData.registerId)).set({
        registerId: String(cData.registerId),
        boundDeviceId: cleanDeviceId,
        boundDeviceName: deviceName || 'Google Pixel 8a',
        boundAtMs: pairedAtMs
      }, { merge: true });

      await codeRef.delete().catch(() => {});

      return res.status(200).json({
        success: true,
        status: 'PAIRED',
        deviceId: cleanDeviceId,
        authorizedRegisterId: cData.registerId,
        deviceAuthToken
      });
    }

    // ─── ROUTE 11: POST /sdkAuth (Square Mobile Payments SDK Authorization)
    if (req.method === 'POST' && urlPath.includes('/sdkAuth')) {
      const body = req.body || {};
      const { deviceId } = body;
      const targetDevice = String(deviceId || 'pixel8a_terminal_01').trim() || 'pixel8a_terminal_01';

      if (isProductionEnv()) {
        return res.status(403).json({ error: 'Square Mobile Payments SDK authorization is disabled in production.' });
      }

      const devSnap = await db.collection('pos_devices').doc(targetDevice).get();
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
        locationId: getSquareExpectedLocationId(),
        accessToken: getSquareSandboxAccessToken()
      });
    }

    // ─── ROUTE 12: POST /completePayment (Phase 3F Square SDK Payment Execution)
    if (req.method === 'POST' && urlPath.includes('/completePayment')) {
      const body = req.body || {};
      const { sessionId, deviceId, paymentNonce, squarePaymentResult, paymentStatus } = body;
      const targetDevice = String(deviceId || 'pixel8a_terminal_01').trim() || 'pixel8a_terminal_01';

      // 1. Strict production lockdown gate
      if (isProductionEnv()) {
        return res.status(403).json({ error: 'CRITICAL SECURITY REJECTION: POS payments not activated in production.' });
      }

      // 2. Device authentication
      const devSnap = await db.collection('pos_devices').doc(targetDevice).get();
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

      // 4. Session Expiration check (allow Square verification if payment was actively processing with a paymentId)
      const incomingPaymentId = squarePaymentResult?.paymentId || body.paymentId;
      if (s.expiresAt && Date.now() > s.expiresAt && !(s.status === 'PAYMENT_PROCESSING' && incomingPaymentId)) {
        await sessRef.update({ status: 'EXPIRED', updatedAt: Date.now() });
        return res.status(400).json({ error: 'Session has expired' });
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
          editRequested: false,
          paymentAttemptId: null,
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
      const paymentId = incomingPaymentId;
      if (!paymentId) {
        return res.status(400).json({ error: 'MISSING_PAYMENT_ID: Square-issued payment ID is strictly required.' });
      }

      const squareToken = getSquareSandboxAccessToken();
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

      const expectedLocationId = getSquareExpectedLocationId();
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

      const singleTipCents = sqPayment.tip_money?.amount || 0;
      const singlePrincipalCents = Math.max(0, sqPayment.total_money.amount - singleTipCents);
      const singleCardTender = {
        tenderId: `tnd_card_${Date.now()}`,
        sequence: 1,
        type: 'CARD',
        method: 'CARD_PIXEL',
        label: `${cardBrand.charAt(0).toUpperCase() + cardBrand.slice(1).toLowerCase()} ending in ${last4}`,
        principalCents: singlePrincipalCents,
        amountCents: singlePrincipalCents,
        amount: singlePrincipalCents / 100.0,
        tipCents: singleTipCents,
        tipAmount: singleTipCents / 100.0,
        totalChargedCents: sqPayment.total_money.amount,
        totalCharged: sqPayment.total_money.amount / 100.0,
        cardBrand,
        last4,
        entryMethod,
        squarePaymentId: sqPayment.id,
        squareOrderId: sqPayment.order_id || null,
        authorizationCode: authCode,
        status: 'CAPTURED',
        createdAt: Date.now(),
        capturedAt: Date.now()
      };

      const paymentDetails = {
        method: 'Square_MobilePaymentsSDK',
        paymentId: sqPayment.id,
        authCode,
        cardBrand,
        last4,
        entryMethod,
        sandbox: true,
        totalCents: sqPayment.total_money.amount,
        tipCents: singleTipCents,
        squareOrderId: sqPayment.order_id || null,
        squareCreatedAt: sqPayment.created_at,
        tenders: [singleCardTender]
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
        taxableSubtotal: f.taxableSubtotal ?? f.discountedSubtotal ?? f.baseSubtotal ?? 0,
        nonTaxableSubtotal: f.nonTaxableSubtotal || 0,
        discountTotal: f.discountTotal || 0,
        discountedSubtotal: f.discountedSubtotal || f.baseSubtotal || 0,
        salesTax: f.salesTax || 0,
        taxRate: f.taxRate || 0.1025,
        tipAmount: singleTipCents / 100.0,
        tipCents: singleTipCents,
        grandTotal: sqPayment.total_money.amount / 100.0,
        total: sqPayment.total_money.amount / 100.0,
        totalCents: sqPayment.total_money.amount,
        grossTotalCents: sqPayment.total_money.amount,
        financials: {
          ...f,
          tipCents: singleTipCents,
          tipAmount: singleTipCents / 100.0,
          grandTotalCents: sqPayment.total_money.amount,
          grandTotal: sqPayment.total_money.amount / 100.0
        },
        status: 'received', // LIVE on staging KDS
        kdsHidden: false, // Visible on KDS display
        paymentStatus: 'PAID', // Confirmed payment
        tenderType: singleCardTender.label,
        isSplitPayment: false,
        tenders: [singleCardTender],
        cashCollectedCents: 0,
        cashCollected: 0,
        cardCollectedCents: sqPayment.total_money.amount,
        cardCollected: sqPayment.total_money.amount / 100.0,
        balanceDueCents: 0,
        balanceDue: 0,
        paymentDetails,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      };

      await db.collection('orders').doc(orderId).set(paidOrderDoc);
      await deductInventoryForPaidOrder(orderId, paidOrderDoc);

      await sessRef.update({
        status: 'PAYMENT_SUCCESS',
        completedOrderId: orderId,
        paymentStatus: 'PAID',
        paymentDetails,
        editRequested: false,
        editRequestedAt: null,
        lastError: null,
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
  resolveLinePricingFromMenu,
  synthesizeMenuModifierGroups,
  isGroupVariantType,
  isGroupSurchargeMode,
  resolveMenuImgUrl,
  deductInventoryForPaidOrder,
  isPosAuthorized,
  splitEngine,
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
