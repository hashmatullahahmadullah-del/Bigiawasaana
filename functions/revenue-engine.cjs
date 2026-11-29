/**
 * BIGI AWASAANA — CLOUD FUNCTIONS REVENUE & FINANCIAL ENGINE (CommonJS)
 * 
 * Computes realistic net earnings ("How much really I made") from Square orders:
 * 1. Direct Card Payments (Trailer POS + Website):
 *    - Sales tax excluded (owed to California CDTFA, not revenue)
 *    - Card processing fees deducted (Square ~2.6% + $0.10 or exact processingFeeMoney)
 *    - Store coupons / promos deducted
 * 2. Delivery Apps (DoorDash, Grubhub, Uber Eats):
 *    - In delivery apps, items are priced ~15-30% higher to offset commissions (e.g. $20 trailer -> $23 app)
 *    - Delivery orders: 30% marketplace commission deducted
 *    - Pickup orders: 6% marketplace commission deducted
 *    - Delivery sales tax excluded (remitted to CDTFA / marketplace facilitator)
 *    - Coupons / promos deducted
 */

const LA_COUNTY_TAX_RATE = 0.1025; // 10.25% LA County sales tax rate
const DELIVERY_COMMISSION_RATE = 0.30; // 30% for 3rd-party delivery
const PICKUP_COMMISSION_RATE = 0.06;   // 6% for 3rd-party pickup
const SQUARE_CARD_PERCENT = 0.026;     // 2.6%
const SQUARE_CARD_FIXED_CENTS = 10;    // 10 cents

function normalizeChannel(sourceOrOrder, sourceName = '', tenders = [], tenderType = '') {
  let s = '';
  let sn = '';
  let tt = '';
  let allText = '';
  let orderTenders = Array.isArray(tenders) ? tenders : [];

  if (sourceOrOrder && typeof sourceOrOrder === 'object') {
    const o = sourceOrOrder;
    s = String(o.source || o.channel || '').toLowerCase();
    sn = String(o.sourceName || o.source?.name || o.method || '').toLowerCase();
    tt = String(o.tenderType || '').toLowerCase();
    if (Array.isArray(o.tenders)) orderTenders = o.tenders;

    const ticketName = String(o.ticketName || '').toLowerCase();
    const refId = String(o.referenceId || '').toLowerCase();
    const custName = String(o.customerName || '').toLowerCase();
    const note = String(o.note || o.notes || o.specialInstructions || o.driverNote || o.courierNote || '').toLowerCase();
    
    let fNotes = '';
    if (Array.isArray(o.fulfillments)) {
      o.fulfillments.forEach(f => {
        if (!f) return;
        if (f.pickupDetails?.note) fNotes += ' ' + f.pickupDetails.note.toLowerCase();
        if (f.pickupDetails?.recipient?.displayName) fNotes += ' ' + f.pickupDetails.recipient.displayName.toLowerCase();
        if (f.deliveryDetails?.note) fNotes += ' ' + f.deliveryDetails.note.toLowerCase();
        if (f.deliveryDetails?.recipient?.displayName) fNotes += ' ' + f.deliveryDetails.recipient.displayName.toLowerCase();
      });
    }
    allText = `${s} ${sn} ${ticketName} ${refId} ${custName} ${note} ${fNotes}`;
  } else {
    s = String(sourceOrOrder || '').toLowerCase().trim();
    sn = String(sourceName || '').toLowerCase().trim();
    tt = String(tenderType || '').toLowerCase().trim();
    allText = `${s} ${sn}`;
  }

  // 1. Delivery apps detection across all text signals
  if (allText.includes('doordash') || allText.includes('door dash') || allText.includes('dasher') || allText.includes('dd-') || allText.includes('dd #')) {
    return 'doordash';
  }
  if (allText.includes('grubhub') || allText.includes('grub hub') || allText.includes('seamless') || allText.includes('gh-') || allText.includes('gh #')) {
    return 'grubhub';
  }
  if (allText.includes('ubereats') || allText.includes('uber eats') || allText.includes('postmates') || allText.includes('ue-') || allText.includes('ue #') || (allText.includes('uber') && !allText.includes('tuber'))) {
    return 'ubereats';
  }

  // 2. Check tenders if available
  const hasCashTender = orderTenders.some(t => {
    const type = (t.type || '').toUpperCase();
    return type === 'CASH';
  }) || tt === 'cash' || allText.includes('cash sale');

  if (hasCashTender) {
    return 'cash';
  }

  // 3. Website, POS, Square Online, Card
  if (s === 'pos' || s === 'website' || s === 'squareonline' || s.includes('square') || s.includes('online') || s.includes('card') || tt === 'card') {
    return 'cards';
  }

  return 'cards';
}

function normalizeFulfillmentType(order) {
  if (!order) return 'pickup';

  // 1. Gather all text signals
  const source = String(order.source || order.channel || '').toLowerCase().trim();
  const sourceName = String(order.sourceName || order.source?.name || order.method || '').toLowerCase().trim();
  const ticketName = String(order.ticketName || '').toLowerCase().trim();
  const referenceId = String(order.referenceId || '').toLowerCase().trim();
  const custName = String(order.customerName || '').toLowerCase().trim();
  const note = String(order.note || order.notes || order.specialInstructions || order.driverNote || order.courierNote || '').toLowerCase().trim();
  const explicitType = String(order.fulfillmentType || order.fulfillment || order.orderType || order.serviceType || '').toLowerCase().trim();

  // Inspect fulfillments array
  let hasSquareDelivery = false;
  let fulfillmentNotes = '';
  let recipientName = '';
  let fulfillmentAddress = '';

  if (Array.isArray(order.fulfillments) && order.fulfillments.length > 0) {
    for (const f of order.fulfillments) {
      if (!f) continue;
      const fType = String(f.type || '').toLowerCase();
      if (fType.includes('delivery') || fType.includes('shipment') || f.deliveryDetails || f.shipmentDetails) {
        hasSquareDelivery = true;
      }
      if (f.pickupDetails) {
        if (f.pickupDetails.note) fulfillmentNotes += ' ' + f.pickupDetails.note.toLowerCase();
        if (f.pickupDetails.recipient?.displayName) recipientName += ' ' + f.pickupDetails.recipient.displayName.toLowerCase();
      }
      if (f.deliveryDetails) {
        if (f.deliveryDetails.note) fulfillmentNotes += ' ' + f.deliveryDetails.note.toLowerCase();
        if (f.deliveryDetails.recipient?.displayName) recipientName += ' ' + f.deliveryDetails.recipient.displayName.toLowerCase();
        if (f.deliveryDetails.recipient?.address?.addressLine1) {
          fulfillmentAddress += ' ' + f.deliveryDetails.recipient.address.addressLine1.toLowerCase();
        }
      }
    }
  }

  const allText = `${source} ${sourceName} ${ticketName} ${referenceId} ${custName} ${note} ${fulfillmentNotes} ${recipientName}`;

  // 2. Delivery Address Check (If there is an explicit destination address other than the trailer itself)
  const rawAddress = String(order.deliveryAddress || order.address || fulfillmentAddress || '').toLowerCase().trim();
  const isTrailerAddress = rawAddress.includes('18411 victory') || rawAddress.includes('reseda blvd & victory');
  const hasDeliveryAddress = rawAddress.length > 5 && !isTrailerAddress;

  // 3. Strong Delivery Signals:
  // - Address present (not trailer)
  // - Square fulfillment type is DELIVERY or SHIPMENT
  // - Explicit delivery property
  if (hasDeliveryAddress || hasSquareDelivery || explicitType.includes('delivery') || explicitType === 'buffet_dropoff' || explicitType === 'shipping') {
    return 'delivery';
  }

  // 4. Delivery Courier / Driver Keywords
  const deliveryKeywords = ['delivery', 'dasher', 'courier', 'driver', 'dropoff', 'drop-off', 'dispatch', 'doordash drive', 'uber direct'];
  const hasDeliveryKeyword = deliveryKeywords.some(kw => allText.includes(kw));
  if (hasDeliveryKeyword) {
    return 'delivery';
  }

  // 5. Explicit Pickup Signals:
  // If explicitly flagged as pickup, or pickup keywords appear without delivery signals:
  const pickupKeywords = ['pickup', 'takeout', 'take out', 'dine in', 'dine-in', 'walk in', 'walk-in', 'curbside'];
  const isExplicitPickup = (explicitType === 'pickup' || explicitType === 'takeout' || explicitType === 'dine_in') ||
                           pickupKeywords.some(kw => allText.includes(kw));

  if (isExplicitPickup && !hasDeliveryAddress && !hasDeliveryKeyword && !hasSquareDelivery) {
    return 'pickup';
  }

  // 6. Delivery Apps Default (DoorDash, Uber Eats, Grubhub)
  // When an order is placed through a 3rd party delivery app without explicit customer pickup keywords,
  // it is fulfilled as DELIVERY by the platform courier!
  const channel = normalizeChannel(order);
  if (['doordash', 'ubereats', 'grubhub'].includes(channel)) {
    return 'delivery';
  }

  // 7. POS / Website Pickup Defaults
  if (order.pickup?.type) {
    const pType = String(order.pickup.type).toLowerCase();
    if (pType.includes('delivery')) return 'delivery';
    if (pType.includes('pickup') || pType === 'asap' || pType === 'scheduled' || pType === 'curbside') return 'pickup';
  }

  return 'pickup';
}

function calculateOrderFinancials(order) {
  if (!order) return null;

  const channel = normalizeChannel(order);
  const fulfillmentType = normalizeFulfillmentType(order);

  let grossCents = 0;
  if (typeof order.grossTotalCents === 'number') {
    grossCents = Math.round(order.grossTotalCents);
  } else if (typeof order.totalCents === 'number') {
    grossCents = Math.round(order.totalCents);
  } else if (typeof order.total === 'number') {
    grossCents = Math.round(order.total * 100);
  } else if (typeof order.total === 'string') {
    grossCents = Math.round((parseFloat(order.total.replace('$', '')) || 0) * 100);
  }

  let refundCents = 0;
  if (typeof order.refundedAmountCents === 'number') {
    refundCents = Math.round(order.refundedAmountCents);
  } else if (typeof order.refundedAmount === 'number') {
    refundCents = Math.round(order.refundedAmount * 100);
  } else if (typeof order.refundedAmount === 'string') {
    refundCents = Math.round((parseFloat(order.refundedAmount.replace('$', '')) || 0) * 100);
  }

  const effectiveGrossCents = Math.max(0, grossCents - refundCents);
  const refundRatio = grossCents > 0 ? (effectiveGrossCents / grossCents) : 1;

  let tipCents = 0;
  if (typeof order.tipCents === 'number') {
    tipCents = Math.round(order.tipCents * refundRatio);
  } else if (typeof order.tip === 'number') {
    tipCents = Math.round(order.tip * 100 * refundRatio);
  } else if (order.totalTipMoney?.amount) {
    tipCents = Math.round(Number(order.totalTipMoney.amount) * refundRatio);
  }

  let discountCents = 0;
  if (typeof order.discountCents === 'number') {
    discountCents = Math.round(order.discountCents * refundRatio);
  } else if (typeof order.discount === 'number') {
    discountCents = Math.round(order.discount * 100 * refundRatio);
  } else if (order.totalDiscountMoney?.amount) {
    discountCents = Math.round(Number(order.totalDiscountMoney.amount) * refundRatio);
  }

  let taxCents = 0;
  if (typeof order.taxCents === 'number' && order.taxCents >= 0 && (order.taxCents > 0 || order.taxableSubtotal === 0 || Array.isArray(order.tenders))) {
    taxCents = Math.round(order.taxCents * refundRatio);
  } else if (typeof order.salesTax === 'number' && order.salesTax >= 0 && (order.salesTax > 0 || order.taxableSubtotal === 0)) {
    taxCents = Math.round(order.salesTax * 100 * refundRatio);
  } else if (typeof order.tax === 'number' && order.tax > 0) {
    taxCents = Math.round(order.tax * 100 * refundRatio);
  } else if (order.totalTaxMoney?.amount && Number(order.totalTaxMoney.amount) > 0) {
    taxCents = Math.round(Number(order.totalTaxMoney.amount) * refundRatio);
  } else {
    const taxableBase = Math.max(0, effectiveGrossCents - tipCents);
    taxCents = Math.round(taxableBase - (taxableBase / (1 + LA_COUNTY_TAX_RATE)));
  }

  let subtotalCents = 0;
  if (typeof order.subtotalCents === 'number' && order.subtotalCents > 0) {
    subtotalCents = Math.round(order.subtotalCents * refundRatio);
  } else if (typeof order.baseSubtotal === 'number' && order.baseSubtotal > 0) {
    subtotalCents = Math.round(order.baseSubtotal * 100 * refundRatio);
  } else if (typeof order.subtotal === 'number' && order.subtotal > 0) {
    subtotalCents = Math.round(order.subtotal * 100 * refundRatio);
  } else {
    subtotalCents = Math.max(0, effectiveGrossCents - taxCents - tipCents + discountCents);
  }

  const activeTenders = Array.isArray(order.tenders)
    ? order.tenders.filter(t => t && !['FAILED', 'CANCELED', 'REVERSED', 'REFUNDED'].includes(String(t.status || 'CAPTURED').toUpperCase()))
    : [];
  const cashTenderGrossCents = activeTenders
    .filter(t => String(t.type || t.method || '').toUpperCase().includes('CASH'))
    .reduce((sum, t) => sum + Math.round(Number(t.totalChargedCents ?? t.amountCents ?? ((Number(t.amount) || 0) * 100))), 0);
  const cardTenders = activeTenders.filter(t => !String(t.type || t.method || '').toUpperCase().includes('CASH'));
  const cardTenderGrossCents = cardTenders
    .reduce((sum, t) => sum + Math.round(Number(t.totalChargedCents ?? t.amountCents ?? ((Number(t.totalCharged ?? t.amount) || 0) * 100))), 0);
  const hasMixedSplitTenders = cashTenderGrossCents > 0 && cardTenderGrossCents > 0;

  const isDeliveryApp = ['doordash', 'grubhub', 'ubereats'].includes(channel);
  let commissionRate = 0;
  let commissionCents = 0;
  let processingFeeCents = 0;

  if (isDeliveryApp) {
    commissionRate = fulfillmentType === 'delivery' ? DELIVERY_COMMISSION_RATE : PICKUP_COMMISSION_RATE;
    commissionCents = Math.round(subtotalCents * commissionRate);
  } else if (hasMixedSplitTenders) {
    const effCardCents = Math.round(cardTenderGrossCents * refundRatio);
    processingFeeCents = effCardCents > 0
      ? Math.round((effCardCents * SQUARE_CARD_PERCENT) + (Math.max(1, cardTenders.length) * SQUARE_CARD_FIXED_CENTS))
      : 0;
  } else if (channel === 'cards') {
    if (typeof order.processingFeeCents === 'number' && order.processingFeeCents > 0) {
      processingFeeCents = Math.round(order.processingFeeCents * refundRatio);
    } else if (typeof order.processingFee === 'number' && order.processingFee > 0) {
      processingFeeCents = Math.round(order.processingFee * 100 * refundRatio);
    } else {
      processingFeeCents = effectiveGrossCents > 0
        ? Math.round((effectiveGrossCents * SQUARE_CARD_PERCENT) + (Math.max(1, cardTenders.length) * SQUARE_CARD_FIXED_CENTS))
        : 0;
    }
  }

  let realNetCents = 0;
  if (isDeliveryApp) {
    realNetCents = Math.max(0, subtotalCents - discountCents - commissionCents);
  } else if (channel === 'cards' || hasMixedSplitTenders) {
    realNetCents = Math.max(0, subtotalCents - discountCents - processingFeeCents);
  } else {
    realNetCents = Math.max(0, subtotalCents - discountCents);
  }

  return {
    channel: hasMixedSplitTenders ? 'mixed' : channel,
    fulfillmentType,
    isDeliveryApp,
    hasMixedSplitTenders,
    cashCollectedCents: hasMixedSplitTenders ? Math.round(cashTenderGrossCents * refundRatio) : (channel === 'cash' ? effectiveGrossCents : 0),
    cardCollectedCents: hasMixedSplitTenders ? Math.round(cardTenderGrossCents * refundRatio) : (channel === 'cards' ? effectiveGrossCents : 0),
    grossTotal: grossCents / 100,
    grossTotalCents: grossCents,
    refundedAmount: refundCents / 100,
    refundedAmountCents: refundCents,
    effectiveGross: effectiveGrossCents / 100,
    effectiveGrossCents,
    subtotal: subtotalCents / 100,
    subtotalCents,
    tax: taxCents / 100,
    taxCents,
    discount: discountCents / 100,
    discountCents,
    tip: tipCents / 100,
    tipCents,
    commissionRate,
    commissionRatePercent: Math.round(commissionRate * 100),
    commission: commissionCents / 100,
    commissionCents,
    processingFee: processingFeeCents / 100,
    processingFeeCents,
    realNetPayout: realNetCents / 100,
    realNetPayoutCents: realNetCents
  };
}

module.exports = {
  LA_COUNTY_TAX_RATE,
  DELIVERY_COMMISSION_RATE,
  PICKUP_COMMISSION_RATE,
  SQUARE_CARD_PERCENT,
  SQUARE_CARD_FIXED_CENTS,
  normalizeChannel,
  normalizeFulfillmentType,
  calculateOrderFinancials
};
