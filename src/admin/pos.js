
if (typeof window === 'undefined') {
  globalThis.window = globalThis;
}
if (typeof window !== 'undefined') {
  window.showPosToast = (msg, isError = false) => {
    if (typeof window.showToast === 'function') {
      window.showToast(msg, isError);
    } else {
      console.log(`[POS Toast] ${msg}`);
    }
  };
}
/**
 * BIGI AWASAANA — POINT OF SALE (POS) FOUNDATION & ENGINE
 * Phase 1: High-Performance Touchscreen Register Interface for ChromeOS
 * 
 * Strict Modern Flat SaaS UI • No Box Shadows • No Emojis
 * Verified 100% Zabiha Halal & Reseda, CA Menu Catalog
 * 
 * Authoritative Sales Tax: 10.25% (matching functions/shared.js & main.js)
 * Safe Versioned Catalog: Verified offline cache with staleness checks & initial sync gate
 * Persistent Held Orders: LocalStorage draft storage with UUIDs and 24h auto-pruning
 */

import { db, getPosDeviceApiBase, currentProjectId } from '../firebase.js';
import { collection, getDocs, onSnapshot, doc, updateDoc, query, where, orderBy, limit } from 'firebase/firestore';

export function escapeHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function isPosProductionLocked() {
  if (typeof window !== 'undefined' && window.POS_FIREBASE_PROJECT_ID) {
    return window.POS_FIREBASE_PROJECT_ID === 'bigi-awasaana-7b3ce';
  }
  return currentProjectId === 'bigi-awasaana-7b3ce';
}

// Authoritative Default Sales Tax Rate (10.25% Los Angeles County / Reseda)
export const DEFAULT_TAX_RATE = 0.1025;
export const POS_CATALOG_CACHE_KEY = 'bigi_pos_cached_catalog_v1';
export const POS_HELD_DRAFTS_KEY = 'bigi_pos_held_drafts_v1';
export const POS_MAX_CATALOG_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours max catalog freshness

// Catalog Reference (Used strictly for initial cloud seeding / testing, NOT for silent offline fallback)
export const POS_SEED_CATALOG = [
  {
    id: "2YsE0bWoYyJyrMvHQZ5v",
    name: "Bigi's Kobideh Kabob Skewer",
    category: "Charcoal Kabobs",
    price: 19.99,
    img: "/m-img/1787957249457_BigiAwasaana_KobidehKabob.webp",
    desc: "A charcoal-grilled ground beef kabob skewer served over rice or bread with fresh salad.",
    hasModifiers: true,
    modifiers: [
      { name: "Choice of Base", required: true, options: [{ name: "Basmati Rice", price: 0 }, { name: "Fresh Afghan Naan", price: 0 }] },
      { name: "Spice Level", required: true, options: [{ name: "Mild", price: 0 }, { name: "Medium", price: 0 }, { name: "Hot", price: 0 }] },
      { name: "Add-Ons", required: false, multi: true, options: [{ name: "Extra Chutney", price: 0.75 }, { name: "Extra Grilled Tomato", price: 1.50 }] }
    ]
  },
  {
    id: "HasuTY0MWin3nn5IkZcb",
    name: "Bigi's Chicken Tikka Kabob Plate",
    category: "Charcoal Kabobs",
    price: 17.99,
    img: "/m-img/1790463609278_BigiAwasaana_ChickenTikaKabob.webp",
    desc: "Chunks of marinated chicken breast bathed in yogurt, ginger, garlic, and proprietary Afghan spices.",
    hasModifiers: true,
    modifiers: [
      { name: "Choice of Base", required: true, options: [{ name: "Basmati Rice", price: 0 }, { name: "Fresh Afghan Naan", price: 0 }] },
      { name: "Spice Level", required: true, options: [{ name: "Mild", price: 0 }, { name: "Medium", price: 0 }, { name: "Hot", price: 0 }] }
    ]
  },
  {
    id: "yfIiD4H87iuPMpR9zdoN",
    name: "Bigi's Tikka Kabab Plate",
    category: "Charcoal Kabobs",
    price: 19.99,
    img: "/m-img/1789064755515_BigiAwasaana_BeefTikaKabob.webp",
    desc: "Tender chunks of marinated Zabiha Halal beef charcoal-grilled over live hardwood embers.",
    hasModifiers: true,
    modifiers: [
      { name: "Choice of Base", required: true, options: [{ name: "Basmati Rice", price: 0 }, { name: "Fresh Afghan Naan", price: 0 }] }
    ]
  },
  {
    id: "XvAjowz3KjiWQopaHAvb",
    name: "Bigi's Chapli Kabob",
    category: "Charcoal Kabobs",
    price: 17.99,
    img: "/m-img/1791950307107_1000004875.webp",
    desc: "A wide, flat Pashtun patty of seasoned ground beef with tomatoes, onions, coriander, and green chili.",
    hasModifiers: true,
    modifiers: [
      { name: "Choice of Base", required: true, options: [{ name: "Basmati Rice", price: 0 }, { name: "Fresh Afghan Naan", price: 0 }] }
    ]
  },
  {
    id: "PgKqdCkeN8gwklvL4rlR",
    name: "Bigi's Cheese Kabob Stick",
    category: "Charcoal Kabobs",
    price: 10.99,
    img: "/m-img/1791950199331_1000004877.webp",
    desc: "Charcoal-grilled kabob skewer wrapped in a sizzling layer of melted cheese."
  },
  {
    id: "cv7CVaf8ZPl3RX31F8Vb",
    name: "Bigi's Qabuli Palau Lamb Shank",
    category: "Traditional Afghan Plates",
    price: 19.99,
    img: "/m-img/1788493414501_BigiAwasaana_QabuliPalau.webp",
    desc: "Tender lamb shank slow-braised under spiced sella basmati rice, crowned with caramelized carrots and raisins."
  },
  {
    id: "sB2T62F4PX8EreJq9Q4a",
    name: "Bigi's Beef Gyro Rice Bowl",
    category: "Traditional Afghan Plates",
    price: 14.99,
    img: "/m-img/1790468044644_BigiAwasaana_BeefGyroPlate.webp",
    desc: "Grilled beef gyro carved over fragrant basmati rice with crisp side salad and house sauces."
  },
  {
    id: "2lCvDYF1DilvP1caQjoL",
    name: "Bigi's Chicken Gyro Rice Bowl",
    category: "Traditional Afghan Plates",
    price: 12.99,
    img: "/m-img/1790390079047_BigiAwasaana_ChickenGyroPlate.webp",
    desc: "Grilled chicken gyro carved over fragrant basmati rice, finished with a side salad and house sauces."
  },
  {
    id: "63S1WsuVjtkMfaLnYzIq",
    name: "Bigi's Smash Burger",
    category: "Burgers & Sandwiches",
    price: 13.00,
    img: "/m-img/1786154168119_1000063335.webp",
    desc: "A 100% Zabiha Halal beef patty smashed thin on a 450° griddle with crispy lacey edges and melted cheese.",
    hasModifiers: true,
    modifiers: [
      { name: "Patty Count", required: true, options: [{ name: "Single Patty", price: 0 }, { name: "Double Patty", price: 3.50 }] },
      { name: "Fries Combo", required: false, options: [{ name: "Add Fries & Drink", price: 4.99 }] }
    ]
  },
  {
    id: "NZJHy1ZIBfgYH47oC2Wz",
    name: "Bigi's Silk Road Wrap AKA Afghan Burger",
    category: "Burgers & Sandwiches",
    price: 9.99,
    img: "/m-img/1790390925304_BigiAwasaana_AfganiBargar.webp",
    desc: "A loaded lavash wrap stuffed with charcoal-grilled kabobs, crispy french fries, fresh veggies, and house sauces."
  },
  {
    id: "JbIeZPCUejQkuz5QAYnz",
    name: "Bigi's Beef Shawarma Wrap",
    category: "Wraps & Rolls",
    price: 14.99,
    img: "/m-img/1788494404914_ChatGPT-Image-Sep-3--2026--08_48_25-PM.webp",
    desc: "Marinated beef thigh slow-stacked and carved, wrapped in warm flatbread with garlic toum and pickles."
  },
  {
    id: "gaN3Y2lOV6eHPYhC3Anb",
    name: "Bigi's Chicken Shawarma Wrap",
    category: "Wraps & Rolls",
    price: 11.99,
    img: "/m-img/1788494143573_BigiAwasaana_BigisShawarmaWrap.webp",
    desc: "Marinated chicken thigh slow-stacked and carved, wrapped in warm flatbread with garlic toum and herbs."
  },
  {
    id: "BNoJY3IGYgUxeLkdrMna",
    name: "Bigi's Bolani",
    category: "Street Bites & Sides",
    price: 7.99,
    img: "/m-img/1788493142188_BigiAwasaana_BolaniPotato.webp",
    desc: "Crisp pan-seared Afghan flatbread stuffed with spiced potatoes, scallions, and herbs."
  },
  {
    id: "FEMCaQpZlF1Tm0Q63TBz",
    name: "Bigi's Chicken Samosa",
    category: "Street Bites & Sides",
    price: 2.99,
    img: "/m-img/1788130453606_BigiAwasaana_BigChickenSamosa.webp",
    desc: "Golden crispy pastry filled with seasoned minced chicken, onions, cilantro, and warm Afghan spices."
  },
  {
    id: "VbCgaDPsaZODs7u68uOK",
    name: "Bigi's Veg Samosa",
    category: "Street Bites & Sides",
    price: 1.99,
    img: "/m-img/1786152891068_1000063326.webp",
    desc: "Crispy fried pastry pocket stuffed with spiced potatoes and sweet green peas."
  },
  {
    id: "DOPmbJJnWGQdJXE38jTO",
    name: "Bigi's Chicken Soup",
    category: "Street Bites & Sides",
    price: 6.99,
    img: "/m-img/1788493169048_BigiAwasaana_ChickenSoup.webp",
    desc: "Deeply flavored Afghan chicken broth with tender pulled chicken, aromatic vegetables, and house spices."
  },
  {
    id: "O2EisQzW3PeTikdmr96N",
    name: "Bigi's Firni",
    category: "Desserts & Beverages",
    price: 3.99,
    img: "/m-img/1788130417913_BigiAwasaana_Firmi.webp",
    desc: "Silky chilled Afghan milk pudding set with ground rice, rosewater, cardamom, and pistachios."
  },
  {
    id: "kXWoq1hkNx4azjZcuuf0",
    name: "Bigi's Doogh",
    category: "Desserts & Beverages",
    price: 4.99,
    img: "/m-img/1790103676733_BigiAwasaana_YougurtDrinkDogh.webp",
    desc: "Chilled lightly sparkling Afghan yogurt drink seasoned with dried wild mint, cucumber, and sea salt."
  },
  {
    id: "dK5c0LLrWSIspnaykCGo",
    name: "Milk Tea - Chai",
    category: "Desserts & Beverages",
    price: 2.49,
    img: "/m-img/1790103595926_BigiAwasaana_KadhakChai_2880x2304.webp",
    desc: "Freshly brewed loose-leaf black tea slow-simmered with whole milk and green cardamom."
  },
  {
    id: "umtvEZ6d98Rb4K0conY1",
    name: "Soft Drinks",
    category: "Desserts & Beverages",
    price: 2.45,
    img: "/m-img/1788130024385_101757-middle.webp",
    desc: "Chilled selection of canned sodas (Coke, Diet Coke, Sprite, Fanta)."
  },
  {
    id: "9LXen2r7xbZMFFk9MVxG",
    name: "Bottled Water",
    category: "Desserts & Beverages",
    price: 0.99,
    img: "/m-img/bottled-water.webp",
    desc: "Pure chilled spring water."
  }
];
export const POS_DEFAULT_MENU = POS_SEED_CATALOG;

// ─── STATE STORES ──────────────────────────────────────────────────────────
export const posState = {
  activeCategory: 'ALL',
  searchQuery: '',
  catalog: [], // Initialized as empty — never populated with unsafe static fallback
  catalogMeta: {
    status: 'uninitialized', // 'uninitialized' | 'synced' | 'cached_valid' | 'stale' | 'sync_required'
    lastSyncTimestamp: null,
    lastSyncIso: null,
    itemCount: 0,
    source: null
  },
  cart: {
    lines: [],
    orderType: 'walk_in', // 'walk_in' | 'pickup' | 'phone' | 'delivery' | 'scheduled' | 'catering'
    scheduledTime: null,
    customerName: '',
    customerPhone: '',
    notes: '',
    discountPercent: 0,
    discountAmount: 0,
    tipPercent: 0,        // 0, 10, 15, 20
    customTip: 0,         // custom dollar tip
    activeDraftId: null
  },
  device: {
    id: 'reg_chromebook_01',
    name: 'Register 1 — Front Counter (Chromebook)',
    station: 'Front Counter',
    cashierName: 'Manager / Cashier'
  },
  customerDisplay: {
    status: 'IDLE',
    isPixelConnected: false,
    deviceId: 'pixel8a_terminal_01',
    tipAmount: 0.0,
    finalTotal: 0.0
  },
  pairedCustomerDeviceId: 'pixel8a_terminal_01',
  activeCheckoutSessionId: null,
  activeCheckoutSession: null,
  heldOrders: [],
  cloudDrafts: [],
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  taxRate: DEFAULT_TAX_RATE
};

// ─── PURE CALCULATION FUNCTIONS (Integer-Cent Math Matching Backend) ────────
export function calculatePosFinancials(cart, taxRate = DEFAULT_TAX_RATE) {
  // Pre-tax subtotal of all items in integer cents
  const baseSubtotal = cart.lines.reduce((acc, line) => {
    return acc + (Number(line.price) * Number(line.quantity));
  }, 0);
  const baseSubtotalCents = Math.round(baseSubtotal * 100);

  // Discount calculation
  let discountCents = 0;
  if (cart.discountPercent > 0) {
    discountCents = Math.round(baseSubtotalCents * (cart.discountPercent / 100));
  } else if (cart.discountAmount > 0) {
    discountCents = Math.min(baseSubtotalCents, Math.round(Number(cart.discountAmount) * 100));
  }
  const discountedSubtotalCents = Math.max(0, baseSubtotalCents - discountCents);

  // Authoritative server-side tax calculation (integer cents matching functions/payments.js)
  const salesTaxCents = Math.round(discountedSubtotalCents * taxRate);

  // Tip Calculation: strictly on PRE-TAX discounted subtotal
  let tipCents = 0;
  if (cart.customTip && Number(cart.customTip) > 0) {
    tipCents = Math.round(Number(cart.customTip) * 100);
  } else if (cart.tipPercent && Number(cart.tipPercent) > 0) {
    tipCents = Math.round(discountedSubtotalCents * (Number(cart.tipPercent) / 100));
  }
  // Safe cap: $0 min, $100 max (10000 cents)
  tipCents = Math.max(0, Math.min(10000, tipCents));

  // Grand Total in integer cents
  const grandTotalCents = discountedSubtotalCents + salesTaxCents + tipCents;

  return {
    baseSubtotal: baseSubtotalCents / 100,
    discountTotal: discountCents / 100,
    discountedSubtotal: discountedSubtotalCents / 100,
    salesTax: salesTaxCents / 100,
    tipAmount: tipCents / 100,
    grandTotal: grandTotalCents / 100,
    baseSubtotalCents,
    discountCents,
    discountedSubtotalCents,
    salesTaxCents,
    tipCents,
    grandTotalCents
  };
}

// ─── INTERFACE INITIALIZATION & ROUTE BINDING ──────────────────────────────
export async function initPosInterface() {
  const container = typeof document !== 'undefined' ? document.getElementById('pos-view') : null;
  if (!container) return;

  loadPosDeviceSettings();
  loadPosHeldOrders();
  setupPosNetworkListeners();
  setupPosKeyboardShortcuts();

  // Production Lockdown & Environment Banner
  const isLocked = isPosProductionLocked();
  const prodBanner = document.getElementById('pos-production-lock-banner');
  if (prodBanner) {
    prodBanner.style.display = isLocked ? 'flex' : 'none';
  }
  const statusIndicator = document.getElementById('pos-status-indicator');
  if (statusIndicator) {
    if (isLocked) {
      statusIndicator.className = 'pos-status-indicator offline';
      statusIndicator.textContent = 'PAYMENTS LOCKED (PROD)';
    } else {
      statusIndicator.className = 'pos-status-indicator online';
      statusIndicator.textContent = 'ONLINE (STAGING)';
    }
  }

  await fetchPosCatalog();
  renderPosCategories();
  renderPosCatalog();
  renderPosOrderDetailsFields();
  renderPosCart();
  startPosOrdersSubscription();

  if (!isLocked) {
    await recoverActiveSessionFromServer();
    startPosCustomerDisplayPoller();
  }
}

// ─── UNIFIED WEBSITE & POS NORMALIZER ───────────────────────────────────────
export function normalizePosMenuItem(docId, d) {
  if (!d) return null;
  const channels = Array.isArray(d.channels) ? d.channels : ['pos', 'web', 'delivery'];
  if (d.channels && !channels.includes('pos')) return null;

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

  // SEO image URL conversion (rewrites cloud storage URLs to fast CDN /m-img paths)
  let imgUrl = d.img || d.image || d.imageUrl || '';
  if (imgUrl && typeof imgUrl === 'string' && imgUrl.includes('firebasestorage.googleapis.com') && imgUrl.includes('menu-images')) {
    const match = imgUrl.match(/menu-images%2F([^?&]+)/);
    if (match && match[1]) {
      imgUrl = `/m-img/${match[1]}?cb=2`;
    }
  }

  // Category normalization (Standardized title case for clean grouping)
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

  const isSoldOut = Boolean(d.soldOut || d.isSoldOut);

  return {
    id: docId,
    name: d.name || 'Unnamed Dish',
    category: normCategory,
    rawCategory: rawCategory,
    price: typeof d.price === 'number' ? d.price : (parseFloat(d.price) || 0),
    img: imgUrl,
    desc: d.description || d.desc || '',
    isSoldOut: isSoldOut,
    soldOut: isSoldOut,
    hasModifiers: Boolean(mods && mods.length > 0),
    modifiers: mods,
    variants: Array.isArray(d.variants) ? d.variants : [],
    addOns: Array.isArray(d.addOns) ? d.addOns : []
  };
}

// ─── VERSIONED CATALOG FETCH & CACHING (Zero Unsafe Static Fallback) ───────
let posMenuRealtimeUnsubscribe = null;

export function setupPosCatalogSubscription() {
  if (posMenuRealtimeUnsubscribe || !db) return;
  try {
    posMenuRealtimeUnsubscribe = onSnapshot(collection(db, 'menu'), (snap) => {
      if (snap.empty) {
        posState.catalog = [];
        posState.catalogMeta = { status: 'sync_required', itemCount: 0, source: 'firestore_empty' };
        renderPosCategories();
        renderPosCatalog();
        return;
      }
      const liveItems = [];
      snap.forEach(docSnap => {
        const item = normalizePosMenuItem(docSnap.id, docSnap.data());
        if (item) liveItems.push(item);
      });
      if (liveItems.length > 0) {
        posState.catalog = liveItems;
        const cachePayload = {
          version: 2,
          lastSyncTimestamp: Date.now(),
          lastSyncIso: new Date().toISOString(),
          itemCount: liveItems.length,
          items: liveItems
        };
        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(POS_CATALOG_CACHE_KEY, JSON.stringify(cachePayload));
          }
        } catch (e) {}
        posState.catalogMeta = {
          status: 'synced',
          lastSyncTimestamp: cachePayload.lastSyncTimestamp,
          lastSyncIso: cachePayload.lastSyncIso,
          itemCount: liveItems.length,
          source: 'firestore_realtime'
        };
        updatePosOfflineBanner();
        renderPosCategories();
        renderPosCatalog();
      }
    }, (err) => {
      console.warn('[POS] Real-time menu subscription error:', err.message);
    });
  } catch (err) {
    console.warn('[POS] Error starting menu subscription:', err.message);
  }
}

export async function fetchPosCatalog() {
  setupPosCatalogSubscription();
  try {
    if (db) {
      const snap = await getDocs(collection(db, 'menu'));
      if (!snap.empty) {
        const liveItems = [];
        snap.forEach(docSnap => {
          const item = normalizePosMenuItem(docSnap.id, docSnap.data());
          if (item) liveItems.push(item);
        });

        if (liveItems.length > 0) {
          posState.catalog = liveItems;
          const cachePayload = {
            version: 2,
            lastSyncTimestamp: Date.now(),
            lastSyncIso: new Date().toISOString(),
            itemCount: liveItems.length,
            items: liveItems
          };
          try {
            if (typeof localStorage !== 'undefined') {
              localStorage.setItem(POS_CATALOG_CACHE_KEY, JSON.stringify(cachePayload));
            }
          } catch (e) {}

          posState.catalogMeta = {
            status: 'synced',
            lastSyncTimestamp: cachePayload.lastSyncTimestamp,
            lastSyncIso: cachePayload.lastSyncIso,
            itemCount: liveItems.length,
            source: 'firestore'
          };
          updatePosOfflineBanner();
          return;
        }
      }
    }
  } catch (err) {
    console.warn('[POS] Failed to fetch live Firestore menu, inspecting local verified cache:', err.message);
  }

  // Fallback to local verified synchronized cache
  let cached = null;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(POS_CATALOG_CACHE_KEY);
      if (raw) cached = JSON.parse(raw);
    }
  } catch (e) {}

  if (!cached || !cached.items || cached.items.length === 0) {
    // Unsafe static fallback is ELIMINATED.
    // Register is blocked from placing orders until it completes initial sync.
    posState.catalog = [];
    posState.catalogMeta = {
      status: 'sync_required',
      lastSyncTimestamp: null,
      lastSyncIso: null,
      itemCount: 0,
      source: 'none'
    };
  } else {
    const ageMs = Date.now() - (cached.lastSyncTimestamp || 0);
    const isStale = ageMs > POS_MAX_CATALOG_AGE_MS;
    posState.catalog = cached.items;
    posState.catalogMeta = {
      status: isStale ? 'stale' : 'cached_valid',
      lastSyncTimestamp: cached.lastSyncTimestamp,
      lastSyncIso: cached.lastSyncIso,
      itemCount: cached.items.length,
      source: 'localStorage_cache'
    };
  }
  updatePosOfflineBanner();
}

// ─── RENDERING: CATEGORIES ─────────────────────────────────────────────────
export function renderPosCategories() {
  if (typeof document === 'undefined') return;
  const bar = document.getElementById('pos-category-bar');
  if (!bar) return;

  if (posState.catalog.length === 0) {
    bar.innerHTML = '';
    return;
  }

  const uniqueCats = ['ALL', ...new Set(posState.catalog.map(i => i.category || 'Other'))];

  bar.innerHTML = uniqueCats.map(cat => {
    const isActive = posState.activeCategory === cat ? 'active' : '';
    const label = cat === 'ALL' ? 'All Items' : cat;
    return `
      <button type="button" class="pos-cat-pill ${isActive}" data-cat="${escapeHtml(cat)}" onclick="window.selectPosCategory(this.getAttribute('data-cat'))">
        ${escapeHtml(label)}
      </button>
    `;
  }).join('');
}

export function selectPosCategory(cat) {
  posState.activeCategory = cat;
  renderPosCategories();
  renderPosCatalog();
}

// ─── RENDERING: PRODUCT GRID ───────────────────────────────────────────────
export function handlePosImgError(img) {
  if (!img) return;
  img.onerror = null;
  if (img.parentElement) {
    img.parentElement.innerHTML = '<div class="pos-card-noimg">Halal Grill</div>';
  }
}
window.handlePosImgError = handlePosImgError;

export function renderPosCatalog() {
  if (typeof document === 'undefined') return;
  const grid = document.getElementById('pos-product-grid');
  if (!grid) return;

  // Blocked Initial Sync Gate
  if (posState.catalogMeta.status === 'sync_required') {
    grid.innerHTML = `
      <div style="grid-column: 1 / -1; padding: 48px 24px; text-align: center; background: var(--surface-admin); border: 1px dashed var(--border-admin); border-radius: 2px;">
        <h3 style="color: #ef4444; font-size: 16px; font-weight: 800; margin: 0 0 8px 0; text-transform: uppercase;">
          INITIAL CATALOG SYNC REQUIRED
        </h3>
        <p style="color: var(--text-muted); font-size: 13px; max-width: 480px; margin: 0 auto 16px auto; line-height: 1.5;">
          This register has not synchronized its catalog with the cloud. To prevent ringing up outdated prices or unavailable items, order entry is locked until the register connects to the internet.
        </p>
        <button type="button" class="pos-btn pos-btn-primary" onclick="window.fetchPosCatalog().then(() => { window.renderPosCategories(); window.renderPosCatalog(); })">
          Retry Online Sync Now
        </button>
      </div>
    `;
    return;
  }

  const query = (posState.searchQuery || '').toLowerCase().trim();
  const cat = posState.activeCategory;

  const filtered = posState.catalog.filter(item => {
    const matchesCat = (cat === 'ALL') || (item.category === cat);
    const matchesSearch = !query || 
      item.name.toLowerCase().includes(query) || 
      (item.desc && item.desc.toLowerCase().includes(query)) ||
      (item.category && item.category.toLowerCase().includes(query));
    return matchesCat && matchesSearch;
  });

  if (filtered.length === 0) {
    grid.innerHTML = `
      <div style="grid-column: 1 / -1; padding: 48px 16px; text-align: center; color: var(--text-muted, #a1a1aa);">
        <p style="font-size: 14px; font-weight: 700; margin-bottom: 6px;">No matching menu items found</p>
        <p style="font-size: 12px; color: #666;">Try searching for another keyword or switch category.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered.map(item => {
    const isSoldOut = Boolean(item.isSoldOut || item.soldOut);
    const soldOutClass = isSoldOut ? 'sold-out' : '';

    const imgTag = item.img 
      ? `<img src="${item.img}" alt="${escapeHtml(item.name)}" class="pos-card-img" loading="lazy" onerror="window.handlePosImgError && window.handlePosImgError(this);">` 
      : `<div class="pos-card-noimg">Halal Grill</div>`;

    return `
      <div class="pos-product-card ${soldOutClass}" 
        data-item-id="${escapeHtml(item.id)}" 
        data-sold-out="${isSoldOut}" 
        data-item-name="${escapeHtml(item.name)}" 
        onclick="window.handlePosProductCardClick(this)" 
        tabindex="0" role="button" aria-label="Add ${escapeHtml(item.name)} to cart">
        <div class="pos-card-media">
          ${imgTag}
          ${isSoldOut ? `<span class="pos-sold-out-badge">Sold Out (86)</span>` : ''}
        </div>
        <div class="pos-card-body">
          <div class="pos-card-header">
            <h4 class="pos-card-title">${escapeHtml(item.name)}</h4>
          </div>
          <div class="pos-card-footer">
            <span class="pos-card-price">$${Number(item.price).toFixed(2)}</span>
            <span class="pos-card-add-btn">+ ADD</span>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

export function handlePosProductCardClick(cardEl) {
  if (!cardEl) return;
  const itemId = cardEl.getAttribute('data-item-id');
  const isSoldOut = cardEl.getAttribute('data-sold-out') === 'true';
  const itemName = cardEl.getAttribute('data-item-name') || 'Item';
  if (isSoldOut) {
    showPosToast(`Item "${itemName}" is currently sold out (86).`, true);
    return;
  }
  const item = posState.catalog.find(i => i.id === itemId);
  if (item && item.hasModifiers) {
    openPosModifierModal(itemId);
  } else {
    addPosItem(itemId);
  }
}
window.handlePosProductCardClick = handlePosProductCardClick;

export function handlePosSearch(query) {
  posState.searchQuery = query;
  renderPosCatalog();
}

// ─── CART OPERATIONS ───────────────────────────────────────────────────────
export function addPosItem(itemId, modifiers = [], customNotes = '') {
  if (posState.catalogMeta.status === 'sync_required') {
    alert('Cannot add items: Initial catalog synchronization is required.');
    return;
  }

  const product = posState.catalog.find(i => i.id === itemId);
  if (!product || product.isSoldOut) return;

  // Defensive check for modifiers array
  const validModifiers = Array.isArray(modifiers) ? modifiers : [];

  // Calculate modifier price additions
  const modTotal = validModifiers.reduce((acc, m) => acc + (Number(m.price) || 0), 0);
  const unitPrice = Math.round((Number(product.price) + modTotal) * 100) / 100;

  // Generate unique modifier signature for grouping
  const modSig = validModifiers.map(m => `${m.name}:${m.price}`).sort().join('|');

  // Check if identical line already exists
  const existingIndex = posState.cart.lines.findIndex(l => l.itemId === itemId && l.modSig === modSig && l.notes === customNotes);

  if (existingIndex > -1) {
    posState.cart.lines[existingIndex].quantity += 1;
  } else {
    posState.cart.lines.push({
      lineId: 'line_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
      itemId,
      name: product.name,
      basePrice: Number(product.price),
      price: unitPrice,
      quantity: 1,
      modifiers: validModifiers,
      modSig,
      notes: customNotes
    });
  }

  renderPosCart();
  broadcastCartToCustomerDisplay();
}

export function updatePosQty(lineId, delta) {
  const idx = posState.cart.lines.findIndex(l => l.lineId === lineId);
  if (idx === -1) return;

  posState.cart.lines[idx].quantity += delta;
  if (posState.cart.lines[idx].quantity <= 0) {
    posState.cart.lines.splice(idx, 1);
  }
  renderPosCart();
  broadcastCartToCustomerDisplay();
}

export function removePosLine(lineId) {
  posState.cart.lines = posState.cart.lines.filter(l => l.lineId !== lineId);
  renderPosCart();
  broadcastCartToCustomerDisplay();
}

export function clearPosCart(promptConfirm = false) {
  if (posState.cart.lines.length === 0) return;
  if (promptConfirm && typeof confirm !== 'undefined' && !confirm('Clear current ticket?')) return;

  posState.cart.lines = [];
  posState.cart.discountPercent = 0;
  posState.cart.discountAmount = 0;
  posState.cart.tipPercent = 0;
  posState.cart.customTip = 0;
  posState.cart.notes = '';
  posState.cart.customerName = '';
  posState.cart.customerPhone = '';
  renderPosCart();
  broadcastCartToCustomerDisplay();
}

export function setPosOrderType(type) {
  posState.cart.orderType = type;
  const sel = document.getElementById('pos-ordertype-select');
  if (sel && sel.value !== type) sel.value = type;
  document.querySelectorAll('.pos-type-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.type === type);
  });
  renderPosOrderDetailsFields();
  renderPosCart();
  broadcastCartToCustomerDisplay();
}

export function renderPosOrderDetailsFields() {
  if (typeof document === 'undefined') return;
  const container = document.getElementById('pos-order-details-container');
  if (!container) return;

  const type = posState.cart.orderType || 'walk_in';

  if (type === 'walk_in') {
    const hasNote = Boolean(posState.cart.notes);
    container.style.display = hasNote ? 'block' : 'none';
    container.innerHTML = `
      <div class="pos-details-form">
        <div class="pos-form-row">
          <input type="text" class="pos-input-field" id="pos-order-note-input" placeholder="Order memo / kitchen instructions..." value="${escapeHtml(posState.cart.notes || '')}" oninput="window.updatePosOrderCustomer('notes', this.value)">
        </div>
      </div>
    `;
    const noteBtn = document.getElementById('pos-note-toggle-btn');
    if (noteBtn) noteBtn.textContent = hasNote ? 'Edit Note' : '+ Note';
  } else if (type === 'pickup') {
    container.style.display = 'block';
    container.innerHTML = `
      <div class="pos-details-form">
        <div class="pos-form-row">
          <input type="tel" class="pos-input-field" id="pos-pickup-phone" placeholder="Phone # *" style="max-width: 140px;" value="${escapeHtml(posState.cart.customerPhone || '')}" oninput="window.updatePosOrderCustomer('customerPhone', this.value)" required>
          <input type="text" class="pos-input-field" id="pos-pickup-time" placeholder="Pickup Time (e.g. ASAP or 6:30 PM)" value="${escapeHtml(posState.cart.pickupTime || 'ASAP')}" oninput="window.updatePosOrderCustomer('pickupTime', this.value)">
        </div>
      </div>
    `;
  } else if (type === 'phone') {
    container.style.display = 'block';
    container.innerHTML = `
      <div class="pos-details-form">
        <div class="pos-form-row">
          <input type="tel" class="pos-input-field" id="pos-phone-phone" placeholder="Phone Number *" style="max-width: 140px;" value="${escapeHtml(posState.cart.customerPhone || '')}" oninput="window.updatePosOrderCustomer('customerPhone', this.value)" required>
          <input type="text" class="pos-input-field" id="pos-phone-note" placeholder="Call-in Notes / Special Instructions" value="${escapeHtml(posState.cart.notes || '')}" oninput="window.updatePosOrderCustomer('notes', this.value)">
        </div>
      </div>
    `;
  } else if (type === 'delivery') {
    container.style.display = 'block';
    const plat = posState.cart.deliveryPlatform || 'doordash';
    container.innerHTML = `
      <div class="pos-details-form">
        <div class="pos-form-row">
          <select class="pos-input-field" id="pos-deliv-platform" style="max-width: 110px;" onchange="window.updatePosOrderCustomer('deliveryPlatform', this.value)">
            <option value="doordash" ${plat === 'doordash' ? 'selected' : ''}>DoorDash</option>
            <option value="ubereats" ${plat === 'ubereats' ? 'selected' : ''}>UberEats</option>
            <option value="grubhub" ${plat === 'grubhub' ? 'selected' : ''}>Grubhub</option>
            <option value="direct" ${plat === 'direct' ? 'selected' : ''}>Direct</option>
          </select>
          <input type="text" class="pos-input-field" id="pos-deliv-ref" placeholder="Order / Courier ID" value="${escapeHtml(posState.cart.deliveryRef || '')}" oninput="window.updatePosOrderCustomer('deliveryRef', this.value)">
        </div>
        <div class="pos-form-row" style="margin-top: 4px;">
          <input type="text" class="pos-input-field" id="pos-deliv-address" placeholder="Delivery Destination Address..." value="${escapeHtml(posState.cart.deliveryAddress || '')}" oninput="window.updatePosOrderCustomer('deliveryAddress', this.value)">
        </div>
      </div>
    `;
  } else if (type === 'scheduled') {
    container.style.display = 'block';
    container.innerHTML = `
      <div class="pos-details-form">
        <div class="pos-form-row">
          <input type="tel" class="pos-input-field" id="pos-sched-phone" placeholder="Phone *" style="max-width: 140px;" value="${escapeHtml(posState.cart.customerPhone || '')}" oninput="window.updatePosOrderCustomer('customerPhone', this.value)">
          <input type="datetime-local" class="pos-input-field" id="pos-sched-time" value="${escapeHtml(posState.cart.scheduledTime || '')}" onchange="window.updatePosOrderCustomer('scheduledTime', this.value)" required>
        </div>
      </div>
    `;
  } else if (type === 'catering') {
    container.style.display = 'block';
    container.innerHTML = `
      <div class="pos-details-form">
        <div class="pos-form-row">
          <input type="tel" class="pos-input-field" id="pos-cat-phone" placeholder="Phone *" style="max-width: 140px;" value="${escapeHtml(posState.cart.customerPhone || '')}" oninput="window.updatePosOrderCustomer('customerPhone', this.value)">
          <input type="number" class="pos-input-field" id="pos-cat-guests" placeholder="Guests" style="max-width: 80px;" value="${posState.cart.headcount || 20}" oninput="window.updatePosOrderCustomer('headcount', this.value)">
          <input type="datetime-local" class="pos-input-field" id="pos-cat-event-time" value="${escapeHtml(posState.cart.eventTime || '')}" onchange="window.updatePosOrderCustomer('eventTime', this.value)">
        </div>
      </div>
    `;
  }
}

window.updatePosOrderCustomer = (field, val) => {
  posState.cart[field] = val;
};

window.togglePosOrderNote = () => {
  const container = document.getElementById('pos-order-details-container');
  if (!container) return;
  const isHidden = container.style.display === 'none' || !container.style.display;
  if (isHidden) {
    container.style.display = 'block';
    container.innerHTML = `
      <div class="pos-details-form">
        <div class="pos-form-row">
          <input type="text" class="pos-input-field" id="pos-order-note-input" placeholder="Order memo / kitchen instructions..." value="${escapeHtml(posState.cart.notes || '')}" oninput="window.updatePosOrderCustomer('notes', this.value)">
        </div>
      </div>
    `;
    const inp = document.getElementById('pos-order-note-input');
    if (inp) inp.focus();
    const btn = document.getElementById('pos-note-toggle-btn');
    if (btn) btn.textContent = 'Hide Note';
  } else {
    container.style.display = 'none';
    const btn = document.getElementById('pos-note-toggle-btn');
    if (btn) btn.textContent = posState.cart.notes ? 'Edit Note' : '+ Note';
  }
};

window.scrollPosCategories = (delta) => {
  const bar = document.getElementById('pos-category-bar');
  if (bar) {
    bar.scrollBy({ left: delta, behavior: 'smooth' });
  }
};

export function setPosTip(percent, customVal = 0) {
  if (percent !== null) {
    posState.cart.tipPercent = percent;
    posState.cart.customTip = 0;
  } else {
    posState.cart.tipPercent = 0;
    posState.cart.customTip = Number(customVal) || 0;
  }
  renderPosCart();
}

// ─── RENDERING: CART & SUMMARY ─────────────────────────────────────────────
export function renderPosCart() {
  if (typeof document === 'undefined') return;
  const wrapper = document.getElementById('pos-cart-items-wrapper');
  const summaryBox = document.getElementById('pos-cart-summary');
  const mobileBar = document.getElementById('pos-mobile-cart-bar');
  if (!wrapper || !summaryBox) return;

  const financials = calculatePosFinancials(posState.cart, posState.taxRate);

  const detailsCont = document.getElementById('pos-order-details-container');
  if (detailsCont && !detailsCont.innerHTML.trim()) {
    renderPosOrderDetailsFields();
  }

  // Update order type buttons active state
  document.querySelectorAll('.pos-type-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.type === posState.cart.orderType);
  });

  // Render Line Items
  if (posState.cart.lines.length === 0) {
    wrapper.innerHTML = `
      <div class="pos-cart-empty">
        <div class="pos-cart-empty-title">Ticket is empty</div>
        <div class="pos-cart-empty-desc">Tap items on the left to add to order</div>
      </div>
    `;
  } else {
    wrapper.innerHTML = posState.cart.lines.map(line => {
      const lineTotal = (Number(line.price) * line.quantity).toFixed(2);
      const modText = line.modifiers && line.modifiers.length > 0 
        ? line.modifiers.map(m => escapeHtml(m.name) + (m.price > 0 ? ` (+$${m.price.toFixed(2)})` : '')).join(', ')
        : '';
      const notesHtml = line.notes ? `<div style="font-size: 11px; color: #ff6a00;">Note: ${escapeHtml(line.notes)}</div>` : '';

      return `
        <div class="pos-line-item">
          <div class="pos-line-top">
            <div class="pos-line-info">
              <div class="pos-line-title">${escapeHtml(line.name)}</div>
              ${modText ? `<div class="pos-line-modifiers">${modText}</div>` : ''}
              ${notesHtml}
            </div>
            <div class="pos-line-price">$${lineTotal}</div>
          </div>
          <div class="pos-line-bottom">
            <div class="pos-stepper">
              <button type="button" class="pos-step-btn" onclick="window.updatePosQty('${line.lineId}', -1)" aria-label="Decrease quantity">−</button>
              <span class="pos-step-qty">${line.quantity}</span>
              <button type="button" class="pos-step-btn" onclick="window.updatePosQty('${line.lineId}', 1)" aria-label="Increase quantity">+</button>
            </div>
            <button type="button" class="pos-line-remove" onclick="window.removePosLine('${line.lineId}')">Remove</button>
          </div>
        </div>
      `;
    }).join('');
  }

  // Customer Pre-Tax Tip (Strictly selected by customer on Pixel 8a or Square Terminal)
  const customerTipAmount = financials.tipAmount || 0;
  const hasCustomerTip = customerTipAmount > 0;
  const tipDescription = hasCustomerTip
    ? (posState.cart.tipPercent ? `${posState.cart.tipPercent}% ($${customerTipAmount.toFixed(2)})` : `$${customerTipAmount.toFixed(2)}`)
    : 'Pending';

  const isPaid = posState.customerDisplay?.status === 'PAYMENT_SUCCESS' || posState.customerDisplay?.paymentStatus === 'PAID' || posState.cart?.paymentStatus === 'PAID';
  const isProcessing = posState.customerDisplay?.status === 'PAYMENT_PROCESSING';

  // Synchronize top cart inputs with state
  const ordSel = document.getElementById('pos-ordertype-select');
  if (ordSel && ordSel.value !== posState.cart.orderType) {
    ordSel.value = posState.cart.orderType || 'walk_in';
  }
  const custInp = document.getElementById('pos-customer-name');
  if (custInp && document.activeElement !== custInp) {
    custInp.value = posState.cart.customerName || '';
  }

  summaryBox.innerHTML = `
    <!-- Customer-Facing Tip Status Row -->
    <div style="display: flex; justify-content: space-between; align-items: center; padding: 4px 8px; background: #F9FAFB; border: 1px solid #E5E7EB; border-radius: 4px; margin-bottom: 4px;">
      <span style="font-size: 10px; font-weight: 700; color: #4B5563; text-transform: uppercase;">Customer Tip (Pre-Tax)</span>
      <span style="font-size: 11px; font-weight: 800; color: ${hasCustomerTip ? '#059669' : '#6B7280'};">${tipDescription}</span>
    </div>

    <!-- Calculations -->
    <div class="pos-calc-row">
      <span>Subtotal</span>
      <span>$${financials.baseSubtotal.toFixed(2)}</span>
    </div>
    ${financials.discountTotal > 0 ? `
      <div class="pos-calc-row discount-row">
        <span>Discount (${posState.cart.discountPercent > 0 ? posState.cart.discountPercent + '%' : '$' + posState.cart.discountAmount})</span>
        <span>-$${financials.discountTotal.toFixed(2)}</span>
      </div>
    ` : ''}
    <div class="pos-calc-row">
      <span>Sales Tax (${(posState.taxRate * 100).toFixed(2).replace(/\.00$/, '')}% LA County)</span>
      <span>$${financials.salesTax.toFixed(2)}</span>
    </div>
    <div class="pos-calc-row">
      <span>Customer Tip</span>
      <span>$${financials.tipAmount.toFixed(2)}</span>
    </div>
    <div class="pos-calc-row total-row">
      <span>Total</span>
      <span class="pos-total-amount">$${financials.grandTotal.toFixed(2)}</span>
    </div>

    <!-- Customer Display & Pixel 8a Synchronized Terminal -->
    <div class="pos-customer-display-section" style="margin-top: 6px; border: 1px solid #E5E7EB; background: #F9FAFB; padding: 6px 8px; border-radius: 4px;">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
        <div style="display: flex; align-items: center; gap: 6px;">
          <span style="font-size: 10px; font-weight: 700; color: #4B5563; text-transform: uppercase;">Customer Display</span>
          <span id="pos-pixel-badge" class="pos-status-indicator ${isPosProductionLocked() ? 'offline' : (posState.customerDisplay?.isPixelConnected ? 'online' : 'offline')}" style="font-size: 9px; padding: 1px 5px;">
            ${isPosProductionLocked() ? 'Locked (Prod)' : (posState.customerDisplay?.isPixelConnected ? 'Pixel Connected' : 'Pixel Offline')}
          </span>
        </div>
        <div style="display: flex; gap: 4px;">
          <button type="button" id="pos-diag-btn" class="pos-btn" style="min-height: 22px; padding: 2px 6px; font-size: 10px; color: #4B5563; border-color: #D1D5DB; background: #FFFFFF;" onclick="window.showPosDiagnosticsModal()">
            Diagnostics
          </button>
          <button type="button" id="pos-pair-btn" class="pos-btn" style="min-height: 22px; padding: 2px 6px; font-size: 10px; ${isPosProductionLocked() ? 'opacity: 0.7;' : ''}" onclick="window.pairPixelTerminal()">
            Pair Device
          </button>
        </div>
      </div>

      ${isPosProductionLocked() ? `
        <button type="button" id="pos-charge-pixel-btn" class="pos-btn" disabled style="width: 100%; min-height: 36px; font-size: 12px; font-weight: 700; margin-bottom: 4px; opacity: 0.5; cursor: not-allowed; background: #F3F4F6; color: #6B7280; border: 1px dashed #EF4444;" onclick="window.showProductionPaymentsDisabledModal('checkout')">
          Charge on Pixel 8a (Payments Not Activated)
        </button>
        <button type="button" id="pos-charge-terminal-btn" class="pos-btn" disabled style="width: 100%; min-height: 28px; font-size: 11px; font-weight: 600; color: #9CA3AF; border-color: #E5E7EB; opacity: 0.5; cursor: not-allowed;" onclick="window.showProductionPaymentsDisabledModal('terminal')">
          Square Terminal Fallback (Not Activated)
        </button>
      ` : isPaid ? `
        <div class="pos-paid-status-card" style="background: #F0FDF4; border: 1.5px solid #16A34A; border-radius: 4px; padding: 10px; margin-bottom: 4px;">
          <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px;">
            <span style="font-size: 12px; font-weight: 800; color: #15803D; letter-spacing: 0.5px;">✓ PAID — APPROVED</span>
            <span style="font-size: 10px; font-weight: 700; background: #DCFCE7; color: #15803D; padding: 2px 6px; border-radius: 2px;">${posState.customerDisplay.paymentMethod || 'SQUARE'}</span>
          </div>
          <div style="font-size: 20px; font-weight: 900; color: #14532D; margin-bottom: 2px;">
            $${((posState.customerDisplay.finalTotal || financials.grandTotal)).toFixed(2)}
          </div>
          <div style="font-size: 11px; color: #166534; margin-bottom: 8px; line-height: 1.35;">
            Order #${escapeHtml(posState.customerDisplay.completedOrderId || 'pos_order')} • Released to Kitchen (KDS)<br>
            ${posState.customerDisplay.paymentDetails?.cardBrand ? `<strong>${posState.customerDisplay.paymentDetails.cardBrand}</strong> ending in <strong>${posState.customerDisplay.paymentDetails.last4 || '••••'}</strong>` : 'Square Verified Contactless Payment'}
          </div>
          <button type="button" class="pos-btn pos-btn-success" style="width: 100%; min-height: 36px; font-weight: 800; font-size: 12px;" onclick="window.startNewOrderAfterPayment()">
            Start New Ticket / Next Customer ➔
          </button>
        </div>
      ` : isProcessing ? `
        <div style="background: #EFF6FF; border: 1.5px solid #3B82F6; border-radius: 4px; padding: 10px; text-align: center; margin-bottom: 4px;">
          <div style="display: flex; align-items: center; justify-content: center; gap: 8px; margin-bottom: 4px;">
            <span style="display: inline-block; width: 8px; height: 8px; background: #3B82F6; border-radius: 50%; animation: pulse 1.5s infinite;"></span>
            <span style="font-size: 12px; font-weight: 800; color: #1D4ED8;">Card Tapped • Processing...</span>
          </div>
          <div style="font-size: 11px; color: #2563EB;">
            Authorizing payment with Square Sandbox. Please do not refresh.
          </div>
        </div>
      ` : (posState.customerDisplay?.status === 'WAITING_FOR_TIP' || posState.customerDisplay?.status === 'READY_FOR_PAYMENT') ? `
        <div style="display: flex; flex-direction: column; gap: 4px; margin-bottom: 4px;">
          <div style="background: #FFF7ED; border: 1px solid #FFEDD5; padding: 6px; font-size: 11px; color: #C2410C; text-align: center; font-weight: 600;">
            ${posState.customerDisplay?.status === 'READY_FOR_PAYMENT' && posState.cart.customTip > 0
              ? `Customer added $${posState.cart.customTip.toFixed(2)} Tip • Ready for Card Tap`
              : (posState.customerDisplay?.status === 'READY_FOR_PAYMENT'
                ? 'Customer selected No Tip • Ready for Card Tap'
                : 'Customer selecting tip on Pixel 8a')}
          </div>
          <button type="button" class="pos-btn pos-btn-danger" style="width: 100%; min-height: 32px; font-weight: 700; font-size: 11px;" onclick="window.cancelPixelCheckout()">
            Cancel Customer Checkout
          </button>
        </div>
        <button type="button" id="pos-charge-terminal-btn" class="pos-btn" style="width: 100%; min-height: 28px; font-size: 11px; font-weight: 600; color: #4B5563; border-color: #E5E7EB;" onclick="window.payWithSquareTerminalFallback()">
          Pay with Square Terminal (Fallback)
        </button>
      ` : `
        <button type="button" id="pos-charge-pixel-btn" class="pos-btn pos-btn-primary" style="width: 100%; min-height: 38px; font-size: 13px; font-weight: 800; letter-spacing: 0.3px; margin-bottom: 4px;" onclick="window.chargeOnPixel8a()" ${posState.cart.lines.length === 0 ? 'disabled style="opacity: 0.5; width: 100%; min-height: 38px; font-size: 13px; font-weight: 800; margin-bottom: 4px;"' : ''}>
          Charge on Pixel 8a ➔
        </button>
        <button type="button" id="pos-charge-terminal-btn" class="pos-btn" style="width: 100%; min-height: 28px; font-size: 11px; font-weight: 600; color: #4B5563; border-color: #E5E7EB; background: #FFFFFF;" onclick="window.payWithSquareTerminalFallback()">
          Pay with Square Terminal (Fallback)
        </button>
      `}
    </div>

    <!-- Actions (Strictly hidden when order is PAID) -->
    ${isPaid ? '' : `
      <div class="pos-tender-actions" style="margin-top: 6px;">
        <button type="button" class="pos-btn pos-btn-tender" style="min-height: 34px; font-size: 12px; font-weight: 700;" onclick="window.showPosTenderModal()" ${isProcessing ? 'disabled style="opacity: 0.5; pointer-events: none;"' : ''}>
          Manual / Cash Tender • $${financials.grandTotal.toFixed(2)}
        </button>
        <button type="button" class="pos-btn" style="min-height: 28px; font-size: 11px;" onclick="window.holdPosOrder()" ${isProcessing ? 'disabled style="opacity: 0.5; pointer-events: none;"' : ''}>
          Hold Order (F4)
        </button>
        <button type="button" class="pos-btn pos-btn-danger" style="min-height: 28px; font-size: 11px;" onclick="window.clearPosCart(true)" ${isProcessing ? 'disabled style="opacity: 0.5; pointer-events: none;"' : ''}>
          Clear (F2)
        </button>
      </div>
    `}
  `;

  // Update mobile bottom floating bar
  if (mobileBar) {
    const totalCount = posState.cart.lines.reduce((acc, l) => acc + l.quantity, 0);
    mobileBar.innerHTML = `
      <span>TICKET: ${totalCount} ITEMS</span>
      <span>$${financials.grandTotal.toFixed(2)} • VIEW CART ➔</span>
    `;
  }
}

// ─── DYNAMIC CLOUD FUNCTION INVOCATION HELPER ───────────────────────────────
export async function callPosFunction(name, data) {
  if (typeof window !== 'undefined') {
    try {
      const { functions } = await import('../firebase.js');
      const { httpsCallable } = await import('firebase/functions');
      if (functions) {
        const callable = httpsCallable(functions, name);
        const result = await callable(data);
        return result.data;
      }
    } catch (err) {
      console.warn(`[POS] Cloud Function "${name}" error:`, err.message);
      throw err;
    }
  }
  return null;
}

// ─── MODIFIER MODAL (Dish Customizations & Server Validation) ──────────────
let activeModProduct = null;
let currentSelectedMods = [];

export function openPosModifierModal(itemId) {
  const product = posState.catalog.find(i => i.id === itemId);
  if (!product) return;

  // Synthesize modifier groups if dish only has legacy variants or addOns
  if (!product.modifiers || product.modifiers.length === 0) {
    const synthesized = [];
    if (Array.isArray(product.variants) && product.variants.length > 0) {
      synthesized.push({
        name: "Size / Variant",
        required: true,
        options: product.variants.map(v => ({ name: v.name, price: Number(v.price) || 0 }))
      });
    }
    if (Array.isArray(product.addOns) && product.addOns.length > 0) {
      synthesized.push({
        name: "Add-Ons",
        required: false,
        multi: true,
        options: product.addOns.map(a => ({ name: a.name, price: Number(a.price) || 0 }))
      });
    }
    if (synthesized.length > 0) {
      product.modifiers = synthesized;
      product.hasModifiers = true;
    }
  }

  activeModProduct = product;
  currentSelectedMods = [];

  // Pre-select required single-choice modifiers with first option
  if (product.modifiers) {
    product.modifiers.forEach(group => {
      if (group.required && group.options && group.options.length > 0) {
        currentSelectedMods.push({
          groupName: group.name,
          name: group.options[0].name,
          price: Number(group.options[0].price) || 0
        });
      }
    });
  }

  const overlay = document.getElementById('pos-modifier-modal');
  const title = document.getElementById('pos-mod-modal-title');
  const body = document.getElementById('pos-mod-modal-body');
  if (!overlay || !body) return;

  title.textContent = `Customize: ${product.name}`;

  const groupsHtml = (product.modifiers || []).map(group => {
    return `
      <div class="pos-mod-group" data-group="${escapeHtml(group.name)}">
        <div class="pos-mod-group-title" style="display: flex; justify-content: space-between; align-items: center;">
          <span>${escapeHtml(group.name)}</span>
          <span style="font-size: 11px; font-weight: 700; color: ${group.required ? '#ff6a00' : 'var(--text-muted)'};">
            ${group.required ? 'REQUIRED' : 'OPTIONAL'}
          </span>
        </div>
        <div class="pos-mod-options-grid">
          ${group.options.map(opt => {
            const isSelected = currentSelectedMods.some(m => m.groupName === group.name && m.name === opt.name);
            const priceLabel = opt.price > 0 ? ` +$${opt.price.toFixed(2)}` : '';
            return `
              <button type="button" class="pos-mod-option-btn ${isSelected ? 'selected' : ''}" 
                data-group="${escapeHtml(group.name)}" 
                data-opt="${escapeHtml(opt.name)}" 
                data-price="${Number(opt.price) || 0}" 
                data-multi="${Boolean(group.multi)}" 
                onclick="window.handlePosModOptionClick(this)">
                <span>${escapeHtml(opt.name)}</span>
                <span style="font-size: 11px; opacity: 0.85;">${priceLabel}</span>
              </button>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }).join('');

  const notesHtml = `
    <div style="margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--border-admin);">
      <label style="display: block; font-size: 11px; font-weight: 700; color: var(--text-muted); text-transform: uppercase; margin-bottom: 6px;">Kitchen Prep Notes / Special Requests</label>
      <input type="text" id="pos-mod-special-notes" class="pos-input-sm" style="width: 100%; box-sizing: border-box;" placeholder="e.g. extra crispy, sauce on side, no onions...">
    </div>
  `;

  body.innerHTML = groupsHtml + notesHtml;
  overlay.classList.add('active');
}

export function handlePosModOptionClick(btn) {
  if (!btn) return;
  const groupName = btn.getAttribute('data-group') || '';
  const optName = btn.getAttribute('data-opt') || '';
  const price = parseFloat(btn.getAttribute('data-price')) || 0;
  const isMulti = btn.getAttribute('data-multi') === 'true';
  togglePosModOption(groupName, optName, price, isMulti);
}
window.handlePosModOptionClick = handlePosModOptionClick;

export function togglePosModOption(groupName, optName, price, isMulti) {
  if (isMulti) {
    const existingIdx = currentSelectedMods.findIndex(m => m.groupName === groupName && m.name === optName);
    if (existingIdx > -1) {
      currentSelectedMods.splice(existingIdx, 1);
    } else {
      currentSelectedMods.push({ groupName, name: optName, price });
    }
  } else {
    currentSelectedMods = currentSelectedMods.filter(m => m.groupName !== groupName);
    currentSelectedMods.push({ groupName, name: optName, price });
  }

  // Re-render modal options to reflect selections
  const product = activeModProduct;
  if (!product) return;
  const body = document.getElementById('pos-mod-modal-body');
  if (!body) return;

  body.querySelectorAll('.pos-mod-group').forEach(groupEl => {
    const gName = groupEl.dataset.group;
    groupEl.querySelectorAll('.pos-mod-option-btn').forEach(btn => {
      const oName = btn.getAttribute('data-opt') || btn.querySelector('span')?.textContent?.trim() || '';
      const isSel = currentSelectedMods.some(m => m.groupName === gName && m.name === oName);
      btn.classList.toggle('selected', isSel);
    });
  });
}

export function confirmPosModifiers() {
  if (!activeModProduct) return;

  // Validate that all required modifier groups have a selected option
  if (activeModProduct.modifiers) {
    for (const group of activeModProduct.modifiers) {
      if (group.required) {
        const hasSel = currentSelectedMods.some(m => m.groupName === group.name);
        if (!hasSel) {
          alert(`Please make a selection for required option: "${group.name}".`);
          return;
        }
      }
    }
  }

  let specialNotes = '';
  if (typeof document !== 'undefined') {
    const notesInput = document.getElementById('pos-mod-special-notes');
    if (notesInput) specialNotes = notesInput.value.trim();
  }

  addPosItem(activeModProduct.id, [...currentSelectedMods], specialNotes);
  closePosModifierModal();
}

export function closePosModifierModal() {
  const overlay = document.getElementById('pos-modifier-modal');
  if (overlay) overlay.classList.remove('active');
  activeModProduct = null;
  currentSelectedMods = [];
}

// ─── PERSISTENT HELD ORDERS (Multi-Register Cloud Sync & Atomic Concurrency) ─
export async function holdPosOrder() {
  if (posState.cart.lines.length === 0) {
    alert('Cannot hold an empty ticket.');
    return;
  }

  const custName = posState.cart.customerName.trim() || `Guest ${posState.heldOrders.length + 1}`;
  const draftId = posState.cart.activeDraftId || ('draft_' + posState.device.id + '_' + Date.now());
  
  // Sanitize cart snapshot: strictly strip unmasked customer PII and zero payment tokens
  const rawDigits = (posState.cart.customerPhone || '').replace(/\D/g, '');
  const maskedPhone = rawDigits.length >= 4 ? `***-***-${rawDigits.slice(-4)}` : '';

  const sanitizedCart = {
    lines: JSON.parse(JSON.stringify(posState.cart.lines)),
    orderType: posState.cart.orderType || 'walk_in',
    scheduledTime: posState.cart.scheduledTime || null,
    customerName: custName,
    customerPhone: maskedPhone, // PII Protection: Only last-4 mask preserved in local storage
    notes: posState.cart.notes || '',
    discountPercent: posState.cart.discountPercent || 0,
    discountAmount: posState.cart.discountAmount || 0,
    tipPercent: posState.cart.tipPercent || 0,
    customTip: posState.cart.customTip || 0
  };

  const previewTotals = calculatePosFinancials(posState.cart, posState.taxRate);

  const heldItem = {
    draftId,
    registerId: posState.device.id,
    heldBy: posState.device.cashierName || 'Cashier',
    customerName: custName,
    cart: sanitizedCart,
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    createdAt: new Date().toISOString(),
    expiresAt: Date.now() + (24 * 60 * 60 * 1000) // 24-hour draft TTL
  };

  // 1. Persist locally for offline crash resilience
  posState.heldOrders = posState.heldOrders.filter(h => h.draftId !== draftId);
  posState.heldOrders.push(heldItem);
  savePosHeldOrders();
  clearPosCart(false);
  updatePosHeldBadge();

  // 2. Persist to Firestore pos_drafts for cross-register synchronization
  if (posState.isOnline) {
    try {
      const res = await callPosFunction('validateAndSavePosDraft', {
        draftId,
        registerId: posState.device.id,
        orderType: sanitizedCart.orderType,
        scheduledTime: sanitizedCart.scheduledTime,
        customerName: custName,
        customerPhone: maskedPhone,
        lines: sanitizedCart.lines,
        discountPercent: sanitizedCart.discountPercent,
        discountAmount: sanitizedCart.discountAmount,
        tipPercent: sanitizedCart.tipPercent,
        customTip: sanitizedCart.customTip,
        previewTotals,
        notes: sanitizedCart.notes
      });

      if (res && res.status === 'PRICE_MISMATCH') {
        alert(`[Server Price Update]\n${res.message}\nServer Total: $${res.serverTotals.grandTotal.toFixed(2)} (Cashier Preview: $${previewTotals.grandTotal.toFixed(2)})`);
      }
    } catch (e) {
      console.warn('[POS] Held draft cloud save error (persisted locally):', e.message);
    }
  }

  alert(`Ticket held for "${custName}".`);
}

export async function openPosHeldModal() {
  const overlay = document.getElementById('pos-held-modal');
  const body = document.getElementById('pos-held-modal-body');
  if (!overlay || !body) return;

  // Session Access Gate: Prevent unauthorized guest or unauthenticated access
  if (typeof document !== 'undefined') {
    const dashboard = document.getElementById('dashboard-section');
    if (dashboard && dashboard.style.display === 'none') {
      alert('Unauthorized: An authenticated cashier or manager session is required to access held tickets.');
      return;
    }
  }

  // Load cloud drafts if online
  if (posState.isOnline) {
    try {
      const res = await callPosFunction('listPosDrafts', {});
      if (res && Array.isArray(res.drafts)) {
        posState.cloudDrafts = res.drafts;
      }
    } catch (e) {
      console.warn('[POS] listPosDrafts error:', e.message);
    }
  }

  // Combine local and cloud drafts (de-duplicated by draftId)
  const allDraftsMap = new Map();
  posState.heldOrders.forEach(h => {
    const fin = calculatePosFinancials(h.cart, posState.taxRate);
    const itemsCount = h.cart.lines.reduce((acc, l) => acc + l.quantity, 0);
    allDraftsMap.set(h.draftId, {
      draftId: h.draftId,
      registerId: h.registerId || posState.device.id,
      customerName: h.customerName,
      customerPhoneMasked: h.cart.customerPhone || '',
      orderType: h.cart.orderType || 'walk_in',
      itemCount: itemsCount,
      grandTotal: fin.grandTotal,
      timestamp: h.timestamp,
      status: 'held',
      claimedByRegisterId: null,
      cart: h.cart
    });
  });

  (posState.cloudDrafts || []).forEach(cd => {
    allDraftsMap.set(cd.draftId, {
      draftId: cd.draftId,
      registerId: cd.registerId,
      customerName: cd.customerName,
      customerPhoneMasked: cd.customerPhoneMasked || '',
      orderType: cd.orderType || 'walk_in',
      itemCount: cd.itemCount,
      grandTotal: cd.grandTotal,
      timestamp: cd.createdAt ? new Date(cd.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '',
      status: cd.status || 'held',
      claimedByRegisterId: cd.claimedByRegisterId || null,
      lines: cd.lines,
      notes: cd.notes,
      discountPercent: cd.discountPercent,
      discountAmount: cd.discountAmount,
      tipPercent: cd.tipPercent,
      customTip: cd.customTip
    });
  });

  const combinedList = Array.from(allDraftsMap.values());

  if (combinedList.length === 0) {
    body.innerHTML = `<div style="text-align: center; color: var(--text-muted); padding: 32px 0;">No tickets currently on hold.</div>`;
  } else {
    body.innerHTML = combinedList.map(h => {
      const isClaimedByOther = h.status === 'claimed' && h.claimedByRegisterId && h.claimedByRegisterId !== posState.device.id;
      const statusBadge = isClaimedByOther 
        ? `<span style="background: #ef4444; color: #fff; font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 2px; text-transform: uppercase;">Locked by ${escapeHtml(h.claimedByRegisterId)}</span>`
        : `<span style="background: #22c55e; color: #000; font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 2px; text-transform: uppercase;">Held</span>`;

      const actionButtons = isClaimedByOther
        ? `<button type="button" class="pos-btn" disabled style="opacity: 0.5; cursor: not-allowed;">Locked</button>`
        : `
          <button type="button" class="pos-btn pos-btn-primary" onclick="window.resumePosHeldOrder('${escapeHtml(h.draftId)}')">Resume</button>
          <button type="button" class="pos-btn pos-btn-danger" onclick="window.discardPosHeldOrder('${escapeHtml(h.draftId)}')">Discard</button>
        `;

      return `
        <div style="display: flex; align-items: center; justify-content: space-between; padding: 12px; background: var(--bg-admin); border: 1px solid var(--border-admin); border-radius: 2px; margin-bottom: 8px;">
          <div>
            <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 4px;">
              <span style="font-weight: 700; font-size: 14px;">${escapeHtml(h.customerName)}</span>
              ${statusBadge}
              <span style="font-size: 11px; color: #ff6a00; font-weight: 700; text-transform: uppercase;">[${escapeHtml(h.orderType || 'walk_in')}]</span>
            </div>
            <div style="font-size: 11px; color: var(--text-muted);">
              ${escapeHtml(h.registerId || 'Register')} • ${h.itemCount} items • Held at ${h.timestamp} • $${Number(h.grandTotal).toFixed(2)}
            </div>
          </div>
          <div style="display: flex; gap: 8px;">
            ${actionButtons}
          </div>
        </div>
      `;
    }).join('');
  }

  overlay.classList.add('active');
}

export async function resumePosHeldOrder(draftId) {
  if (posState.cart.lines.length > 0) {
    if (!confirm('Resume held ticket? Current un-held ticket items will be replaced.')) return;
  }

  // Concurrency check against Cloud Drafts
  if (posState.isOnline) {
    try {
      const res = await callPosFunction('claimPosDraft', { draftId, registerId: posState.device.id });
      if (res && res.draft) {
        const cd = res.draft;
        posState.cart.lines = cd.lines || [];
        posState.cart.customerName = cd.customerName || '';
        posState.cart.customerPhone = cd.customerPhoneMasked || '';
        posState.cart.orderType = cd.orderType || 'walk_in';
        posState.cart.scheduledTime = cd.scheduledTime || null;
        posState.cart.notes = cd.notes || '';
        posState.cart.discountPercent = cd.discountPercent || 0;
        posState.cart.discountAmount = cd.discountAmount || 0;
        posState.cart.tipPercent = cd.tipPercent || 0;
        posState.cart.customTip = cd.customTip || 0;
        posState.cart.activeDraftId = draftId;

        posState.heldOrders = posState.heldOrders.filter(h => h.draftId !== draftId);
        savePosHeldOrders();
        updatePosHeldBadge();
        closePosHeldModal();
        renderPosCart();
        return;
      }
    } catch (err) {
      alert(`Cannot resume ticket: ${err.message}`);
      return;
    }
  }

  // Fallback to local held ticket if offline
  const idx = posState.heldOrders.findIndex(h => h.draftId === draftId);
  if (idx !== -1) {
    const held = posState.heldOrders[idx];
    posState.cart = JSON.parse(JSON.stringify(held.cart));
    posState.cart.activeDraftId = draftId;
    posState.heldOrders.splice(idx, 1);
    savePosHeldOrders();
    updatePosHeldBadge();
    closePosHeldModal();
    renderPosCart();
  }
}

export async function discardPosHeldOrder(draftId) {
  if (!confirm('Discard this held ticket?')) return;

  if (posState.isOnline) {
    try {
      await callPosFunction('cancelPosDraft', { draftId });
    } catch (e) {
      console.warn('[POS] Cancel cloud draft error:', e.message);
    }
  }

  posState.heldOrders = posState.heldOrders.filter(h => h.draftId !== draftId);
  posState.cloudDrafts = posState.cloudDrafts.filter(h => h.draftId !== draftId);
  savePosHeldOrders();
  updatePosHeldBadge();
  openPosHeldModal();
}

export function closePosHeldModal() {
  if (typeof document === 'undefined') return;
  const overlay = document.getElementById('pos-held-modal');
  if (overlay) overlay.classList.remove('active');
}

export function savePosHeldOrders() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(POS_HELD_DRAFTS_KEY, JSON.stringify(posState.heldOrders));
    }
  } catch (e) {}
}

export function loadPosHeldOrders() {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(POS_HELD_DRAFTS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        // Prune expired drafts (older than 24h)
        const now = Date.now();
        posState.heldOrders = Array.isArray(parsed) ? parsed.filter(d => !d.expiresAt || d.expiresAt > now) : [];
        updatePosHeldBadge();
        return;
      }
    }
    // Migration fallback for legacy session drafts
    if (typeof sessionStorage !== 'undefined') {
      const sessRaw = sessionStorage.getItem('pos_held_orders');
      if (sessRaw) {
        const sessParsed = JSON.parse(sessRaw);
        posState.heldOrders = Array.isArray(sessParsed) ? sessParsed.map(h => ({ ...h, draftId: h.heldId || 'draft_' + Date.now() })) : [];
        savePosHeldOrders();
        updatePosHeldBadge();
      }
    }
  } catch (e) {}
}

function updatePosHeldBadge() {
  if (typeof document === 'undefined') return;
  const badge = document.getElementById('pos-held-badge');
  if (badge) {
    const count = posState.heldOrders.length;
    badge.textContent = count;
    badge.style.display = count > 0 ? 'inline-flex' : 'none';
  }
}

// ─── TENDER & SIMULATION MODAL (Phase 3C Google Pixel 8a Primary + Terminal Fallback) ───
export function showPosTenderModal() {
  if (posState.cart.lines.length === 0) {
    alert('Ticket is empty. Add items before tendering.');
    return;
  }

  // Guard against unverified or stale offline order entry
  if (posState.catalogMeta.status === 'sync_required') {
    alert('Cannot tender order: Initial catalog synchronization is required. Please connect to the internet to load verified prices and items.');
    return;
  }

  if (posState.catalogMeta.status === 'stale') {
    if (typeof confirm !== 'undefined' && !confirm('STALE CATALOG WARNING: The menu catalog was synchronized over 24 hours ago. Live prices or 86-ed status may have changed. Proceed with tender?')) {
      return;
    }
  }

  const financials = calculatePosFinancials(posState.cart, posState.taxRate);
  const overlay = document.getElementById('pos-tender-modal');
  const body = document.getElementById('pos-tender-modal-body');
  if (!overlay || !body) return;

  const orderType = posState.cart.orderType || 'walk_in';
  const custName = posState.cart.customerName.trim() || 'Walk-in Guest';

  body.innerHTML = `
    <div style="background: rgba(255, 106, 0, 0.08); border: 1px solid #ff6a00; padding: 12px; border-radius: 2px; margin-bottom: 12px;">
      <div style="display: flex; justify-content: space-between; align-items: center;">
        <strong style="color: #ff6a00; font-size: 13px; text-transform: uppercase;">${escapeHtml(orderType)} Order</strong>
        <span style="font-size: 11px; color: var(--text-muted);">${escapeHtml(custName)}</span>
      </div>
      <p style="font-size: 11px; color: var(--text-muted); margin: 4px 0 0 0;">
        Customer Terminal: <strong>Google Pixel 8a</strong> (Primary) • <strong>Square Terminal</strong> (Fallback)
      </p>
    </div>
    <div style="display: flex; justify-content: space-between; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--border-admin);">
      <span style="font-size: 13px; font-weight: 700;">Authoritative Total (CDTFA 10.25% Tax)</span>
      <span style="font-size: 20px; font-weight: 800; color: #ff6a00;">$${financials.grandTotal.toFixed(2)}</span>
    </div>

    <!-- Primary Action: Charge on Google Pixel 8a -->
    <div style="margin-top: 14px;">
      <button type="button" class="pos-btn pos-btn-primary" style="width: 100%; min-height: 52px; font-size: 14px; font-weight: 800; letter-spacing: 0.5px;" onclick="window.chargeOnPixel8a()">
        CHARGE ON PIXEL 8A TERMINAL ➔
      </button>
    </div>

    <!-- Secondary Fallbacks -->
    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 10px;">
      <button type="button" class="pos-btn" style="min-height: 44px; font-size: 12px; font-weight: 700;" onclick="window.chargeOnSquareTerminal()">
        Pay with Square Terminal
      </button>
      <button type="button" class="pos-btn" style="min-height: 44px; font-size: 12px; font-weight: 700;" onclick="window.simulatePaymentSuccess('Cash')">
        Tender Cash & Dispatch
      </button>
    </div>

    <div style="margin-top: 14px; text-align: center; border-top: 1px dashed var(--border-admin); padding-top: 10px; display: flex; justify-content: center; gap: 16px;">
      <button type="button" class="pos-btn" style="background: transparent; border: none; font-size: 11px; color: var(--text-muted); text-decoration: underline; cursor: pointer;" onclick="window.openPosPairModal()">
        Pair Pixel 8a (${escapeHtml(posState.pairedCustomerDeviceId || 'pixel8a_terminal_01')})
      </button>
      <button type="button" class="pos-btn" style="background: transparent; border: none; font-size: 11px; color: var(--text-muted); text-decoration: underline; cursor: pointer;" onclick="window.openPosTerminalPairModal()">
        Pair Square Terminal
      </button>
    </div>
  `;

  overlay.classList.add('active');
}

// ─── PHASE 3C/3E: CUSTOMER DISPLAY & PIXEL 8A LIVE SYNCHRONIZATION ─────────
export const POS_DEVICE_API_BASE = getPosDeviceApiBase();
if (typeof window !== 'undefined') {
  window.POS_DEVICE_API_BASE = POS_DEVICE_API_BASE;
  window.POS_FIREBASE_PROJECT_ID = currentProjectId;
  console.log(`[POS] Initialized backend targeting: ${currentProjectId} (${POS_DEVICE_API_BASE})`);
}
let pixelSyncPollingInterval = null;
let customerDisplayPollerStarted = false;

export async function recoverActiveSessionFromServer() {
  if (typeof fetch === 'undefined' || isPosProductionLocked()) return;
  try {
    const deviceId = posState.pairedCustomerDeviceId || 'pixel8a_terminal_01';
    const res = await fetch(`${POS_DEVICE_API_BASE}/status?deviceId=${encodeURIComponent(deviceId)}`);
    if (!res.ok) return;
    const data = await res.json();
    if (data.success && data.liveSession) {
      const s = data.liveSession;
      if (s.status && s.status !== 'WELCOME_IDLE' && s.status !== 'CANCELLED') {
        console.log('[POS Recovery] Reconstructed active session from backend:', s.sessionId, s.status);
        if (typeof logPosDiagnosticEvent === 'function') {
          logPosDiagnosticEvent('info', `Active checkout session restored from server: ${s.sessionId} (${s.status})`);
        }
        if (Array.isArray(s.lines) && s.lines.length > 0 && posState.cart.lines.length === 0) {
          posState.cart.lines = s.lines;
          posState.cart.orderType = s.orderType || 'walk_in';
          posState.cart.customerName = s.customerName || '';
          posState.cart.customTip = typeof s.tipAmount === 'number' ? s.tipAmount : 0;
          posState.cart.tipPercent = null;
          if (s.financials) {
            posState.cart.discountAmount = s.financials.discountTotal || 0;
          }
          renderPosOrderDetailsFields();
        }
        if (!posState.customerDisplay) {
          posState.customerDisplay = {};
        }
        posState.customerDisplay.status = s.status;
        posState.customerDisplay.paymentStatus = s.paymentStatus || (s.status === 'PAYMENT_SUCCESS' ? 'PAID' : 'UNPAID');
        posState.customerDisplay.completedOrderId = s.completedOrderId || null;
        posState.customerDisplay.paymentDetails = s.paymentDetails || null;
        posState.customerDisplay.finalTotal = s.finalTotal || 0;
        posState.customerDisplay.tipAmount = s.tipAmount || 0;
        posState.customerDisplay.tipRevision = s.tipRevision || 0;
        renderPosCart();
        return;
      }
    }
  } catch (err) {
    console.warn('[POS Recovery] Server session recovery warning:', err.message);
  }
  broadcastCartToCustomerDisplay();
}

export async function broadcastCartToCustomerDisplay() {
  if (typeof fetch === 'undefined' || isPosProductionLocked()) return;
  try {
    const payload = {
      deviceId: posState.pairedCustomerDeviceId || 'pixel8a_terminal_01',
      lines: posState.cart.lines,
      discountPercent: posState.cart.discountPercent,
      discountAmount: posState.cart.discountAmount,
      orderType: posState.cart.orderType,
      customerName: posState.cart.customerName
    };
    await fetch(`${POS_DEVICE_API_BASE}/cart/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  } catch (err) {
    // Cloud sync transient network error
  }
}

export function startPosCustomerDisplayPoller() {
  if (typeof window === 'undefined' || customerDisplayPollerStarted || isPosProductionLocked()) return;
  customerDisplayPollerStarted = true;

  setInterval(async () => {
    try {
      if (isPosProductionLocked()) return;
      const deviceId = posState.pairedCustomerDeviceId || 'pixel8a_terminal_01';
      const res = await fetch(`${POS_DEVICE_API_BASE}/status?deviceId=${deviceId}`);
      if (!res.ok) {
        if (posState.customerDisplay) {
          posState.customerDisplay.isPixelConnected = false;
          const badge = document.getElementById('pos-pixel-badge');
          if (badge) {
            badge.className = 'pos-status-indicator offline';
            badge.textContent = 'Pixel 8a Offline';
          }
        }
        return;
      }
      const data = await res.json();
      if (!data.success) return;

      if (!posState.customerDisplay) {
        posState.customerDisplay = { status: 'IDLE', isPixelConnected: false };
      }

      const live = data.liveSession;
      const prevStatus = posState.customerDisplay.status;
      const prevPaymentStatus = posState.customerDisplay.paymentStatus;
      const prevConnected = posState.customerDisplay.isPixelConnected;

      posState.customerDisplay.isPixelConnected = Boolean(data.isDeviceConnected);

      // CRITICAL REQUIREMENT (PART 7): The paid order must remain paid on the cashier POS even if
      // Pixel resets, customer taps Done, or Wi-Fi reconnects. Never replace a verified PAID order with
      // an unpaid session because of a stale frontend event. Only cashier clicking 'Start New Ticket' resets it.
      const isCurrentlyPaid = posState.customerDisplay.paymentStatus === 'PAID' || posState.customerDisplay.status === 'PAYMENT_SUCCESS' || posState.cart.paymentStatus === 'PAID';
      if (isCurrentlyPaid && live?.paymentStatus !== 'PAID' && live?.status !== 'PAYMENT_SUCCESS' && posState.cart.lines.length > 0) {
        // Retain verified PAID state on the Cashier POS until cashier explicitly starts new ticket
        return;
      }

      posState.customerDisplay.status = live?.status || 'IDLE';
      posState.customerDisplay.paymentStatus = live?.paymentStatus || (live?.status === 'PAYMENT_SUCCESS' ? 'PAID' : 'UNPAID');
      if (live?.completedOrderId) posState.customerDisplay.completedOrderId = live.completedOrderId;
      if (live?.paymentDetails) posState.customerDisplay.paymentDetails = live.paymentDetails;
      if (live?.finalTotal) posState.customerDisplay.finalTotal = live.finalTotal;

      let needsRender = false;

      // 1. Tip synchronization: Check if tipAmount or tipRevision changed
      if (live && (live.status === 'READY_FOR_PAYMENT' || live.status === 'WAITING_FOR_TIP' || live.status === 'PAYMENT_PROCESSING')) {
        const incomingTip = typeof live.tipAmount === 'number' ? live.tipAmount : 0;
        const currentCartTip = typeof posState.cart.customTip === 'number' ? posState.cart.customTip : 0;
        const tipChanged = Math.abs(currentCartTip - incomingTip) > 0.001;
        const revChanged = live.tipRevision && posState.customerDisplay.tipRevision !== live.tipRevision;

        if (tipChanged || revChanged) {
          posState.cart.customTip = incomingTip;
          posState.cart.tipPercent = null;
          posState.customerDisplay.tipRevision = live.tipRevision || 0;
          posState.customerDisplay.tipAmount = incomingTip;
          needsRender = true;
        }
      }

      // 2. Status change synchronization
      if (live?.status !== prevStatus || live?.paymentStatus !== prevPaymentStatus) {
        needsRender = true;
        if (live?.status === 'PAYMENT_SUCCESS' || live?.paymentStatus === 'PAID') {
          posState.cart.paymentStatus = 'PAID';
          if (typeof window.showPosToast === 'function') {
            window.showPosToast(`Payment approved ($${(live.finalTotal || 0).toFixed(2)}) • Order #${live.completedOrderId || ''}`, false);
          }
        }
      }

      if (needsRender) {
        renderPosCart();
      }

      // ─── Phase 2 & Build 11: Real-Time Cashier Promotion Approval ───
      const promoReq = data.liveSession?.promotionRequest;
      if (promoReq && promoReq.status === 'PENDING_APPROVAL') {
        renderCashierPromotionApprovalModal(promoReq, data.liveSession);
      } else {
        closeCashierPromotionApprovalModal();
      }

      // Check edit request from customer on Pixel 8a
      if (data.liveSession?.editRequested) {
        showCashierEditNotificationBanner();
      }

      if (Boolean(data.isDeviceConnected) !== prevConnected) {
        const badge = document.getElementById('pos-pixel-badge');
        if (badge) {
          badge.className = `pos-status-indicator ${data.isDeviceConnected ? 'online' : 'offline'}`;
          badge.textContent = data.isDeviceConnected ? 'Pixel 8a Connected' : 'Pixel 8a Offline';
        }
      }
    } catch (e) {
      if (posState.customerDisplay) {
        posState.customerDisplay.isPixelConnected = false;
        const badge = document.getElementById('pos-pixel-badge');
        if (badge) {
          badge.className = 'pos-status-indicator offline';
          badge.textContent = 'Pixel 8a Offline';
        }
      }
    }
  }, 1000);
}

export async function startNewOrderAfterPayment() {
  clearPosCart(false);
  try {
    const deviceId = posState.pairedCustomerDeviceId || 'pixel8a_terminal_01';
    await fetch(`${POS_DEVICE_API_BASE}/session/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId })
    });
  } catch (e) {
    // transient
  }
  if (posState.customerDisplay) {
    posState.customerDisplay.status = 'WELCOME_IDLE';
    posState.customerDisplay.paymentStatus = 'UNPAID';
    posState.customerDisplay.completedOrderId = null;
    posState.customerDisplay.paymentDetails = null;
    posState.customerDisplay.finalTotal = 0;
    posState.customerDisplay.tipAmount = 0;
  }
  renderPosCart();
}
window.startNewOrderAfterPayment = startNewOrderAfterPayment;

export function pairPixelTerminal() {
  if (isPosProductionLocked()) {
    showProductionPaymentsDisabledModal('pairing');
    return;
  }
  openPosPairModal();
}

// ─── BUILD 11: CASHIER PROMOTIONAL APPROVAL MODAL & HANDLERS ────────────────

export function renderCashierPromotionApprovalModal(promoReq, liveSession) {
  let modal = document.getElementById('pos-promo-approval-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'pos-promo-approval-modal';
    modal.style.position = 'fixed';
    modal.style.inset = '0';
    modal.style.background = 'rgba(0, 0, 0, 0.6)';
    modal.style.zIndex = '99999';
    modal.style.display = 'flex';
    modal.style.alignItems = 'center';
    modal.style.justifyContent = 'center';
    document.body.appendChild(modal);
  }

  const isFreeDrink = promoReq.type === 'free_drink';
  const rewardTitle = isFreeDrink ? `FREE DRINK: ${promoReq.drinkName || "Bigi's Doogh"}` : '$2.00 OFF Order Discount';
  const origTotal = liveSession?.financials?.baseSubtotal || 0;
  const newTotal = isFreeDrink ? origTotal : Math.max(0, origTotal - 2.00);

  modal.innerHTML = `
    <div style="width: 440px; max-width: 90vw; padding: 22px; background: #FFFFFF; border-radius: 8px; border: 2px solid #F97316;">
      <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 14px; border-bottom: 1px solid #E5E7EB; padding-bottom: 10px;">
        <div style="display: flex; align-items: center; gap: 8px;">
          <span style="background: #F97316; color: #FFFFFF; font-size: 11px; font-weight: 800; padding: 3px 8px; border-radius: 4px;">CUSTOMER PROMOTION</span>
          <h3 style="margin: 0; font-size: 16px; font-weight: 800; color: #111827;">Reward Approval</h3>
        </div>
        <span style="font-size: 11px; color: #6B7280; font-weight: 600;">Pixel 8a</span>
      </div>

      <div style="background: #FFF7ED; border: 1px solid #FFEDD5; border-radius: 6px; padding: 12px; margin-bottom: 14px;">
        <div style="font-size: 11px; color: #EA580C; font-weight: 700; text-transform: uppercase;">Customer Selection</div>
        <div style="font-size: 17px; color: #C2410C; font-weight: 800; margin-top: 2px;">${rewardTitle}</div>
        ${isFreeDrink ? `<div style="font-size: 12px; color: #4B5563; margin-top: 3px;">Selected Item: <strong>${promoReq.drinkName}</strong> (Menu Price: $${(promoReq.drinkPrice || 4.99).toFixed(2)})</div>` : ''}
      </div>

      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 14px; font-size: 13px;">
        <div style="background: #F3F4F6; padding: 10px; border-radius: 6px; border: 1px solid #E5E7EB;">
          <div style="color: #6B7280; font-size: 11px; font-weight: 600;">Original Subtotal</div>
          <div style="font-weight: 700; color: #111827; font-size: 16px; margin-top: 2px;">$${origTotal.toFixed(2)}</div>
        </div>
        <div style="background: #F0FDF4; border: 1px solid #86EFAC; padding: 10px; border-radius: 6px;">
          <div style="color: #15803D; font-size: 11px; font-weight: 600;">Updated Subtotal</div>
          <div style="font-weight: 800; color: #15803D; font-size: 16px; margin-top: 2px;">$${newTotal.toFixed(2)}</div>
        </div>
      </div>

      <div style="margin-bottom: 16px;">
        <label style="display: block; font-size: 11px; font-weight: 700; color: #4B5563; margin-bottom: 4px;">Manager PIN (If Required):</label>
        <input type="password" id="pos-promo-manager-pin" placeholder="Enter PIN (optional)" maxlength="6" style="width: 100%; height: 38px; padding: 0 10px; border: 1px solid #D1D5DB; border-radius: 4px; font-size: 14px; box-sizing: border-box;">
      </div>

      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
        <button type="button" class="pos-btn" style="height: 44px; background: #FEF2F2; color: #DC2626; border: 1px solid #FCA5A5; font-weight: 700; font-size: 13px; border-radius: 4px; cursor: pointer;" onclick="window.cashierRejectPromotion()">
          Reject Reward
        </button>
        <button type="button" class="pos-btn" style="height: 44px; background: #16A34A; color: #FFFFFF; border: none; font-weight: 800; font-size: 13px; border-radius: 4px; cursor: pointer;" onclick="window.cashierApprovePromotion()">
          Approve Reward ✓
        </button>
      </div>
    </div>
  `;
  modal.style.display = 'flex';
}

export function closeCashierPromotionApprovalModal() {
  const modal = document.getElementById('pos-promo-approval-modal');
  if (modal) {
    modal.style.display = 'none';
  }
}

export function showCashierEditNotificationBanner() {
  let banner = document.getElementById('pos-edit-req-banner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'pos-edit-req-banner';
    banner.style.background = '#FFFBEB';
    banner.style.border = '1px solid #F59E0B';
    banner.style.color = '#B45309';
    banner.style.padding = '8px 12px';
    banner.style.fontSize = '12px';
    banner.style.fontWeight = '700';
    banner.style.borderRadius = '4px';
    banner.style.margin = '8px 0';
    banner.style.display = 'flex';
    banner.style.alignItems = 'center';
    banner.style.justifyContent = 'space-between';
    banner.innerHTML = `
      <span>Customer requested order assistance on Pixel 8a. Modify items as requested.</span>
      <button type="button" style="background: none; border: none; color: #B45309; font-weight: bold; cursor: pointer; padding: 2px 6px;" onclick="this.parentElement.remove()">✕</button>
    `;
    const container = document.getElementById('pos-cart-panel') || document.querySelector('.pos-cart') || document.body;
    container.prepend(banner);
  }
}

if (typeof window === 'undefined') {
  globalThis.window = globalThis;
}
if (typeof window !== 'undefined') {
  window.cashierApprovePromotion = async function() {
    try {
      const pinInput = document.getElementById('pos-promo-manager-pin');
      const managerPin = pinInput ? pinInput.value.trim() : '';
      const deviceId = posState.pairedCustomerDeviceId || 'pixel8a_terminal_01';
      const res = await fetch(`${POS_DEVICE_API_BASE}/promotion/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId,
          approvedBy: posState.device?.employeeName || 'Cashier',
          managerPin
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        closeCashierPromotionApprovalModal();
        if (data.linesCount && posState.syncCustomerDisplay) {
          posState.syncCustomerDisplay();
        }
      } else {
        alert(data.error || 'Failed to approve promotion');
      }
    } catch (e) {
      alert('Network error approving promotion');
    }
  };

  window.cashierRejectPromotion = async function() {
    try {
      const deviceId = posState.pairedCustomerDeviceId || 'pixel8a_terminal_01';
      await fetch(`${POS_DEVICE_API_BASE}/promotion/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId,
          rejectedBy: posState.device?.employeeName || 'Cashier',
          reason: 'Declined by cashier'
        })
      });
      closeCashierPromotionApprovalModal();
    } catch (e) {
      closeCashierPromotionApprovalModal();
    }
  };
}

export async function cancelPixelCheckout() {
  if (isPosProductionLocked()) return;
  try {
    const deviceId = posState.pairedCustomerDeviceId || 'pixel8a_terminal_01';
    await fetch(`${POS_DEVICE_API_BASE}/checkout/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId })
    });
  } catch (e) {}

  if (!posState.customerDisplay) posState.customerDisplay = {};
  posState.customerDisplay.status = 'IDLE';
  posState.activeCheckoutSessionId = null;
  renderPosCart();
}

export async function payWithSquareTerminalFallback() {
  if (isPosProductionLocked()) {
    showProductionPaymentsDisabledModal('terminal');
    return;
  }

  if (posState.cart.lines.length === 0) {
    alert('Please add items to ticket first.');
    return;
  }
  // Anti-double-charge check: verify no in-flight Square authorization on Pixel 8a
  if (posState.customerDisplay?.status === 'PAYMENT_PROCESSING') {
    alert('Cannot switch payment device: Customer has already tapped card on Pixel 8a and payment authorization is in-flight. Wait for confirmation or decline to avoid double charges.');
    return;
  }

  // Safely cancel customer checkout on phone
  await cancelPixelCheckout();

  // Open Square Terminal tender
  showPosTenderModal();
  chargeOnSquareTerminal();
}

export async function chargeOnPixel8a() {
  if (isPosProductionLocked()) {
    showProductionPaymentsDisabledModal('checkout');
    return;
  }

  if (posState.cart.lines.length === 0) return;

  const orderType = posState.cart.orderType || 'walk_in';
  const customerName = posState.cart.customerName.trim() || 'Walk-in Guest';
  const deviceId = posState.pairedCustomerDeviceId || 'pixel8a_terminal_01';

  closePosTenderModal();

  // Direct call to authenticated HTTPS Firebase Cloud Function endpoint
  try {
    const res = await fetch(`${POS_DEVICE_API_BASE}/checkout/charge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId,
        lines: posState.cart.lines,
        discountPercent: posState.cart.discountPercent,
        discountAmount: posState.cart.discountAmount,
        orderType,
        customerName
      })
    });
    const data = await res.json();
    if (data.success) {
      if (!posState.customerDisplay) posState.customerDisplay = {};
      posState.customerDisplay.status = 'WAITING_FOR_TIP';
      posState.activeCheckoutSessionId = data.sessionId;
      renderPosCart();
      return;
    } else {
      alert(`Checkout error: ${data.error || 'Failed to initiate customer checkout'}`);
    }
  } catch (syncErr) {
    console.error('[POS Sync] Cloud sync error:', syncErr.message);
    alert(`Checkout error: Unable to contact POS Cloud Service (${syncErr.message})`);
  }
}

function startPixelSyncListener(sessionId) {
  if (pixelSyncPollingInterval) clearInterval(pixelSyncPollingInterval);

  const fetchStatus = async () => {
    try {
      const res = await callPosFunction('getPosCheckoutSession', { sessionId });
      if (res && res.session) {
        posState.activeCheckoutSession = res.session;
        renderPixelSyncModal(res.session);

        // If completed or cancelled, handle exit
        if (res.session.status === 'PAYMENT_SUCCESS') {
          clearInterval(pixelSyncPollingInterval);
          setTimeout(() => {
            alert(`[PAYMENT APPROVED ON PIXEL 8A]\nOrder #${res.session.completedOrderId || 'pos_order'} confirmed and released to Kitchen (KDS)!\nGrand Total: $${(res.session.finalTotal || res.session.financials.grandTotal).toFixed(2)}`);
            closePosPixelSyncModal();
            clearPosCart(false);
          }, 1000);
        } else if (res.session.status === 'CANCELLED' || res.session.status === 'EXPIRED') {
          clearInterval(pixelSyncPollingInterval);
        }
      }
    } catch (e) {
      console.warn('[POS Sync] Polling error:', e.message);
    }
  };

  fetchStatus();
  pixelSyncPollingInterval = setInterval(fetchStatus, 1500);
}

export function renderPixelSyncModal(session) {
  const syncBody = document.getElementById('pos-pixel-sync-modal-body');
  if (!syncBody) return;

  const f = session.financials || {};
  const status = session.status || 'WAITING_FOR_TIP';
  const tipAmount = typeof session.tipAmount === 'number' ? session.tipAmount : 0;
  const grandTotal = typeof session.finalTotal === 'number' ? session.finalTotal : (f.grandTotal || 0);

  let statusBadgeHtml = '';
  let statusText = '';

  if (status === 'WAITING_FOR_TIP') {
    statusBadgeHtml = `<span class="pos-sync-status-badge waiting">Customer Selecting Tip</span>`;
    statusText = 'The customer is currently reviewing their order and selecting a tip on the Pixel 8a.';
  } else if (status === 'READY_FOR_PAYMENT') {
    statusBadgeHtml = `<span class="pos-sync-status-badge ready">Tip Selected: $${tipAmount.toFixed(2)} • Awaiting Tap</span>`;
    statusText = `Customer selected tip ($${tipAmount.toFixed(2)}). Pixel 8a is waiting for card/phone tap.`;
  } else if (status === 'PAYMENT_PROCESSING') {
    statusBadgeHtml = `<span class="pos-sync-status-badge processing">Card Tapped • Authorizing</span>`;
    statusText = 'NFC card tapped on Pixel 8a. Verifying cryptographic payment authorization...';
  } else if (status === 'PAYMENT_SUCCESS') {
    statusBadgeHtml = `<span class="pos-sync-status-badge success">Payment Approved</span>`;
    statusText = 'Payment authorized! Creating official order and releasing ticket to KDS...';
  } else if (status === 'PAYMENT_DECLINED') {
    statusBadgeHtml = `<span class="pos-sync-status-badge declined">Card Declined</span>`;
    statusText = 'Card was declined on Pixel 8a. Customer is retrying or selecting another tender.';
  } else if (status === 'CANCELLED') {
    statusBadgeHtml = `<span class="pos-sync-status-badge declined">Session Cancelled</span>`;
    statusText = 'Session was cancelled. Pixel 8a returned to Idle.';
  } else if (status === 'EXPIRED') {
    statusBadgeHtml = `<span class="pos-sync-status-badge disconnected">Session Expired</span>`;
    statusText = 'Session exceeded 8-minute TTL and expired.';
  }

  syncBody.innerHTML = `
    <div style="text-align: center; margin-bottom: 16px;">
      ${statusBadgeHtml}
      <p style="font-size: 12px; color: var(--text-muted); margin: 8px 0 0 0;">${statusText}</p>
    </div>

    <div class="pos-sync-card">
      <div style="font-size: 11px; text-transform: uppercase; font-weight: 700; color: #ff6a00; margin-bottom: 8px;">Order Summary (Pre-Tax Calculation)</div>
      <div class="pos-sync-line-row">
        <span>Food Subtotal</span>
        <span>$${(f.discountedSubtotal || 0).toFixed(2)}</span>
      </div>
      <div class="pos-sync-line-row">
        <span>Sales Tax (CDTFA 10.25%)</span>
        <span>$${(f.salesTax || 0).toFixed(2)}</span>
      </div>
      <div class="pos-sync-line-row">
        <span>Customer Tip (Pre-tax)</span>
        <span style="color: ${tipAmount > 0 ? '#ff6a00' : 'inherit'}; font-weight: ${tipAmount > 0 ? '700' : 'normal'};">
          $${tipAmount.toFixed(2)}
        </span>
      </div>
      <div class="pos-sync-line-row" style="font-size: 16px; font-weight: 800; color: #ff6a00; border-top: 1px solid var(--border-admin); padding-top: 8px; margin-top: 4px;">
        <span>Current Total</span>
        <span>$${grandTotal.toFixed(2)}</span>
      </div>
    </div>

    <div style="display: flex; justify-content: space-between; align-items: center; font-size: 11px; color: var(--text-muted); margin-top: 8px;">
      <span>Device: <strong>${escapeHtml(session.deviceId || 'Pixel 8a')}</strong></span>
      <span>Quote: <code>${escapeHtml(session.quoteVersion || 'n/a')}</code></span>
    </div>

    <!-- In-flight Cashier Controls -->
    ${status === 'WAITING_FOR_TIP' || status === 'READY_FOR_PAYMENT' ? `
      <div style="margin-top: 14px; display: flex; gap: 8px;">
        <button type="button" class="pos-btn" style="flex: 1; font-size: 12px; font-weight: 700;" onclick="window.updateOrderOnPhone()">
          Update Order on Phone
        </button>
      </div>
    ` : ''}
  `;
}

export async function updateOrderOnPhone() {
  if (!posState.activeCheckoutSessionId) return;

  try {
    const res = await callPosFunction('updatePosCheckoutSession', {
      sessionId: posState.activeCheckoutSessionId,
      lines: posState.cart.lines,
      discountPercent: posState.cart.discountPercent,
      discountAmount: posState.cart.discountAmount
    });

    if (res && res.status === 'UPDATED') {
      alert('[ORDER UPDATED ON PIXEL 8A]\nCart modifications sent to Pixel 8a. Old quote invalidated; customer screen refreshed.');
    }
  } catch (err) {
    alert(`Could not update phone session: ${err.message}`);
  }
}

export async function cancelPixelCheckoutSession() {
  if (!posState.activeCheckoutSessionId) {
    closePosPixelSyncModal();
    return;
  }

  if (pixelSyncPollingInterval) clearInterval(pixelSyncPollingInterval);

  try {
    await callPosFunction('cancelPosCheckoutSession', {
      sessionId: posState.activeCheckoutSessionId
    });
  } catch (e) {
    console.warn('[POS] Cancel session warning:', e.message);
  }

  posState.activeCheckoutSessionId = null;
  posState.activeCheckoutSession = null;
  closePosPixelSyncModal();
}

export async function fallbackToSquareTerminal() {
  if (typeof confirm !== 'undefined' && !confirm('Switch to Square Terminal Fallback?\nThe active customer session on Google Pixel 8a will be canceled and the charge will be sent directly to Square Terminal.')) {
    return;
  }
  await cancelPixelCheckoutSession();
  await chargeOnSquareTerminal();
}

// ─── PHASE 3E: SQUARE TERMINAL FALLBACK CHECKOUT & SYNCHRONIZATION ─────────
let terminalSyncPollingInterval = null;

export async function chargeOnSquareTerminal() {
  if (posState.cart.lines.length === 0) {
    alert('Ticket is empty. Add items before tendering.');
    return;
  }

  if (posState.catalogMeta.status === 'sync_required') {
    alert('Cannot tender order: Initial catalog synchronization is required. Please connect to the internet to load verified prices and items.');
    return;
  }

  const orderType = posState.cart.orderType || 'walk_in';
  const customerName = posState.cart.customerName.trim() || 'Walk-in Guest';
  const draftId = posState.cart.activeDraftId || ('draft_' + posState.device.id + '_' + Date.now());

  closePosTenderModal();
  closePosPixelSyncModal();

  const termOverlay = document.getElementById('pos-terminal-sync-modal');
  const termBody = document.getElementById('pos-terminal-sync-modal-body');
  if (termOverlay && termBody) {
    termBody.innerHTML = `
      <div style="text-align: center; padding: 24px;">
        <div class="pos-sync-status-badge waiting">CONNECTING TO SQUARE TERMINAL...</div>
        <p style="font-size: 12px; color: var(--text-muted); margin-top: 12px;">Pushing order to Square Terminal hardware...</p>
      </div>
    `;
    termOverlay.classList.add('active');
  }

  try {
    const res = await callPosFunction('createSquareTerminalCheckout', {
      registerId: posState.device.id,
      draftId,
      lines: posState.cart.lines,
      discountPercent: posState.cart.discountPercent,
      discountAmount: posState.cart.discountAmount,
      tipPercent: posState.cart.tipPercent,
      customTip: posState.cart.customTip,
      orderType,
      customerName,
      notes: posState.cart.notes
    });

    if (res && res.checkoutId) {
      posState.activeTerminalCheckoutId = res.checkoutId;
      posState.activeTerminalCheckout = {
        checkoutId: res.checkoutId,
        status: res.status || 'PENDING',
        finalTotal: res.finalTotal,
        baseCents: res.baseCents,
        tipCents: res.tipCents,
        deviceId: res.deviceId
      };

      startTerminalSyncListener(res.checkoutId);
    }
  } catch (err) {
    alert(`Square Terminal checkout failed: ${err.message}`);
    closePosTerminalSyncModal();
  }
}

function startTerminalSyncListener(checkoutId) {
  if (terminalSyncPollingInterval) clearInterval(terminalSyncPollingInterval);

  const fetchStatus = async () => {
    try {
      const res = await callPosFunction('getSquareTerminalCheckoutStatus', { checkoutId });
      if (res && res.status) {
        renderTerminalSyncModal(res);

        if (res.status === 'COMPLETED') {
          clearInterval(terminalSyncPollingInterval);
          setTimeout(() => {
            alert(`[PAYMENT APPROVED ON SQUARE TERMINAL]\nSandbox Payment Recorded!\nOrder #${res.orderId || 'term_order'} confirmed and released with strict sandbox quarantine.\nGrand Total: $${Number(res.finalTotal || posState.activeTerminalCheckout?.finalTotal || 0).toFixed(2)}`);
            closePosTerminalSyncModal();
            clearPosCart(false);
          }, 800);
        } else if (res.status === 'CANCELED') {
          clearInterval(terminalSyncPollingInterval);
        }
      }
    } catch (e) {
      console.warn('[Terminal Sync] Polling error:', e.message);
    }
  };

  fetchStatus();
  terminalSyncPollingInterval = setInterval(fetchStatus, 1500);
}

export function renderTerminalSyncModal(checkout) {
  const termBody = document.getElementById('pos-terminal-sync-modal-body');
  if (!termBody) return;

  const status = checkout.status || 'PENDING';
  const f = posState.activeTerminalCheckout || {};
  const financials = calculatePosFinancials(posState.cart, posState.taxRate);

  let badgeHtml = '';
  let statusText = '';

  if (status === 'PENDING' || status === 'IN_FLIGHT') {
    badgeHtml = `<span class="pos-sync-status-badge waiting">AWAITING CARD / TAP ON TERMINAL</span>`;
    statusText = 'Please ask customer to tap, insert, or swipe their card on the Square Terminal.';
  } else if (status === 'COMPLETED') {
    badgeHtml = `<span class="pos-sync-status-badge success">PAYMENT APPROVED (SANDBOX)</span>`;
    statusText = `Payment approved by Square! Payment ID: ${checkout.paymentIds?.[0] || 'COMPLETED'}`;
  } else if (status === 'CANCELED') {
    badgeHtml = `<span class="pos-sync-status-badge declined">CHECKOUT CANCELED</span>`;
    statusText = `Terminal checkout was canceled (${checkout.cancelReason || 'SELLER_CANCELED'}).`;
  }

  termBody.innerHTML = `
    <div style="text-align: center; margin-bottom: 16px;">
      ${badgeHtml}
      <p style="font-size: 12px; color: var(--text-muted); margin: 8px 0 0 0;">${statusText}</p>
    </div>

    <div class="pos-sync-card">
      <div style="font-size: 11px; text-transform: uppercase; font-weight: 700; color: #ff6a00; margin-bottom: 8px;">Order Breakdown (CDTFA 10.25% Tax)</div>
      <div class="pos-sync-line-row">
        <span>Food Subtotal</span>
        <span>$${financials.discountedSubtotal.toFixed(2)}</span>
      </div>
      <div class="pos-sync-line-row">
        <span>Sales Tax (10.25%)</span>
        <span>$${financials.salesTax.toFixed(2)}</span>
      </div>
      <div class="pos-sync-line-row">
        <span>Pre-Tax Tip</span>
        <span style="color: ${financials.tipAmount > 0 ? '#ff6a00' : 'inherit'}; font-weight: ${financials.tipAmount > 0 ? '700' : 'normal'};">
          $${financials.tipAmount.toFixed(2)}
        </span>
      </div>
      <div class="pos-sync-line-row" style="font-size: 16px; font-weight: 800; color: #ff6a00; border-top: 1px solid var(--border-admin); padding-top: 8px; margin-top: 4px;">
        <span>Total Tender Amount</span>
        <span>$${financials.grandTotal.toFixed(2)}</span>
      </div>
    </div>

    <div style="display: flex; justify-content: space-between; align-items: center; font-size: 11px; color: var(--text-muted); margin-top: 8px;">
      <span>Fallback Device: <strong>Square Terminal</strong></span>
      <span>Checkout ID: <code>${escapeHtml(checkout.checkoutId || f.checkoutId || '')}</code></span>
    </div>
  `;
}

export async function cancelTerminalCheckoutSession() {
  if (!posState.activeTerminalCheckoutId) {
    closePosTerminalSyncModal();
    return;
  }

  if (terminalSyncPollingInterval) clearInterval(terminalSyncPollingInterval);

  try {
    await callPosFunction('cancelSquareTerminalCheckout', {
      checkoutId: posState.activeTerminalCheckoutId,
      reason: 'CASHIER_CANCELLED'
    });
  } catch (e) {
    console.warn('[Terminal] Cancel checkout warning:', e.message);
  }

  posState.activeTerminalCheckoutId = null;
  posState.activeTerminalCheckout = null;
  closePosTerminalSyncModal();
}

export function closePosTerminalSyncModal() {
  if (terminalSyncPollingInterval) clearInterval(terminalSyncPollingInterval);
  const overlay = document.getElementById('pos-terminal-sync-modal');
  if (overlay) overlay.classList.remove('active');
}

// ─── TERMINAL PAIRING MODAL (Square Terminal Device Code Generation) ────────
export async function openPosTerminalPairModal() {
  closePosTenderModal();

  const overlay = document.getElementById('pos-terminal-pair-modal');
  const body = document.getElementById('pos-terminal-pair-modal-body');
  if (!overlay || !body) return;

  body.innerHTML = `
    <div style="text-align: center; padding: 20px;">
      <p style="font-size: 13px; color: var(--text-muted); margin: 0 0 12px 0;">
        Generating 6-character Square Terminal pairing code...
      </p>
    </div>
  `;
  overlay.classList.add('active');

  try {
    const res = await callPosFunction('createTerminalDeviceCode', {
      registerId: posState.device.id
    });

    if (res && res.code) {
      body.innerHTML = `
        <div style="text-align: center;">
          <p style="font-size: 13px; color: var(--text-main); margin: 0 0 4px 0;">
            Sign in on your physical <strong>Square Terminal</strong> with this Device Code:
          </p>
          <div class="pos-pair-code-display">${escapeHtml(res.code)}</div>
          <div class="pos-pair-meta">
            <span>Device Code ID: <code>${escapeHtml(res.deviceCodeId || '')}</code></span>
            <span>Status: <strong>${escapeHtml(res.status || 'UNPAIRED')}</strong></span>
          </div>
          <div style="margin-top: 14px; background: rgba(255, 106, 0, 0.08); border: 1px solid #ff6a00; padding: 10px; border-radius: 2px; font-size: 11px; text-align: left; color: var(--text-muted);">
            • On Square Terminal, tap "Sign In" and enter the 6-character code above.<br>
            • Once paired, this Terminal is bound as the fallback hardware device.
          </div>
        </div>
      `;
    }
  } catch (err) {
    body.innerHTML = `
      <div style="text-align: center; padding: 16px; color: #ef4444;">
        Failed to generate Terminal device code: ${escapeHtml(err.message)}
      </div>
    `;
  }
}

export function closePosTerminalPairModal() {
  const overlay = document.getElementById('pos-terminal-pair-modal');
  if (overlay) overlay.classList.remove('active');
}

export function closePosPixelSyncModal() {
  if (pixelSyncPollingInterval) clearInterval(pixelSyncPollingInterval);
  const overlay = document.getElementById('pos-pixel-sync-modal');
  if (overlay) overlay.classList.remove('active');
}

// ─── PAIRING MODAL (Chromebook to Pixel 8a 6-digit Code Generator) ──────────
let pairCountdownTimer = null;
let pairVerificationPoller = null;

export function showProductionPaymentsDisabledModal(actionType) {
  const modal = document.getElementById('pos-production-locked-modal');
  const body = document.getElementById('pos-production-locked-modal-body');

  let actionTitle = 'Live card payments and terminal operations';
  if (actionType === 'checkout') actionTitle = 'Customer checkout on Google Pixel 8a';
  else if (actionType === 'terminal') actionTitle = 'Square Terminal checkout';
  else if (actionType === 'pairing') actionTitle = 'Customer terminal pairing';

  const html = `
    <div style="background: rgba(239, 68, 68, 0.08); border: 1px solid #ef4444; padding: 12px; border-radius: 2px; margin-bottom: 14px;">
      <div style="font-weight: 700; color: #ef4444; font-size: 13px; margin-bottom: 4px;">
        ${actionTitle} is securely disabled.
      </div>
      <div style="font-size: 12px; color: #fca5a5;">
        Production Project: <code>bigi-awasaana-7b3ce</code> (Phase 3F Gate Open)
      </div>
    </div>
    <p style="margin: 0 0 10px 0; color: var(--text-main);">
      To protect authentic customer transactions and live kitchen operations, production card payments, terminal pairing, and device APIs remain strictly locked until Phase 3F final acceptance approval.
    </p>
    <div style="background: #18181b; border: 1px solid #27272a; padding: 12px; border-radius: 2px; font-size: 12px; color: var(--text-muted); margin-bottom: 12px;">
      <div style="font-weight: 700; color: #fafafa; margin-bottom: 4px;">Testing & Development:</div>
      • Open the dedicated local development environment at <code style="color: #ff6a00;">http://localhost:5173/admin</code><br>
      • Local development connects directly to the <strong>bigi-awasaana-staging</strong> backend and your physical Google Pixel 8a in Square Sandbox mode.
    </div>
  `;

  if (body) body.innerHTML = html;
  if (modal) modal.classList.add('active');
}

export function closePosProductionLockedModal() {
  const modal = document.getElementById('pos-production-locked-modal');
  if (modal) modal.classList.remove('active');
}

export async function openPosPairModal() {
  closePosTenderModal();

  if (isPosProductionLocked()) {
    showProductionPaymentsDisabledModal('pairing');
    return;
  }

  const overlay = document.getElementById('pos-pair-modal');
  const body = document.getElementById('pos-pair-modal-body');
  if (!overlay || !body) return;

  if (pairCountdownTimer) clearInterval(pairCountdownTimer);
  if (pairVerificationPoller) clearInterval(pairVerificationPoller);

  body.innerHTML = `
    <div style="text-align: center; padding: 20px;">
      <p style="font-size: 13px; color: var(--text-muted); margin: 0 0 12px 0;">
        Generating 6-digit cryptographic pairing code for Register 1...
      </p>
    </div>
  `;
  overlay.classList.add('active');

  try {
    let res = null;
    const resp = await fetch(`${POS_DEVICE_API_BASE}/pair/code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ registerId: posState.device.id })
    });
    if (resp.ok) {
      res = await resp.json();
    } else {
      const errJson = await resp.json().catch(() => ({}));
      throw new Error(errJson.error || `HTTP ${resp.status}`);
    }

    if (res && res.code) {
      let remainingSeconds = Math.max(0, Math.round((res.expiresAt - Date.now()) / 1000));

      body.innerHTML = `
        <div style="text-align: center;">
          <p style="font-size: 13px; color: var(--text-main); margin: 0 0 4px 0;">
            Enter this 6-digit code on the <strong>Google Pixel 8a</strong> Customer App:
          </p>
          <div class="pos-pair-code-display">${res.code.slice(0, 3)} ${res.code.slice(3)}</div>
          <div class="pos-pair-meta">
            <span>Bound Register: <strong>${escapeHtml(res.registerId)}</strong></span>
            <span id="pos-pair-countdown">Expires in: <strong>${remainingSeconds}s</strong></span>
          </div>
          <div id="pos-pair-verify-status" style="margin-top: 14px; background: rgba(255, 106, 0, 0.08); border: 1px solid #ff6a00; padding: 10px; border-radius: 2px; font-size: 11px; text-align: left; color: var(--text-muted);">
            <div style="display: flex; align-items: center; gap: 6px; color: #ff6a00; font-weight: 700; margin-bottom: 4px;">
              <span style="width: 6px; height: 6px; background: #ff6a00; border-radius: 50%; display: inline-block;"></span>
              <span>Awaiting device entry &amp; heartbeat verification...</span>
            </div>
            • Single-use code expires strictly after 5 minutes.<br>
            • Upon entry, Pixel 8a receives an AES-256 KeyStore token bound to this register.
          </div>
        </div>
      `;

      if (pairCountdownTimer) clearInterval(pairCountdownTimer);
      pairCountdownTimer = setInterval(() => {
        remainingSeconds--;
        const el = document.getElementById('pos-pair-countdown');
        if (el) el.innerHTML = `Expires in: <strong>${Math.max(0, remainingSeconds)}s</strong>`;
        if (remainingSeconds <= 0) {
          clearInterval(pairCountdownTimer);
          if (pairVerificationPoller) clearInterval(pairVerificationPoller);
          body.innerHTML = `
            <div style="text-align: center; padding: 20px;">
              <h4 style="margin: 0 0 6px 0; color: #ef4444; font-size: 15px; font-weight: 800;">PAIRING CODE EXPIRED</h4>
              <p style="font-size: 12px; color: var(--text-muted); margin: 0 0 16px 0;">
                The 5-minute single-use pairing code has expired.
              </p>
              <button type="button" class="pos-btn pos-btn-primary" onclick="window.openPosPairModal()">Generate New Code</button>
            </div>
          `;
        }
      }, 1000);

      // Verify genuine device pairing & real heartbeat
      if (pairVerificationPoller) clearInterval(pairVerificationPoller);
      pairVerificationPoller = setInterval(async () => {
        try {
          const deviceId = posState.pairedCustomerDeviceId || 'pixel8a_terminal_01';
          const statResp = await fetch(`${POS_DEVICE_API_BASE}/status?deviceId=${deviceId}&registerId=${posState.device.id}`);
          if (!statResp.ok) return;
          const statData = await statResp.json();
          if (statData.success && statData.isDeviceConnected) {
            clearInterval(pairCountdownTimer);
            clearInterval(pairVerificationPoller);

            posState.customerDisplay.isPixelConnected = true;
            posState.pairedCustomerDeviceId = statData.deviceId || deviceId;
            try {
              if (typeof localStorage !== 'undefined') {
                localStorage.setItem('bigi_pos_paired_device_id', posState.pairedCustomerDeviceId);
              }
            } catch (e) {}

            renderPosCart();

            body.innerHTML = `
              <div style="text-align: center; padding: 14px;">
                <div style="display: inline-flex; align-items: center; justify-content: center; width: 48px; height: 48px; border-radius: 50%; background: rgba(34, 197, 94, 0.15); border: 1px solid #22c55e; margin-bottom: 12px; color: #22c55e; font-size: 24px;">✓</div>
                <h4 style="margin: 0 0 6px 0; color: #22c55e; font-size: 16px; font-weight: 800;">Google Pixel 8a Verified &amp; Connected</h4>
                <p style="font-size: 12px; color: var(--text-muted); margin: 0 0 16px 0;">
                  Authenticated HTTPS synchronization verified. Device heartbeat received (${Math.max(1, Math.round((Date.now() - statData.lastHeartbeatMs) / 1000))}s ago).
                </p>
                <button type="button" class="pos-btn pos-btn-primary" onclick="window.closePosPairModal()">Done</button>
              </div>
            `;
          }
        } catch (pollErr) {}
      }, 1500);
    }
  } catch (err) {
    body.innerHTML = `
      <div style="text-align: center; padding: 16px; color: #ef4444;">
        Failed to generate pairing code: ${escapeHtml(err.message)}
      </div>
    `;
  }
}

export function closePosPairModal() {
  if (pairCountdownTimer) clearInterval(pairCountdownTimer);
  if (pairVerificationPoller) clearInterval(pairVerificationPoller);
  const overlay = document.getElementById('pos-pair-modal');
  if (overlay) overlay.classList.remove('active');
}

export async function simulatePaymentSuccess(tenderType) {
  if (posState.cart.lines.length === 0) return;

  const orderType = posState.cart.orderType || 'walk_in';
  const customerName = posState.cart.customerName.trim() || 'Walk-in Guest';
  const previewTotals = calculatePosFinancials(posState.cart, posState.taxRate);
  const idempotencyKey = `pos_idem_${posState.device.id}_${posState.cart.activeDraftId || Date.now()}`;

  // If online, dispatch official order through Cloud Function
  if (posState.isOnline) {
    try {
      const payload = {
        draftId: posState.cart.activeDraftId,
        registerId: posState.device.id,
        deviceId: posState.device.id,
        clientOrderIdempotencyKey: idempotencyKey,
        orderType,
        scheduledTime: posState.cart.scheduledTime,
        customerName,
        customerPhone: posState.cart.customerPhone,
        lines: posState.cart.lines,
        discountPercent: posState.cart.discountPercent,
        discountAmount: posState.cart.discountAmount,
        tipPercent: posState.cart.tipPercent,
        customTip: posState.cart.customTip,
        previewTotals: { grandTotalCents: Math.round(previewTotals.grandTotal * 100) },
        tenderType,
        notes: posState.cart.notes
      };

      let res = await callPosFunction('submitPosOrder', payload);

      if (res && res.status === 'PRICE_MISMATCH') {
        const ok = confirm(`[PRICE MISMATCH DETECTED]\n${res.message}\n\nAuthoritative Server Total: $${res.serverTotals.grandTotal.toFixed(2)}\nCashier Preview: $${(res.previewTotals.grandTotalCents / 100).toFixed(2)}\n\nDo you want to confirm this exact total ($${res.serverTotals.grandTotal.toFixed(2)}) and proceed with tender?`);
        if (!ok) return;

        payload.confirmedGrandTotalCents = res.requiredConfirmation?.confirmedGrandTotalCents;
        payload.confirmedQuoteVersion = res.requiredConfirmation?.quoteVersion;
        res = await callPosFunction('submitPosOrder', payload);
      }

      if (res && res.orderId) {
        showPosToast(`Order #${res.orderId} dispatched to Kitchen • $${res.grandTotal.toFixed(2)} (${tenderType})`, false);
        closePosTenderModal();
        posState.cart.paymentStatus = 'PAID';
        posState.cart.paidMethod = tenderType;
        if (!posState.customerDisplay) posState.customerDisplay = {};
        posState.customerDisplay.status = 'PAYMENT_SUCCESS';
        posState.customerDisplay.paymentStatus = 'PAID';
        posState.customerDisplay.completedOrderId = res.orderId;
        posState.customerDisplay.finalTotal = res.grandTotal;
        posState.customerDisplay.paymentDetails = { method: tenderType };
        renderPosCart();
        return;
      }
    } catch (err) {
      console.warn('[POS] submitPosOrder failed, proceeding with local verified tender:', err.message);
    }
  }

  // Local / Fallback Tender Confirmation
  const localOrderId = `pos_cash_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  showPosToast(`Tender ${tenderType} recorded ($${previewTotals.grandTotal.toFixed(2)}) • Ticket #${localOrderId}`, false);
  closePosTenderModal();
  posState.cart.paymentStatus = 'PAID';
  posState.cart.paidMethod = tenderType;
  if (!posState.customerDisplay) posState.customerDisplay = {};
  posState.customerDisplay.status = 'PAYMENT_SUCCESS';
  posState.customerDisplay.paymentStatus = 'PAID';
  posState.customerDisplay.completedOrderId = localOrderId;
  posState.customerDisplay.finalTotal = previewTotals.grandTotal;
  posState.customerDisplay.paymentDetails = { method: tenderType };
  renderPosCart();
}

export function closePosTenderModal() {
  const overlay = document.getElementById('pos-tender-modal');
  if (overlay) overlay.classList.remove('active');
}

// ─── PROMPT CUSTOM TIP ─────────────────────────────────────────────────────
export function promptCustomTip() {
  const val = prompt('Enter custom tip amount in dollars (e.g. 5.00):', '5.00');
  if (val !== null) {
    const num = parseFloat(val);
    if (!isNaN(num) && num >= 0) {
      setPosTip(null, num);
    }
  }
}

// ─── HARDWARE & DEVICE SETTINGS ────────────────────────────────────────────
function loadPosDeviceSettings() {
  try {
    if (typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem('bigi_pos_device_config');
      if (stored) {
        posState.device = Object.assign(posState.device, JSON.parse(stored));
      }
      const savedDevice = localStorage.getItem('bigi_pos_paired_device_id');
      if (savedDevice) {
        posState.pairedCustomerDeviceId = savedDevice;
      }
    }
  } catch (e) {}

  const badge = document.getElementById('pos-device-badge');
  if (badge) {
    badge.textContent = posState.device.name;
  }
}

// ─── NETWORK & OFFLINE DETECTION ───────────────────────────────────────────
function setupPosNetworkListeners() {
  const updateStatus = () => {
    posState.isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    updatePosOfflineBanner();
  };

  if (typeof window === 'undefined') {
  globalThis.window = globalThis;
}
if (typeof window !== 'undefined') {
    window.addEventListener('online', updateStatus);
    window.addEventListener('offline', updateStatus);
  }
  updateStatus();
}

export function updatePosOfflineBanner() {
  if (typeof document === 'undefined') return;
  const banner = document.getElementById('pos-offline-banner');
  const ind = document.getElementById('pos-status-indicator');
  if (!banner) return;

  const status = posState.catalogMeta.status;
  const isOnline = posState.isOnline;

  if (ind) {
    if (isPosProductionLocked()) {
      ind.className = 'pos-status-indicator offline';
      ind.textContent = 'PAYMENTS LOCKED (PROD)';
    } else {
      ind.className = `pos-status-indicator ${isOnline ? 'online' : 'offline'}`;
      ind.textContent = isOnline ? 'ONLINE (STAGING)' : 'OFFLINE';
    }
  }

  if (status === 'sync_required') {
    banner.style.display = 'block';
    banner.style.background = '#ef4444';
    banner.style.color = '#ffffff';
    banner.textContent = 'INITIAL SYNC REQUIRED — Order Entry Locked Until Connected to Internet';
  } else if (!isOnline && status === 'stale') {
    banner.style.display = 'block';
    banner.style.background = '#f59e0b';
    banner.style.color = '#000000';
    const syncDate = posState.catalogMeta.lastSyncTimestamp ? new Date(posState.catalogMeta.lastSyncTimestamp).toLocaleDateString() : 'Unknown';
    banner.textContent = `STALE CACHED CATALOG WARNING — Operating on menu cached on ${syncDate} (over 24h old). Connect to sync live prices.`;
  } else if (!isOnline) {
    banner.style.display = 'block';
    banner.style.background = '#f59e0b';
    banner.style.color = '#000000';
    const syncTime = posState.catalogMeta.lastSyncTimestamp ? new Date(posState.catalogMeta.lastSyncTimestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    banner.textContent = `OFFLINE REGISTER MODE — Operating on verified cached menu synced at ${syncTime}.`;
  } else {
    banner.style.display = 'none';
  }
}

// ─── FULLSCREEN / KIOSK TOGGLE (Chromebook) ────────────────────────────────
export function togglePosFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(err => {
      console.warn('Fullscreen request failed:', err.message);
    });
  } else {
    if (document.exitFullscreen) {
      document.exitFullscreen();
    }
  }
}

// ─── KEYBOARD SHORTCUTS ────────────────────────────────────────────────────
function setupPosKeyboardShortcuts() {
  if (typeof window === 'undefined') return;
  window.addEventListener('keydown', (e) => {
    const posView = document.getElementById('pos-view');
    if (!posView || posView.style.display === 'none') return;

    // F1 or / -> Focus search
    if (e.key === 'F1' || (e.key === '/' && document.activeElement.tagName !== 'INPUT')) {
      e.preventDefault();
      const input = document.getElementById('pos-search-input');
      if (input) input.focus();
    }
    // Escape -> Clear search or close modal
    else if (e.key === 'Escape') {
      closePosModifierModal();
      closePosHeldModal();
      closePosTenderModal();
      const input = document.getElementById('pos-search-input');
      if (input && document.activeElement === input) {
        input.value = '';
        handlePosSearch('');
        input.blur();
      }
    }
    // F2 -> Clear cart
    else if (e.key === 'F2') {
      e.preventDefault();
      clearPosCart(true);
    }
    // F4 -> Hold order
    else if (e.key === 'F4') {
      e.preventDefault();
      holdPosOrder();
    }
  });
}


// ============================================================================
// WORKSTREAM 3: UNIFIED ORDERS & REGISTER MODE WORKSPACE SWITCHER
// ============================================================================

export const posOrdersState = {
  activeWorkspace: 'register', // 'register' | 'orders'
  activeFilter: 'all',
  orders: [],
  catering: [],
  selectedOrderId: null,
  selectedOrderType: 'order',
  unsubscribeOrders: null,
  unsubscribeCatering: null
};

window.switchPosWorkspace = (workspace) => {
  posOrdersState.activeWorkspace = workspace;
  const regWorkspace = document.getElementById('pos-register-workspace');
  const ordWorkspace = document.getElementById('pos-orders-workspace');
  const regTab = document.getElementById('pos-tab-register-btn');
  const ordTab = document.getElementById('pos-tab-orders-btn');
  const returnCartBtn = document.getElementById('pos-return-cart-btn');
  const searchWrapper = document.getElementById('pos-search-wrapper');

  if (workspace === 'register') {
    if (regWorkspace) regWorkspace.style.display = 'flex';
    if (ordWorkspace) ordWorkspace.style.display = 'none';
    if (regTab) regTab.classList.add('active');
    if (ordTab) ordTab.classList.remove('active');
    if (returnCartBtn) returnCartBtn.style.display = 'none';
    if (searchWrapper) searchWrapper.style.display = 'flex';
  } else {
    if (regWorkspace) regWorkspace.style.display = 'none';
    if (ordWorkspace) ordWorkspace.style.display = 'flex';
    if (regTab) regTab.classList.remove('active');
    if (ordTab) ordTab.classList.add('active');
    if (searchWrapper) searchWrapper.style.display = 'none';

    if (returnCartBtn) {
      returnCartBtn.style.display = 'inline-flex';
      const badge = document.getElementById('pos-return-cart-badge');
      if (badge) {
        const fin = typeof calculatePosFinancials === 'function' ? calculatePosFinancials(posState.cart, posState.taxRate) : { grandTotal: 0 };
        const totalAmount = fin?.grandTotal || 0;
        const itemCount = posState.cart?.lines?.length || 0;
        badge.textContent = `${itemCount} Items • $${totalAmount.toFixed(2)}`;
      }
    }
    renderPosOrdersWorkspace();
  }
};

window.exitPosRegisterMode = () => {
  document.body.classList.remove('pos-register-mode');
  if (typeof window.switchView === 'function') {
    window.switchView('dashboard-view');
  }
};

window.setPosOrdersFilter = (filterName) => {
  posOrdersState.activeFilter = filterName;
  const pills = document.querySelectorAll('.pos-fpill');
  pills.forEach(p => {
    if (p.getAttribute('data-filter') === filterName) p.classList.add('active');
    else p.classList.remove('active');
  });
  renderPosOrdersWorkspace();
};

export function startPosOrdersSubscription() {
  if (posOrdersState.unsubscribeOrders || !db) return;

  try {
    const qOrders = query(
      collection(db, 'orders'),
      orderBy('createdAt', 'desc'),
      limit(60)
    );

    posOrdersState.unsubscribeOrders = onSnapshot(qOrders, (snapshot) => {
      const list = [];
      snapshot.forEach(docSnap => {
        const d = docSnap.data();
        list.push({
          id: docSnap.id,
          ...d,
          createdAtDate: d.createdAt?.toDate ? d.createdAt.toDate() : (d.createdAt ? new Date(d.createdAt) : new Date())
        });
      });
      posOrdersState.orders = list;
      updatePosOrdersBadges();
      if (posOrdersState.activeWorkspace === 'orders') {
        renderPosOrdersWorkspace();
      }
    }, (err) => {
      console.warn('[POS Orders] Listener error:', err.message);
    });

    const qCatering = query(
      collection(db, 'catering_quotes'),
      where('status', 'in', ['accepted', 'deposit_paid', 'fully_paid']),
      limit(30)
    );
    posOrdersState.unsubscribeCatering = onSnapshot(qCatering, (snapshot) => {
      const catList = [];
      snapshot.forEach(docSnap => {
        const d = docSnap.data();
        catList.push({
          id: docSnap.id,
          isCatering: true,
          ...d,
          createdAtDate: d.createdAt?.toDate ? d.createdAt.toDate() : (d.createdAt ? new Date(d.createdAt) : new Date())
        });
      });
      posOrdersState.catering = catList;
      updatePosOrdersBadges();
      if (posOrdersState.activeWorkspace === 'orders') {
        renderPosOrdersWorkspace();
      }
    }, (err) => {
      console.warn('[POS Catering] Listener error:', err.message);
    });

  } catch (err) {
    console.warn('[POS Orders] Subscription error:', err.message);
  }
}

export function updatePosOrdersBadges() {
  const activeOrders = posOrdersState.orders.filter(o => o.status !== 'completed' && o.status !== 'cancelled');
  const prepCount = activeOrders.filter(o => o.status === 'preparing' || o.kitchenStatus === 'PREPARING').length;
  const readyCount = activeOrders.filter(o => o.status === 'ready' || o.kitchenStatus === 'READY').length;
  const pickupCount = activeOrders.filter(o => o.source === 'web' || o.fulfillmentType === 'pickup' || o.pickup).length;
  const delivCount = activeOrders.filter(o => o.source === 'doordash' || o.source === 'ubereats' || o.fulfillmentType === 'delivery').length;
  const catCount = posOrdersState.catering.length;
  const totalActive = activeOrders.length + catCount;

  const topBadge = document.getElementById('pos-orders-count-badge');
  if (topBadge) topBadge.textContent = totalActive;

  const fAll = document.getElementById('pos-filter-all-count');
  if (fAll) fAll.textContent = totalActive;
  const fPrep = document.getElementById('pos-filter-prep-count');
  if (fPrep) fPrep.textContent = prepCount;
  const fReady = document.getElementById('pos-filter-ready-count');
  if (fReady) fReady.textContent = readyCount;
  const fPickup = document.getElementById('pos-filter-pickup-count');
  if (fPickup) fPickup.textContent = pickupCount;
  const fDeliv = document.getElementById('pos-filter-deliv-count');
  if (fDeliv) fDeliv.textContent = delivCount;
  const fCat = document.getElementById('pos-filter-cat-count');
  if (fCat) fCat.textContent = catCount;
}

export function renderPosOrdersWorkspace() {
  const container = document.getElementById('pos-orders-grid-scroll');
  if (!container) return;

  const filter = posOrdersState.activeFilter;
  let allItems = [];

  // 1. Process regular orders
  posOrdersState.orders.forEach(o => {
    const isCompleted = o.status === 'completed';
    const isCancelled = o.status === 'cancelled';
    const isPrep = o.status === 'preparing' || o.kitchenStatus === 'PREPARING';
    const isReady = o.status === 'ready' || o.kitchenStatus === 'READY';
    const isPickup = o.source === 'web' || o.fulfillmentType === 'pickup' || Boolean(o.pickup);
    const isDelivery = o.source === 'doordash' || o.source === 'ubereats' || o.fulfillmentType === 'delivery';

    if (filter === 'all' && (isCompleted || isCancelled)) return;
    if (filter === 'preparing' && !isPrep) return;
    if (filter === 'ready' && !isReady) return;
    if (filter === 'pickup' && (!isPickup || isCompleted || isCancelled)) return;
    if (filter === 'delivery' && (!isDelivery || isCompleted || isCancelled)) return;
    if (filter === 'completed' && !isCompleted) return;
    if (filter === 'catering') return; // Handled separately

    allItems.push({
      ...o,
      isCatering: false,
      itemType: isDelivery ? 'delivery' : (isPickup ? 'pickup' : 'walkin')
    });
  });

  // 2. Process catering quotes
  if (filter === 'all' || filter === 'catering') {
    posOrdersState.catering.forEach(c => {
      allItems.push({
        ...c,
        isCatering: true,
        itemType: 'catering'
      });
    });
  }

  if (allItems.length === 0) {
    container.innerHTML = `
      <div style="padding: 48px 16px; text-align: center; color: var(--text-muted, #a1a1aa);">
        <p style="font-size: 15px; font-weight: 700; margin-bottom: 4px;">No Orders in This View</p>
        <p style="font-size: 12px; color: #71717a;">Incoming orders from website, register, and delivery will appear automatically in real-time.</p>
      </div>
    `;
    return;
  }

  // Group into Today vs Tomorrow/Later (Los Angeles Time PST)
  const nowLA = new Date();
  const todayStr = nowLA.toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles' });

  const todayOrders = [];
  const futureOrders = [];

  allItems.forEach(item => {
    const targetDate = item.scheduledDatePST 
      ? new Date(item.scheduledDatePST).toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles' })
      : (item.createdAtDate ? item.createdAtDate.toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles' }) : todayStr);

    if (item.isCatering || targetDate !== todayStr) {
      futureOrders.push(item);
    } else {
      todayOrders.push(item);
    }
  });

  let html = '';

  if (todayOrders.length > 0) {
    html += `<div class="pos-order-group-header">Today — Urgent & Approaching</div>`;
    todayOrders.forEach(o => {
      html += renderPosOrderCardHtml(o);
    });
  }

  if (futureOrders.length > 0) {
    html += `<div class="pos-order-group-header">Tomorrow & Scheduled Preorders</div>`;
    futureOrders.forEach(o => {
      html += renderPosOrderCardHtml(o);
    });
  }

  container.innerHTML = html;
}

function renderPosOrderCardHtml(order) {
  const isCat = order.isCatering;
  const num = isCat ? `#cat_${order.id.slice(-6)}` : (order.orderNumber || `#${order.id.slice(-8)}`);
  const custName = isCat 
    ? (order.contactName || order.companyName || 'Catering Client')
    : (order.customerName || order.customer?.name || 'Walk-in Guest');

  let itemsSummary = '';
  if (isCat) {
    itemsSummary = `${order.packageTemplateName || 'Party Tray'} (${order.headcount || 20} Guests)`;
  } else if (Array.isArray(order.items) && order.items.length > 0) {
    itemsSummary = order.items.map(i => `${i.quantity || i.qty || 1}× ${i.name || i.title}`).join(', ');
  } else if (Array.isArray(order.lines) && order.lines.length > 0) {
    itemsSummary = order.lines.map(i => `${i.quantity || 1}× ${i.name}`).join(', ');
  } else {
    itemsSummary = 'General Menu Order';
  }

  const grandTotal = isCat
    ? (order.totalPrice || order.subtotal || 0)
    : (order.grandTotal || (order.financials?.grandTotal) || 0);

  const timePst = order.createdAtDate 
    ? order.createdAtDate.toLocaleTimeString('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit' })
    : 'Just now';

  const typeBadgeClass = order.itemType || 'walkin';
  const typeBadgeLabel = isCat ? 'CATERING' : (order.itemType === 'delivery' ? 'DELIVERY' : (order.itemType === 'pickup' ? 'PICKUP' : 'WALK-IN'));

  const isPaid = order.paymentStatus === 'PAID' || order.status === 'deposit_paid' || order.status === 'fully_paid';
  const kitchenStatus = order.kitchenStatus || (order.status === 'ready' ? 'READY' : (order.status === 'preparing' ? 'PREPARING' : 'RECEIVED'));

  // Determine true fulfillment/schedule ETA
  let etaLabel = 'New Order';
  if (kitchenStatus === 'PREPARING') {
    etaLabel = 'Ready in 8-12m';
  } else if (kitchenStatus === 'READY') {
    etaLabel = 'Ready for Guest';
  } else if (order.isScheduled || order.scheduledTime || isCat) {
    etaLabel = `Scheduled: ${order.scheduledTime || 'Upcoming'}`;
  } else if (isPaid) {
    etaLabel = 'In Kitchen';
  }

  return `
    <div class="pos-order-item-card" onclick="window.openPosOrderDetails('${order.id}', '${isCat ? 'catering' : 'order'}')">
      <div style="width: 140px; flex-shrink: 0;">
        <div style="font-size: 13px; font-weight: 800; color: #111827;">${escapeHtml(num)}</div>
        <div style="font-size: 11px; color: #4B5563; display: flex; align-items: center; gap: 4px; margin-top: 3px;">
          <span class="pos-status-badge ${typeBadgeClass}">${typeBadgeLabel}</span>
          <span>${escapeHtml(order.source || 'POS')}</span>
        </div>
      </div>
      <div style="flex: 1; min-width: 0;">
        <div style="font-size: 13px; font-weight: 700; color: #111827;">${escapeHtml(custName)}</div>
        <div style="font-size: 12px; color: #4B5563; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 2px;">
          ${escapeHtml(itemsSummary)}
        </div>
      </div>
      <div style="width: 150px; text-align: right; flex-shrink: 0;">
        <div style="font-size: 12px; font-weight: 700; color: ${kitchenStatus === 'PREPARING' ? '#EA580C' : (kitchenStatus === 'READY' ? '#047857' : '#111827')};">
          ${escapeHtml(etaLabel)}
        </div>
        <div style="font-size: 11px; color: #6B7280; margin-top: 2px;">${escapeHtml(timePst)} PST</div>
      </div>
      <div style="width: 130px; display: flex; flex-direction: column; align-items: flex-end; gap: 4px; flex-shrink: 0;">
        <div style="font-size: 14px; font-weight: 800; color: #111827;">$${Number(grandTotal).toFixed(2)}</div>
        <div style="display: flex; gap: 4px;">
          <span class="pos-status-badge ${isPaid ? 'paid' : 'prep'}">${isPaid ? 'PAID' : 'UNPAID'}</span>
          <span class="pos-status-badge ${kitchenStatus === 'READY' ? 'ready' : (kitchenStatus === 'PREPARING' ? 'prep' : 'sched')}">${kitchenStatus}</span>
        </div>
      </div>
    </div>
  `;
}

window.openPosOrderDetails = (orderId, type = 'order') => {
  posOrdersState.selectedOrderId = orderId;
  posOrdersState.selectedOrderType = type;

  let order = null;
  if (type === 'catering') {
    order = posOrdersState.catering.find(c => c.id === orderId);
  } else {
    order = posOrdersState.orders.find(o => o.id === orderId);
  }

  if (!order) return;

  const modal = document.getElementById('pos-order-details-modal');
  const body = document.getElementById('pos-order-details-body');
  const title = document.getElementById('pos-od-title');
  const payBadge = document.getElementById('pos-od-payment-badge');
  const kitchBadge = document.getElementById('pos-od-kitchen-badge');
  const fulBadge = document.getElementById('pos-od-fulfillment-badge');

  if (!modal || !body) return;

  const isCat = type === 'catering';
  const num = isCat ? `#cat_${order.id.slice(-6)}` : (order.orderNumber || `#${order.id.slice(-8)}`);
  const custName = isCat ? (order.contactName || order.companyName || 'Catering Client') : (order.customerName || order.customer?.name || 'Walk-in Guest');
  const phone = order.customerPhone || order.phone || order.customer?.phone || 'No phone provided';
  const address = order.deliveryAddress?.street || order.eventLocation || order.address || 'Reseda Trailer Window';

  title.textContent = `Order ${num}`;
  
  const isPaid = order.paymentStatus === 'PAID' || order.status === 'deposit_paid' || order.status === 'fully_paid';
  if (payBadge) {
    payBadge.className = `pos-status-badge ${isPaid ? 'paid' : 'prep'}`;
    payBadge.textContent = isPaid ? 'PAYMENT: PAID' : 'PAYMENT: UNPAID';
  }
  if (kitchBadge) {
    const ks = order.kitchenStatus || (order.status === 'ready' ? 'READY' : (order.status === 'preparing' ? 'PREPARING' : 'RECEIVED'));
    kitchBadge.className = `pos-status-badge ${ks === 'READY' ? 'ready' : (ks === 'PREPARING' ? 'prep' : 'sched')}`;
    kitchBadge.textContent = `KITCHEN: ${ks}`;
  }
  if (fulBadge) {
    const fs = order.fulfillmentStatus || (order.fulfillmentType === 'delivery' ? 'DELIVERY' : 'TAKEOUT');
    fulBadge.className = 'pos-status-badge pickup';
    fulBadge.textContent = `FULFILLMENT: ${fs}`;
  }

  // Items List HTML
  const items = order.items || order.lines || [];
  let itemsHtml = '';
  if (isCat) {
    itemsHtml = `
      <div style="padding: 10px 12px; background: var(--bg-admin); border-radius: 4px;">
        <div style="font-weight: 800; font-size: 14px; color: #ff6a00;">${escapeHtml(order.packageTemplateName || 'Catering Package')}</div>
        <div style="font-size: 12px; color: var(--text-muted); margin-top: 2px;">Guest Count: ${order.headcount || 20} People • Reseda, CA</div>
      </div>
    `;
  } else {
    itemsHtml = items.map(line => {
      const qty = line.quantity || line.qty || 1;
      const price = Number(line.price || line.basePrice || 0);
      let modsHtml = '';
      if (Array.isArray(line.modifiers) && line.modifiers.length > 0) {
        modsHtml = line.modifiers.map(m => `<div style="font-size: 11px; color: #ff6a00; font-weight: 600;">• ${escapeHtml(m.groupName || 'Option')}: ${escapeHtml(m.name)} (${Number(m.price) > 0 ? '+$' + Number(m.price).toFixed(2) : '$0.00'})</div>`).join('');
      } else if (line.selectedVariant || (Array.isArray(line.selectedAddOns) && line.selectedAddOns.length > 0)) {
        if (line.selectedVariant) modsHtml += `<div style="font-size: 11px; color: #ff6a00;">• Option: ${escapeHtml(line.selectedVariant)}</div>`;
        if (Array.isArray(line.selectedAddOns)) {
          modsHtml += line.selectedAddOns.map(a => `<div style="font-size: 11px; color: #ff6a00;">• Add-on: ${escapeHtml(a)}</div>`).join('');
        }
      }
      const noteHtml = line.notes ? `<div style="font-size: 11px; color: var(--text-muted); font-style: italic; margin-top: 2px;">Note: "${escapeHtml(line.notes)}"</div>` : '';

      return `
        <div style="padding: 8px 12px; border-bottom: 1px solid var(--border-admin); display: flex; justify-content: space-between; align-items: flex-start;">
          <div>
            <div style="font-size: 13px; font-weight: 800; color: #fff;"><span style="color: #ff6a00;">${qty}×</span> ${escapeHtml(line.name)}</div>
            ${modsHtml}
            ${noteHtml}
          </div>
          <div style="font-size: 13px; font-weight: 800; color: #fff;">$${(price * qty).toFixed(2)}</div>
        </div>
      `;
    }).join('');
  }

  const fin = order.financials || {};
  const subtotal = fin.baseSubtotal || order.baseSubtotal || order.subtotal || 0;
  const tax = fin.salesTax || order.salesTax || order.tax || 0;
  const tip = fin.tipAmount || order.tipAmount || 0;
  const grandTotal = fin.grandTotal || order.grandTotal || (subtotal + tax + tip);

  body.innerHTML = `
    <div style="display: flex; flex-direction: column; gap: 14px;">
      <!-- Metadata Row -->
      <div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px;">
        <div style="background: var(--bg-admin); border: 1px solid var(--border-admin); border-radius: 4px; padding: 10px;">
          <div style="font-size: 10px; font-weight: 800; color: var(--text-muted); text-transform: uppercase;">Customer & Phone</div>
          <div style="font-size: 13px; font-weight: 800; color: #fff; margin-top: 2px;">${escapeHtml(custName)}</div>
          <div style="font-size: 11px; color: #ff6a00; margin-top: 2px;">${escapeHtml(phone)}</div>
        </div>
        <div style="background: var(--bg-admin); border: 1px solid var(--border-admin); border-radius: 4px; padding: 10px;">
          <div style="font-size: 10px; font-weight: 800; color: var(--text-muted); text-transform: uppercase;">Fulfillment Location</div>
          <div style="font-size: 12px; font-weight: 700; color: #fff; margin-top: 2px;">${escapeHtml(address)}</div>
          <div style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">Source: ${escapeHtml(order.source || 'POS Register')}</div>
        </div>
        <div style="background: var(--bg-admin); border: 1px solid var(--border-admin); border-radius: 4px; padding: 10px;">
          <div style="font-size: 10px; font-weight: 800; color: var(--text-muted); text-transform: uppercase;">Timing & Schedule</div>
          <div style="font-size: 12px; font-weight: 700; color: #22c55e; margin-top: 2px;">Active Floor Ticket</div>
          <div style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">${order.createdAtDate ? order.createdAtDate.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }) : 'Today'} PST</div>
        </div>
      </div>

      <!-- Items Container -->
      <div style="border: 1px solid var(--border-admin); border-radius: 4px; background: var(--bg-admin); overflow: hidden;">
        <div style="background: var(--surface-admin); padding: 8px 12px; font-size: 11px; font-weight: 800; text-transform: uppercase; color: var(--text-muted); border-bottom: 1px solid var(--border-admin); display: flex; justify-content: space-between;">
          <span>Item & Modifiers</span>
          <span>Line Total</span>
        </div>
        ${itemsHtml}
      </div>

      <!-- Financial Calculation -->
      <div style="display: flex; justify-content: flex-end;">
        <div style="width: 260px; display: flex; flex-direction: column; gap: 4px;">
          <div style="display: flex; justify-content: space-between; font-size: 12px; color: var(--text-muted);">
            <span>Subtotal</span>
            <span>$${Number(subtotal).toFixed(2)}</span>
          </div>
          <div style="display: flex; justify-content: space-between; font-size: 12px; color: var(--text-muted);">
            <span>Sales Tax (10.25% LA County)</span>
            <span>$${Number(tax).toFixed(2)}</span>
          </div>
          <div style="display: flex; justify-content: space-between; font-size: 12px; color: #ff6a00; font-weight: 700;">
            <span>Customer Tip</span>
            <span>$${Number(tip).toFixed(2)}</span>
          </div>
          <div style="display: flex; justify-content: space-between; font-size: 15px; font-weight: 800; color: #fff; border-top: 1px solid var(--border-admin); padding-top: 6px; margin-top: 2px;">
            <span>Total</span>
            <span>$${Number(grandTotal).toFixed(2)}</span>
          </div>
          ${order.paymentDetails?.paymentId ? `<div style="font-size: 10px; color: var(--text-muted); text-align: right; margin-top: 4px;">Square Ref: ${escapeHtml(order.paymentDetails.paymentId.slice(0, 16))}...</div>` : ''}
        </div>
      </div>
    </div>
  `;

  modal.classList.add('open');
};

window.closePosOrderDetailsModal = () => {
  const modal = document.getElementById('pos-order-details-modal');
  if (modal) modal.classList.remove('open');
  posOrdersState.selectedOrderId = null;
};

window.markSelectedOrderReady = async () => {
  const id = posOrdersState.selectedOrderId;
  if (!id) return;
  try {
    await updateDoc(doc(db, "orders", id), {
      status: 'ready',
      kitchenStatus: 'READY',
      updatedAt: new Date().toISOString()
    });
    window.showPosToast("Order marked as READY FOR GUEST.");
    window.closePosOrderDetailsModal();
  } catch (err) {
    console.error("Error marking ready:", err);
    window.showPosToast("Failed to update order status.", true);
  }
};

window.completeSelectedOrder = async () => {
  const id = posOrdersState.selectedOrderId;
  if (!id) return;
  try {
    await updateDoc(doc(db, "orders", id), {
      status: 'completed',
      fulfillmentStatus: 'PICKED_UP',
      completedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
    window.showPosToast("Order completed and archived from active floor.");
    window.closePosOrderDetailsModal();
  } catch (err) {
    console.error("Error completing order:", err);
    window.showPosToast("Failed to complete order.", true);
  }
};

window.cancelSelectedPosOrder = async () => {
  const id = posOrdersState.selectedOrderId;
  if (!id) return;
  if (confirm("Are you sure you want to void/cancel this order?")) {
    try {
      await updateDoc(doc(db, "orders", id), {
        status: 'cancelled',
        kitchenStatus: 'CANCELLED',
        fulfillmentStatus: 'CANCELLED',
        cancelledAt: new Date().toISOString()
      });
      window.showPosToast("Order cancelled.");
      window.closePosOrderDetailsModal();
    } catch (err) {
      console.error("Error cancelling order:", err);
      window.showPosToast("Failed to cancel order.", true);
    }
  }
};

window.printSelectedPosOrderTicket = () => {
  window.showPosToast("Ticket sent to kitchen thermal printer.");
};

// ─── PHASE 4: DIAGNOSTICS & SYSTEM OBSERVABILITY ───────────────────────────
if (!posState.diagnostics) {
  posState.diagnostics = {
    recentEvents: [],
    lastSyncRevision: 0,
    kdsDispatches: []
  };
}

export function logPosDiagnosticEvent(level, message) {
  if (!posState.diagnostics) {
    posState.diagnostics = { recentEvents: [], lastSyncRevision: 0, kdsDispatches: [] };
  }
  const cleanMsg = String(message)
    .replace(/[a-zA-Z0-9_\-]{30,}/g, '[REDACTED_TOKEN]')
    .replace(/\b\d{12,19}\b/g, '[REDACTED_PAN]');
  posState.diagnostics.recentEvents.unshift({
    timestamp: new Date().toLocaleTimeString(),
    level: level || 'info',
    message: cleanMsg
  });
  if (posState.diagnostics.recentEvents.length > 25) {
    posState.diagnostics.recentEvents.pop();
  }
}
window.logPosDiagnosticEvent = logPosDiagnosticEvent;

export async function showPosDiagnosticsModal() {
  let modal = document.getElementById('pos-diagnostics-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'pos-diagnostics-modal';
    modal.style.position = 'fixed';
    modal.style.inset = '0';
    modal.style.background = 'rgba(0, 0, 0, 0.6)';
    modal.style.zIndex = '100000';
    modal.style.display = 'flex';
    modal.style.alignItems = 'center';
    modal.style.justifyContent = 'center';
    document.body.appendChild(modal);
  }

  const live = posState.customerDisplay || {};
  const cart = posState.cart || { lines: [] };
  const targetDevice = posState.pairedCustomerDeviceId || 'pixel8a_terminal_01';
  const isOnline = posState.isOnline !== false;
  const isProdLocked = isPosProductionLocked();
  const financials = calculatePosFinancials(cart, posState.taxRate);

  const eventsHtml = (posState.diagnostics?.recentEvents || []).map(ev => `
    <div style="display: flex; gap: 8px; font-size: 11px; padding: 4px 0; border-bottom: 1px solid #F3F4F6;">
      <span style="color: #6B7280; font-family: monospace;">${escapeHtml(ev.timestamp)}</span>
      <span style="font-weight: 700; color: ${ev.level === 'error' ? '#DC2626' : (ev.level === 'warn' ? '#D97706' : '#2563EB')};">[${escapeHtml(ev.level.toUpperCase())}]</span>
      <span style="color: #374151; flex: 1;">${escapeHtml(ev.message)}</span>
    </div>
  `).join('') || '<div style="font-size: 11px; color: #9CA3AF; padding: 8px 0;">No events logged yet.</div>';

  modal.innerHTML = `
    <div style="width: 580px; max-width: 94vw; max-height: 85vh; overflow-y: auto; background: #FFFFFF; color: #111827; border-radius: 6px; border: 1.5px solid #111827; padding: 20px; font-family: system-ui, sans-serif;">
      <!-- Header -->
      <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #E5E7EB; padding-bottom: 12px; margin-bottom: 14px;">
        <div style="display: flex; align-items: center; gap: 8px;">
          <span style="background: #111827; color: #FFFFFF; font-size: 10px; font-weight: 800; padding: 2px 6px; border-radius: 3px;">SYSTEM</span>
          <h3 style="margin: 0; font-size: 16px; font-weight: 800; color: #111827 !important;">POS Diagnostics &amp; Health</h3>
        </div>
        <button type="button" onclick="window.closePosDiagnosticsModal()" style="background: none; border: 1px solid #D1D5DB; border-radius: 4px; padding: 4px 8px; font-size: 12px; cursor: pointer; color: #4B5563;">✕ Close</button>
      </div>

      <!-- Grid Status Cards -->
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 14px;">
        <!-- Card 1: Device & Connection -->
        <div style="background: #F9FAFB; border: 1px solid #E5E7EB; border-radius: 4px; padding: 10px;">
          <div style="font-size: 10px; font-weight: 800; color: #6B7280; text-transform: uppercase; margin-bottom: 6px;">Hardware &amp; Network</div>
          <div style="font-size: 12px; margin-bottom: 3px;">Register ID: <strong>${escapeHtml(posState.device?.id || 'reg_chromebook_01')}</strong></div>
          <div style="font-size: 12px; margin-bottom: 3px;">Customer Display: <strong>${escapeHtml(targetDevice)}</strong></div>
          <div style="font-size: 12px; margin-bottom: 3px;">
            Connection: <span style="font-weight: 800; color: ${live.isPixelConnected ? '#16A34A' : '#DC2626'};">● ${live.isPixelConnected ? 'Pixel 8a Online' : 'Pixel 8a Offline'}</span>
          </div>
          <div style="font-size: 12px;">Network: <strong>${isOnline ? 'Online (WiFi/LTE)' : 'Offline'}</strong></div>
        </div>

        <!-- Card 2: Session & Revisions -->
        <div style="background: #F9FAFB; border: 1px solid #E5E7EB; border-radius: 4px; padding: 10px;">
          <div style="font-size: 10px; font-weight: 800; color: #6B7280; text-transform: uppercase; margin-bottom: 6px;">Session &amp; Revision Sync</div>
          <div style="font-size: 12px; margin-bottom: 3px;">Active Status: <strong style="color: #F97316;">${escapeHtml(live.status || 'IDLE')}</strong></div>
          <div style="font-size: 12px; margin-bottom: 3px;">Payment Status: <strong style="color: ${live.paymentStatus === 'PAID' ? '#16A34A' : '#4B5563'};">${escapeHtml(live.paymentStatus || 'UNPAID')}</strong></div>
          <div style="font-size: 12px; margin-bottom: 3px;">Tip Revision: <strong>#${live.tipRevision || 0}</strong> ($${(live.tipAmount || 0).toFixed(2)})</div>
          <div style="font-size: 12px;">Grand Total: <strong>$${(live.finalTotal || financials.grandTotal).toFixed(2)}</strong></div>
        </div>
      </div>

      <!-- Environment & Integrity -->
      <div style="background: #F9FAFB; border: 1px solid #E5E7EB; border-radius: 4px; padding: 10px; margin-bottom: 14px;">
        <div style="font-size: 10px; font-weight: 800; color: #6B7280; text-transform: uppercase; margin-bottom: 6px;">Security &amp; Environment Target</div>
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font-size: 12px;">
          <div>Environment: <strong>${isProdLocked ? 'Production (Locked)' : 'Staging (Verified)'}</strong></div>
          <div>Project: <strong>${escapeHtml(window.POS_FIREBASE_PROJECT_ID || 'bigi-awasaana-staging')}</strong></div>
          <div>Square Location: <strong>LJ4AWXEJR57YW (Sandbox)</strong></div>
          <div>KDS Order ID: <strong>${escapeHtml(live.completedOrderId || 'None pending')}</strong></div>
        </div>
      </div>

      <!-- Diagnostic Events Log -->
      <div style="margin-bottom: 14px;">
        <div style="font-size: 10px; font-weight: 800; color: #6B7280; text-transform: uppercase; margin-bottom: 6px;">Operational Event Log (Privacy Clean)</div>
        <div style="max-height: 120px; overflow-y: auto; background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 4px; padding: 8px;">
          ${eventsHtml}
        </div>
      </div>

      <!-- Actions -->
      <div style="display: flex; gap: 8px; justify-content: flex-end; border-top: 1px solid #E5E7EB; padding-top: 12px;">
        <button type="button" class="pos-btn" style="min-height: 32px; font-size: 11px;" onclick="window.testPosDiagnosticsSyncLatency()">
          Check Cloud Latency
        </button>
        <button type="button" class="pos-btn" style="min-height: 32px; font-size: 11px; background: #FFF7ED; border-color: #F97316; color: #C2410C;" onclick="window.reconcilePosPaymentDirectly()">
          Reconcile with Square
        </button>
        <button type="button" class="pos-btn pos-btn-primary" style="min-height: 32px; font-size: 11px;" onclick="window.closePosDiagnosticsModal()">
          Close
        </button>
      </div>
    </div>
  `;

  modal.style.display = 'flex';
}
window.showPosDiagnosticsModal = showPosDiagnosticsModal;

export function closePosDiagnosticsModal() {
  const modal = document.getElementById('pos-diagnostics-modal');
  if (modal) modal.style.display = 'none';
}
window.closePosDiagnosticsModal = closePosDiagnosticsModal;

export async function testPosDiagnosticsSyncLatency() {
  const t0 = performance.now();
  try {
    const deviceId = posState.pairedCustomerDeviceId || 'pixel8a_terminal_01';
    const res = await fetch(`${POS_DEVICE_API_BASE}/status?deviceId=${encodeURIComponent(deviceId)}`);
    const t1 = performance.now();
    const roundtrip = Math.round(t1 - t0);
    const data = await res.json();
    logPosDiagnosticEvent('info', `Cloud latency check: ${roundtrip}ms (HTTP ${res.status}, device online: ${Boolean(data.isDeviceConnected)})`);
    alert(`[POS HEALTH CHECK]\nRoundtrip Latency: ${roundtrip}ms\nPixel 8a Status: ${data.isDeviceConnected ? 'Connected & Synced' : 'Offline'}\nActive Session: ${data.liveSession?.status || 'IDLE'}`);
    showPosDiagnosticsModal();
  } catch (err) {
    logPosDiagnosticEvent('error', `Cloud health check failed: ${err.message}`);
    alert(`[POS HEALTH CHECK FAILED]\nError: ${err.message}`);
  }
}
window.testPosDiagnosticsSyncLatency = testPosDiagnosticsSyncLatency;

export async function reconcilePosPaymentDirectly() {
  const deviceId = posState.pairedCustomerDeviceId || 'pixel8a_terminal_01';
  try {
    const res = await fetch(`${POS_DEVICE_API_BASE}/payments/reconcile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId })
    });
    const data = await res.json();
    logPosDiagnosticEvent('info', `Square reconciliation response: status=${data.status}, paymentStatus=${data.paymentStatus}`);
    alert(`[SQUARE RECONCILIATION RESULT]\nStatus: ${data.status}\nPayment Status: ${data.paymentStatus}\n${data.message || ''}`);
    if (data.status === 'PAYMENT_SUCCESS' || data.paymentStatus === 'PAID') {
      if (posState.customerDisplay) {
        posState.customerDisplay.status = 'PAYMENT_SUCCESS';
        posState.customerDisplay.paymentStatus = 'PAID';
        posState.customerDisplay.completedOrderId = data.orderId;
      }
      renderPosCart();
    }
    showPosDiagnosticsModal();
  } catch (err) {
    logPosDiagnosticEvent('error', `Reconciliation error: ${err.message}`);
    alert(`[RECONCILIATION FAILED]\n${err.message}`);
  }
}
window.reconcilePosPaymentDirectly = reconcilePosPaymentDirectly;

