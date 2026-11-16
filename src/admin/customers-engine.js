/**
 * Bigi Awasaana — Customers & Loyalty CRM V2 Engine
 * Pure, tested domain logic for customer profiles, card tap aggregation,
 * tier calculation, and segregation of walk-in trailer register orders.
 */

/**
 * Normalizes phone numbers to standard 11-digit format (1XXXXXXXXXX).
 * Returns empty string if invalid or fewer than 10 digits.
 * @param {string|number} phone
 * @returns {string}
 */
export function normalizePhone(phone) {
  if (!phone || (typeof phone !== 'string' && typeof phone !== 'number')) {
    return '';
  }
  const digits = String(phone).replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) {
    return digits;
  }
  if (digits.length === 10) {
    return `1${digits}`;
  }
  // International or invalid numbers under 10 digits
  return digits.length >= 10 ? digits : '';
}

/**
 * Formats normalized phone number into readable format (e.g. (818) 555-0199).
 * @param {string|number} phone
 * @returns {string}
 */
export function formatPhoneNumber(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) {
    const area = digits.slice(1, 4);
    const mid = digits.slice(4, 7);
    const last = digits.slice(7, 11);
    return `(${area}) ${mid}-${last}`;
  }
  if (digits.length === 10) {
    const area = digits.slice(0, 3);
    const mid = digits.slice(3, 6);
    const last = digits.slice(6, 10);
    return `(${area}) ${mid}-${last}`;
  }
  return phone ? String(phone) : 'No phone';
}

/**
 * Checks if a phone or customer name represents an anonymous walk-in order.
 * @param {string} phone
 * @param {string} name
 * @returns {boolean}
 */
export function isAnonymousCustomer(phone, name = '') {
  const cleanName = String(name || '').trim().toLowerCase();
  const cleanPhone = String(phone || '').trim().toLowerCase();
  
  if (['unknown', 'guest', 'none', 'n/a', 'walk-in', 'walkin', 'pos', 'cash', 'in-person tap', 'valued guest'].includes(cleanName) ||
      cleanName.startsWith('guest') ||
      cleanName.startsWith('walk-in') ||
      cleanName.startsWith('walkin')) {
    return true;
  }

  if (['unknown', 'guest', 'none', 'n/a', 'walk-in', 'walkin', 'pos', 'cash'].includes(cleanPhone)) {
    return true;
  }

  const normPhone = normalizePhone(phone);
  if (!normPhone || normPhone.length < 10) return true;
  
  return false;
}

/**
 * Extracts card brand and last 4 digits from an order or its tenders.
 * @param {Object} order
 * @returns {{ brand: string, last4: string, hasCard: boolean, cardKey: string, cardLabel: string }}
 */
export function extractCardDetails(order) {
  if (!order || typeof order !== 'object') {
    return { brand: '', last4: '', hasCard: false, cardKey: '', cardLabel: '' };
  }

  let brand = (order.cardBrand || '').trim();
  let last4 = String(order.cardLast4 || '').trim();

  if (!brand || !last4) {
    const tenders = Array.isArray(order.tenders) ? order.tenders : [];
    for (const t of tenders) {
      if (!t) continue;
      const card = t.cardDetails?.card || t.card_details?.card || t.card;
      if (card) {
        brand = brand || card.cardBrand || card.card_brand || card.brand || '';
        last4 = last4 || card.last4 || card.last_4 || '';
      }
    }
  }

  const cleanBrand = brand ? brand.toUpperCase() : '';
  const cleanLast4 = last4.replace(/\D/g, '').slice(-4);
  const hasCard = Boolean(cleanBrand && cleanLast4.length === 4);
  const cardKey = hasCard ? `card_${cleanBrand}_${cleanLast4}` : '';
  const cardLabel = hasCard ? `${cleanBrand} •••• ${cleanLast4}` : '';

  return {
    brand: cleanBrand,
    last4: cleanLast4,
    hasCard,
    cardKey,
    cardLabel
  };
}

/**
 * Determines customer loyalty tier from lifetime spend.
 * @param {number} totalSpent
 * @param {{ silver?: number, gold?: number }} tiers
 * @returns {'Gold'|'Silver'|'Bronze'}
 */
export function calculateTier(totalSpent, tiers = { silver: 100, gold: 300 }) {
  const spent = typeof totalSpent === 'number' && !isNaN(totalSpent) ? totalSpent : 0;
  const goldThreshold = tiers.gold || 300;
  const silverThreshold = tiers.silver || 100;

  if (spent >= goldThreshold) return 'Gold';
  if (spent >= silverThreshold) return 'Silver';
  return 'Bronze';
}

/**
 * Returns brand accent color for a tier badge.
 * @param {'Gold'|'Silver'|'Bronze'} tier
 * @returns {string}
 */
export function getTierColor(tier) {
  if (tier === 'Gold') return '#eab308'; // Amber/Gold
  if (tier === 'Silver') return '#94a3b8'; // Slate/Silver
  return '#cd7f32'; // Bronze
}

/**
 * Formats recency in days or readable text.
 * @param {Date|null} lastVisitDate
 * @returns {{ label: string, color: string, daysAgo: number|null, isAtRisk: boolean }}
 */
export function formatVisitRecency(lastVisitDate) {
  if (!lastVisitDate) {
    return { label: 'Never', color: 'var(--text-muted, #71717a)', daysAgo: null, isAtRisk: false };
  }
  const date = lastVisitDate instanceof Date ? lastVisitDate : new Date(lastVisitDate);
  if (isNaN(date.getTime())) {
    return { label: 'Unknown', color: 'var(--text-muted, #71717a)', daysAgo: null, isAtRisk: false };
  }

  const diffMs = Date.now() - date.getTime();
  const daysAgo = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));

  if (daysAgo === 0) {
    return { label: 'Today', color: '#10b981', daysAgo: 0, isAtRisk: false };
  }
  if (daysAgo === 1) {
    return { label: 'Yesterday', color: '#10b981', daysAgo: 1, isAtRisk: false };
  }
  if (daysAgo <= 14) {
    return { label: `${daysAgo}d ago`, color: '#10b981', daysAgo, isAtRisk: false };
  }
  if (daysAgo <= 30) {
    return { label: `${daysAgo}d ago`, color: '#f59e0b', daysAgo, isAtRisk: false };
  }
  return { label: `${daysAgo}d ago (At Risk)`, color: '#ef4444', daysAgo, isAtRisk: true };
}

/**
 * Core processor for orders and Firestore customer records.
 * Segregates real registered VIPs from anonymous card taps and walk-in orders.
 * 
 * @param {Object} params
 * @param {Array} params.orders - Array of all normalized order objects
 * @param {Array} params.firestoreCustomers - Array of customer docs from Firestore 'customers' collection
 * @param {Object} params.tiers - Tier thresholds { silver: 100, gold: 300 }
 * @returns {Object} Segregated data structures and pulse metrics
 */
export function processCustomersAndOrders({ orders = [], firestoreCustomers = [], tiers = { silver: 100, gold: 300 } }) {
  const registeredMap = {};
  const cardTapMap = {};
  const guestTapOrders = [];

  let walkInTotalVolume = 0;
  let walkInOrdersCount = 0;
  let guestLastVisit = null;

  // 1. Pre-seed registered map with Firestore customer collection documents
  (firestoreCustomers || []).forEach(doc => {
    const rawPhone = doc.phone || doc.id || '';
    const rawName = (doc.name || '').trim();
    if (isAnonymousCustomer(rawPhone, rawName)) return;
    const normPhone = normalizePhone(rawPhone);
    if (!normPhone) return;

    const totalSpentCents = typeof doc.totalSpentCents === 'number' ? doc.totalSpentCents : 0;
    const spentFromDoc = totalSpentCents > 0 ? totalSpentCents / 100 : (doc.totalSpent || 0);

    let docLastOrder = null;
    if (doc.lastOrderAt) {
      docLastOrder = doc.lastOrderAt?.toDate ? doc.lastOrderAt.toDate() : new Date(doc.lastOrderAt);
    }

    registeredMap[normPhone] = {
      id: normPhone,
      phone: normPhone,
      displayPhone: formatPhoneNumber(normPhone),
      name: doc.name || '',
      email: doc.email || '',
      totalSpent: spentFromDoc,
      totalOrders: doc.totalOrders || 0,
      loyaltyPoints: typeof doc.loyaltyPoints === 'number' ? doc.loyaltyPoints : Math.floor(spentFromDoc),
      lastVisit: docLastOrder,
      notes: doc.notes || '',
      tier: doc.tier || calculateTier(spentFromDoc, tiers),
      isRegisteredLoyalty: true,
      hasPin: Boolean(doc.pinHash || doc.pin),
      source: 'firestore_registered',
      orders: []
    };
  });

  // 2. Iterate through orders and associate with VIPs, Card Taps, or Guest Tap Stream
  orders.forEach(order => {
    const rawPhone = order.customerPhone || '';
    const custName = (order.customerName || '').trim();
    const isAnon = isAnonymousCustomer(rawPhone, custName);
    const normPhone = isAnon ? '' : normalizePhone(rawPhone);
    const hasValidPhone = Boolean(normPhone && normPhone.length >= 10);

    const orderDate = order.date instanceof Date ? order.date : (order.createdAt?.toDate ? order.createdAt.toDate() : new Date(order.createdAt || Date.now()));
    const rawTotal = typeof order.total === 'number' ? order.total : (parseFloat(order.total) || 0);
    const refund = typeof order.refundedAmount === 'number' ? order.refundedAmount : (parseFloat(order.refundedAmount) || 0);
    const netSpent = Math.max(0, rawTotal - refund);
    const isCompleted = order.status === 'completed' || order.status === 'partially_refunded';

    const card = extractCardDetails(order);

    if (hasValidPhone) {
      // ── REGISTERED VIP STREAM ──
      if (!registeredMap[normPhone]) {
        registeredMap[normPhone] = {
          id: normPhone,
          phone: normPhone,
          displayPhone: formatPhoneNumber(normPhone),
          name: custName,
          email: (order.customerEmail || '').trim().toLowerCase(),
          totalSpent: 0,
          totalOrders: 0,
          loyaltyPoints: 0,
          lastVisit: null,
          notes: '',
          tier: 'Bronze',
          isRegisteredLoyalty: false,
          hasPin: false,
          source: 'order_history',
          orders: []
        };
      }

      const vip = registeredMap[normPhone];
      if (!vip.name && custName) vip.name = custName;
      if (!vip.email && order.customerEmail) vip.email = order.customerEmail.trim().toLowerCase();

      vip.orders.push(order);

      if (isCompleted) {
        vip.totalSpent += netSpent;
        vip.totalOrders += 1;
        // 1 point per $1 spent if not pre-seeded from Firestore
        if (!vip.isRegisteredLoyalty) {
          vip.loyaltyPoints += Math.floor(netSpent);
        }
        if (!vip.lastVisit || orderDate > vip.lastVisit) {
          vip.lastVisit = orderDate;
        }
      }
    } else if (card.hasCard) {
      // ── CARD TAP REGULARS STREAM ──
      // In-person repeat cardholder without phone number entered yet
      const key = card.cardKey;
      if (!cardTapMap[key]) {
        cardTapMap[key] = {
          id: key,
          cardKey: key,
          name: custName || `Cardholder (${card.cardLabel})`,
          brand: card.brand,
          last4: card.last4,
          cardLabel: card.cardLabel,
          phone: '',
          displayPhone: card.cardLabel,
          totalSpent: 0,
          totalOrders: 0,
          loyaltyPoints: 0,
          lastVisit: null,
          type: 'card_tap',
          orders: []
        };
      }

      const cardProfile = cardTapMap[key];
      if (custName && cardProfile.name.startsWith('Cardholder')) {
        cardProfile.name = `${custName} (${card.cardLabel})`;
      }
      cardProfile.orders.push(order);

      if (isCompleted) {
        cardProfile.totalSpent += netSpent;
        cardProfile.totalOrders += 1;
        if (!cardProfile.lastVisit || orderDate > cardProfile.lastVisit) {
          cardProfile.lastVisit = orderDate;
        }
      }

      // Also record in walk-in totals for global revenue reconciliation
      walkInTotalVolume += netSpent;
      walkInOrdersCount += 1;
      if (!guestLastVisit || orderDate > guestLastVisit) {
        guestLastVisit = orderDate;
      }
      guestTapOrders.push({
        id: order.id,
        orderId: order.id,
        date: orderDate,
        total: rawTotal,
        netSpent,
        status: order.status || 'completed',
        cardLabel: card.cardLabel,
        channel: order.channel || 'cards',
        customerName: custName || 'Walk-in Guest',
        items: Array.isArray(order.items) ? order.items : [],
        rawOrder: order
      });
    } else {
      // ── ANONYMOUS GUEST TAP STREAM (Cash, Walk-in, Masked Delivery) ──
      if (isCompleted) {
        walkInTotalVolume += netSpent;
        walkInOrdersCount += 1;
        if (!guestLastVisit || orderDate > guestLastVisit) {
          guestLastVisit = orderDate;
        }
      }
      guestTapOrders.push({
        id: order.id,
        orderId: order.id,
        date: orderDate,
        total: rawTotal,
        netSpent,
        status: order.status || 'completed',
        cardLabel: order.channel === 'cash' ? 'Cash' : 'Anonymous Tap',
        channel: order.channel || 'cards',
        customerName: custName || 'Walk-in Guest',
        items: Array.isArray(order.items) ? order.items : [],
        rawOrder: order
      });
    }
  });

  // 3. Finalize Registered VIPs: calculate final tiers and sort by LTV
  const registeredCustomers = Object.values(registeredMap)
    .filter(vip => !isAnonymousCustomer(vip.phone, vip.name))
    .map(vip => {
    vip.tier = calculateTier(vip.totalSpent, tiers);
    vip.recency = formatVisitRecency(vip.lastVisit);
    // Sort customer orders descending by date
    vip.orders.sort((a, b) => {
      const dateA = a.date instanceof Date ? a.date : new Date(a.date || 0);
      const dateB = b.date instanceof Date ? b.date : new Date(b.date || 0);
      return dateB - dateA;
    });
    return vip;
  }).sort((a, b) => b.totalSpent - a.totalSpent);

  // 4. Finalize Card Tap Regulars: sort by total spend
  const cardTapCustomers = Object.values(cardTapMap).map(cp => {
    cp.recency = formatVisitRecency(cp.lastVisit);
    cp.tier = calculateTier(cp.totalSpent, tiers);
    cp.orders.sort((a, b) => {
      const dateA = a.date instanceof Date ? a.date : new Date(a.date || 0);
      const dateB = b.date instanceof Date ? b.date : new Date(b.date || 0);
      return dateB - dateA;
    });
    return cp;
  }).sort((a, b) => b.totalSpent - a.totalSpent);

  // Sort guest tap orders most recent first
  guestTapOrders.sort((a, b) => b.date - a.date);

  // 5. Compute Executive Pulse Metrics
  const totalVipCount = registeredCustomers.length;
  const vipTotalRevenue = registeredCustomers.reduce((sum, c) => sum + c.totalSpent, 0);
  const avgVipLtv = totalVipCount > 0 ? (vipTotalRevenue / totalVipCount) : 0;
  const totalPointsBalance = registeredCustomers.reduce((sum, c) => sum + (c.loyaltyPoints || 0), 0);

  const goldCount = registeredCustomers.filter(c => c.tier === 'Gold').length;
  const silverCount = registeredCustomers.filter(c => c.tier === 'Silver').length;
  const bronzeCount = registeredCustomers.filter(c => c.tier === 'Bronze').length;

  const cardRegularsCount = cardTapCustomers.length;
  const cardRegularsRevenue = cardTapCustomers.reduce((sum, c) => sum + c.totalSpent, 0);

  const guestAvgTicket = walkInOrdersCount > 0 ? (walkInTotalVolume / walkInOrdersCount) : 0;

  return {
    registeredCustomers,
    cardTapCustomers,
    guestTapOrders,
    guestTapSummary: {
      totalOrders: walkInOrdersCount,
      totalSpent: walkInTotalVolume,
      avgTicket: guestAvgTicket,
      lastVisit: guestLastVisit
    },
    pulseMetrics: {
      totalVipCount,
      vipTotalRevenue,
      avgVipLtv,
      totalPointsBalance,
      goldCount,
      silverCount,
      bronzeCount,
      cardRegularsCount,
      cardRegularsRevenue,
      walkInOrdersCount,
      walkInTotalVolume,
      guestAvgTicket
    }
  };
}

/**
 * Filter and sort customers for view rendering.
 * @param {Array} list
 * @param {Object} options
 * @returns {Array}
 */
export function filterAndSortCustomers(list = [], { term = '', tier = 'all', sortBy = 'spent_desc' } = {}) {
  const cleanTerm = (term || '').trim().toLowerCase();

  return list
    .filter(c => {
      if (!cleanTerm) return true;
      const name = (c.name || '').toLowerCase();
      const phone = (c.phone || '').toLowerCase();
      const displayPhone = (c.displayPhone || '').toLowerCase();
      const email = (c.email || '').toLowerCase();
      const cardLabel = (c.cardLabel || '').toLowerCase();
      return name.includes(cleanTerm) || phone.includes(cleanTerm) || displayPhone.includes(cleanTerm) || email.includes(cleanTerm) || cardLabel.includes(cleanTerm);
    })
    .filter(c => {
      if (tier === 'all') return true;
      return (c.tier || '').toLowerCase() === tier.toLowerCase();
    })
    .sort((a, b) => {
      if (sortBy === 'spent_desc') return b.totalSpent - a.totalSpent;
      if (sortBy === 'spent_asc') return a.totalSpent - b.totalSpent;
      if (sortBy === 'orders_desc') return b.totalOrders - a.totalOrders;
      if (sortBy === 'points_desc') return (b.loyaltyPoints || 0) - (a.loyaltyPoints || 0);
      if (sortBy === 'recent') {
        const timeA = a.lastVisit ? new Date(a.lastVisit).getTime() : 0;
        const timeB = b.lastVisit ? new Date(b.lastVisit).getTime() : 0;
        return timeB - timeA;
      }
      if (sortBy === 'name') return (a.name || '').localeCompare(b.name || '');
      return 0;
    });
}
