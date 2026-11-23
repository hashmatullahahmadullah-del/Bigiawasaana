import './catering.js';
import { loadAnalytics, initExpensesV2 } from './expenses.js';
import { renderLiveOrders, renderCatering, showToast, playFloorChime } from './orders.js';
import { loadPickupSettings, renderUpcomingScheduledOrders } from './settings.js';
import { fetchRetailOrders } from './shipping.js';
import { loadTvDisplaySettings } from './menu.js';
import { toggleMobileMenu, state, renderDashboard, renderAllOrders, renderReviews, renderLoyalty } from './shared.js';
import { initCustomersCRM, renderCustomers } from './customers.js';
import { processCustomersAndOrders } from './customers-engine.js';
import { db } from '../firebase.js';
import { collection, query, orderBy, onSnapshot, doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { iconSun, iconMoon } from '../icons.js';
import { initRewardsListener } from './rewards.js';
import { calculateOrderFinancials } from './revenue-engine.js';
import { initCareersAdmin, renderCareersView } from './careers.js';
import { initInventoryManager, renderInventoryView } from './inventory.js';

export function initCRMData() {
  // 0. Listen to Rewards & Redemptions Catalog
  try {
    initRewardsListener();
  } catch (err) {
    console.error('Error initializing rewards listener:', err);
  }

  // 0b. Initialize Customers & Loyalty CRM V2
  try {
    initCustomersCRM();
  } catch (err) {
    console.error('Error initializing Customers CRM V2:', err);
  }

  // 1. Listen to Settings
  window.settingsUnsub = onSnapshot(doc(db, 'settings', 'loyalty'), (docSnap) => {
    if (docSnap.exists()) {
      state.tiers = docSnap.data();
      const sEl = document.getElementById('tier-silver');
      const gEl = document.getElementById('tier-gold');
      if (sEl) sEl.value = state.tiers.silver || 100;
      if (gEl) gEl.value = state.tiers.gold || 300;
    }
    syncCustomersAndDependentViews();
  }, (err) => {
    console.warn('Loyalty settings listener notice:', err);
  });

  // 1b. Listen to Firestore 'customers' collection
  state.firestoreCustomers = [];
  try {
    const custQuery = collection(db, 'customers');
    window.customersUnsub = onSnapshot(custQuery, (snapshot) => {
      state.firestoreCustomers = [];
      snapshot.forEach(docSnap => {
        state.firestoreCustomers.push({ id: docSnap.id, ...docSnap.data() });
      });
      syncCustomersAndDependentViews();
    }, (err) => {
      console.warn('Customers collection listener notice:', err);
    });
  } catch (err) {
    console.warn('Error setting up customers listener:', err);
  }

  // 2. Listen to Reviews
  const rq = query(collection(db, 'reviews'), orderBy('date', 'desc'));
  window.reviewsUnsub = onSnapshot(rq, (snapshot) => {
    state.reviews = [];
    snapshot.forEach(d => {
      state.reviews.push({ id: d.id, ...d.data(), date: d.data().date?.toDate() || new Date() });
    });
    renderReviews();
    renderDashboard();
  }, (err) => {
    console.warn('Reviews listener notice:', err);
  });

  // 3. Listen to Orders (builds state.orders and segregates VIPs vs Walk-In Tap Stream)
  let firstOrdersLoad = true;
  const oq = query(collection(db, 'orders'), orderBy('createdAt', 'desc'));
  window.ordersUnsub = onSnapshot(oq, (snapshot) => {
    
    // Play sound on new incoming orders
    if (!firstOrdersLoad) {
      snapshot.docChanges().forEach((change) => {
        if (change.type === 'added') {
          try {
            playFloorChime();

            showToast('New Order Received!', 'success');
          } catch (e) {
            console.log('Audio playback failed', e);
          }
        }
      });
    }
    firstOrdersLoad = false;

    state.orders = [];

    snapshot.forEach(d => {
      const o = d.data();
      const oDate = (o.createdAt && typeof o.createdAt.toDate === 'function') 
        ? o.createdAt.toDate() 
        : (o.createdAt ? new Date(o.createdAt) : new Date());
      
      let parsedTotal = typeof o.total === 'string' ? parseFloat(o.total.replace('$', '')) : (typeof o.total === 'number' ? o.total : 0);
      const refundAmt = typeof o.refundedAmount === 'number' ? o.refundedAmount : (parseFloat(o.refundedAmount) || (o.refundedAmountCents ? o.refundedAmountCents / 100 : 0) || 0);
      const netTotal = typeof o.netTotal === 'number' ? o.netTotal : Math.max(0, parsedTotal - refundAmt);
      
      const fin = calculateOrderFinancials({
        ...o,
        id: d.id,
        total: parsedTotal,
        refundedAmount: refundAmt,
        netTotal,
        date: oDate
      });

      const order = {
        id: d.id,
        ...o,
        total: parsedTotal,
        refundedAmount: refundAmt,
        netTotal: netTotal,
        date: oDate,
        financials: fin,
        channel: fin.channel,
        fulfillmentType: fin.fulfillmentType,
        isDeliveryApp: fin.isDeliveryApp,
        subtotal: fin.subtotal,
        tax: fin.tax,
        discount: fin.discount,
        commission: fin.commission,
        processingFee: fin.processingFee,
        realNetPayout: fin.realNetPayout
      };
      
      state.orders.push(order);
    });

    // Synchronize Customer streams & update views
    syncCustomersAndDependentViews(snapshot);
  }, (err) => {
    console.warn('Orders listener notice:', err);
    syncCustomersAndDependentViews(null);
  });

  function syncCustomersAndDependentViews(orderSnapshot) {
    try {
      const result = processCustomersAndOrders({
        orders: state.orders || [],
        firestoreCustomers: state.firestoreCustomers || [],
        tiers: state.tiers || { silver: 100, gold: 300 }
      });

      state.registeredCustomers = result.registeredCustomers;
      state.cardTapCustomers = result.cardTapCustomers;
      state.guestTapOrders = result.guestTapOrders;
      state.guestTapSummary = result.guestTapSummary;
      state.customerPulseMetrics = result.pulseMetrics;
      state.customers = result.registeredCustomers; // Clean VIP array without 'Unknown' or 'Guest'
    } catch (e) {
      console.warn('processCustomersAndOrders error:', e);
      if (!state.customers || state.customers.length === 0) {
        state.customers = state.firestoreCustomers || [];
      }
    }

    if (orderSnapshot) {
      try {
        renderLiveOrders(orderSnapshot);
      } catch (e) {
        console.warn('renderLiveOrders error:', e);
      }
    }
    try { renderDashboard(); } catch (e) { console.warn('renderDashboard error:', e); }
    try { renderCustomers(); } catch (e) { console.warn('renderCustomers error:', e); }
    try { renderAllOrders(); } catch (e) { console.warn('renderAllOrders error:', e); }
    try { renderUpcomingScheduledOrders(); } catch (e) { console.warn('renderUpcomingScheduledOrders error:', e); }
    try { renderLoyalty(); } catch (e) { console.warn('renderLoyalty error:', e); }
    if (typeof window.renderEconomics === 'function') {
      try {
        window.renderEconomics();
      } catch (e) {
        console.warn('renderEconomics error:', e);
      }
    }
  }

  // 4. Listen to Catering Inquiries
  const cq = query(collection(db, 'catering_inquiries'), orderBy('createdAt', 'desc'));
  window.cateringUnsub = onSnapshot(cq, (snapshot) => {
    state.catering = [];
    snapshot.forEach(d => {
      state.catering.push({ id: d.id, ...d.data(), createdAt: d.data().createdAt?.toDate() || new Date() });
    });
    if (typeof window.renderCateringInquiries === 'function') window.renderCateringInquiries();
    renderCatering();
    renderDashboard();
  }, (err) => {
    console.warn('Catering inquiries listener notice:', err);
    if (typeof window.renderCateringInquiries === 'function') window.renderCateringInquiries();
  });

  // 4b. Listen to Catering Quotes
  const quotesQuery = query(collection(db, 'catering_quotes'), orderBy('createdAt', 'desc'));
  window.cateringQuotesUnsub = onSnapshot(quotesQuery, (snapshot) => {
    state.quotes = [];
    snapshot.forEach(d => {
      state.quotes.push({
        id: d.id,
        ...d.data(),
        createdAtDate: d.data().createdAt?.toDate ? d.data().createdAt.toDate() : new Date()
      });
    });
    if (typeof window.renderCateringQuotes === 'function') window.renderCateringQuotes();
    if (typeof window.renderConfirmedBookings === 'function') window.renderConfirmedBookings();
    renderDashboard();
  }, (err) => {
    console.warn('Catering quotes listener notice:', err);
    if (typeof window.renderCateringQuotes === 'function') window.renderCateringQuotes();
    if (typeof window.renderConfirmedBookings === 'function') window.renderConfirmedBookings();
  });

  // 4c. Listen to Catering Package Requests
  const packageRequestsQuery = query(collection(db, 'catering_package_requests'), orderBy('submittedAt', 'desc'));
  window.cateringPackageRequestsUnsub = onSnapshot(packageRequestsQuery, (snapshot) => {
    state.packageRequests = [];
    snapshot.forEach(d => {
      state.packageRequests.push({
        id: d.id,
        ...d.data(),
        submittedAtDate: d.data().submittedAt?.toDate ? d.data().submittedAt.toDate() : new Date()
      });
    });
    if (typeof window.renderPackageRequests === 'function') window.renderPackageRequests();
    const badge = document.getElementById('badge-package-requests');
    if (badge) {
      const newCount = state.packageRequests.filter(p => p.status === 'new').length;
      badge.textContent = newCount;
      badge.style.display = newCount > 0 ? 'inline-block' : 'none';
    }
  }, (err) => {
    console.warn('Catering package requests listener notice:', err);
    if (typeof window.renderPackageRequests === 'function') window.renderPackageRequests();
  });

  // 4d. Listen to Catering Catalog (Real-time sync of catering dishes & options)
  const catalogQuery = query(collection(db, 'catering_catalog'));
  window.cateringCatalogUnsub = onSnapshot(catalogQuery, (snapshot) => {
    state.cateringCatalog = [];
    snapshot.forEach(d => {
      state.cateringCatalog.push({ id: d.id, ...d.data() });
    });
    // Sort by sortOrder then name
    state.cateringCatalog.sort((a, b) => (a.sortOrder || 99) - (b.sortOrder || 99));
    if (typeof window.renderCateringCatalog === 'function') window.renderCateringCatalog();
  }, (err) => {
    console.warn('Catering catalog listener notice:', err);
  });

  // 4d-2. Listen to Curated Catering Packages (Live on /catering)
  const packagesQuery = query(collection(db, 'catering_packages'));
  window.cateringPackagesUnsub = onSnapshot(packagesQuery, (snapshot) => {
    state.cateringPackages = [];
    snapshot.forEach(d => {
      state.cateringPackages.push({ id: d.id, ...d.data() });
    });
    state.cateringPackages.sort((a, b) => (Number(a.sortOrder) || 99) - (Number(b.sortOrder) || 99));
    if (typeof window.renderCateringPackagesAdmin === 'function') window.renderCateringPackagesAdmin();
  }, (err) => {
    console.warn('Catering packages listener notice:', err);
  });

  // 4e. Listen to Catering Agreements (Waivers, E-Signatures & Penalties)
  const agreementsQuery = query(collection(db, 'catering_agreements'), orderBy('createdAt', 'desc'));
  window.cateringAgreementsUnsub = onSnapshot(agreementsQuery, (snapshot) => {
    state.agreements = [];
    snapshot.forEach(d => {
      state.agreements.push({
        id: d.id,
        ...d.data(),
        createdAtDate: d.data().createdAt?.toDate ? d.data().createdAt.toDate() : new Date()
      });
    });
    if (typeof window.renderCateringWaivers === 'function') window.renderCateringWaivers();
    renderDashboard();
    const badge = document.getElementById('badge-cat-waivers');
    if (badge) {
      const pendingCount = state.agreements.filter(a => a.status === 'sent' || a.status === 'signed_cash_pending').length;
      badge.textContent = pendingCount;
      badge.style.display = pendingCount > 0 ? 'inline-block' : 'none';
    }
  }, (err) => {
    console.warn('Catering agreements listener notice:', err);
  });
  window.unitSettingsUnsub = onSnapshot(doc(db, 'unitEconomics_settings', 'config'), (docSnap) => {
    if (docSnap.exists()) {
      state.unitSettings = { ...state.unitSettings, ...docSnap.data() };
    }
    if (typeof window.renderEconomics === 'function') window.renderEconomics();
  }, (err) => {
    console.warn('Unit economics settings notice:', err);
  });

  // 9. Listen to Unit Economics Platforms
  window.unitPlatformsUnsub = onSnapshot(doc(db, 'unitEconomics_platforms', 'rates'), (docSnap) => {
    if (docSnap.exists()) {
      state.unitPlatforms = { ...state.unitPlatforms, ...docSnap.data() };
    }
    if (typeof window.renderEconomics === 'function') window.renderEconomics();
  }, (err) => {
    console.warn('Unit economics platforms notice:', err);
  });

  // 10. Listen to Unit Economics Ingredients
  const ingredientsQuery = query(collection(db, 'unitEconomics_ingredients'), orderBy('name', 'asc'));
  window.ingredientsUnsub = onSnapshot(ingredientsQuery, (snapshot) => {
    state.ingredients = [];
    snapshot.forEach(d => state.ingredients.push({ id: d.id, ...d.data() }));
    if (typeof window.renderEconomics === 'function') window.renderEconomics();
  }, (err) => {
    console.warn('Ingredients notice:', err);
  });

  // 11. Listen to Unit Economics Events
  const eventsQuery = query(collection(db, 'unitEconomics_events'), orderBy('date', 'desc'));
  window.eventsUnsub = onSnapshot(eventsQuery, (snapshot) => {
    state.events = [];
    snapshot.forEach(d => state.events.push({ id: d.id, ...d.data(), date: d.data().date?.toDate() || new Date() }));
    if (typeof window.renderEconomics === 'function') window.renderEconomics();
  }, (err) => {
    console.warn('Events notice:', err);
  });

  try { loadAnalytics(); } catch (e) { console.warn('loadAnalytics notice:', e); }
  try { initExpensesV2(); } catch (e) { console.warn('initExpensesV2 notice:', e); }
  if (typeof window.initEconomicsListeners === 'function') {
    try { window.initEconomicsListeners(); } catch (e) { console.warn('initEconomicsListeners notice:', e); }
  }
  if (typeof window.initDealsListener === 'function') {
    try { window.dealsUnsub = window.initDealsListener(); } catch (e) { console.warn('initDealsListener notice:', e); }
  }
  try { loadPickupSettings(); } catch (e) { console.warn('loadPickupSettings notice:', e); }
  try { fetchRetailOrders(); } catch (e) { console.warn('fetchRetailOrders notice:', e); }
  try { loadCartPromoSettings(); } catch (e) { console.warn('loadCartPromoSettings notice:', e); }
  try { loadTvPromoSettings(); } catch (e) { console.warn('loadTvPromoSettings notice:', e); }
  try { loadTvDisplaySettings(); } catch (e) { console.warn('loadTvDisplaySettings notice:', e); }
  try { loadPopupSettings(); } catch (e) { console.warn('loadPopupSettings notice:', e); }
  if (typeof window.initPayrollModule === 'function') {
    try { window.initPayrollModule(); } catch (e) { console.warn('initPayrollModule notice:', e); }
  }
  try {
    initCareersAdmin();
  } catch (err) {
    console.error('Failed to init careers admin:', err);
  }
  try {
    initInventoryManager();
  } catch (err) {
    console.warn('Failed to init inventory manager:', err);
  }
}

export async function loadTvPromoSettings() {
  onSnapshot(doc(db, 'settings', 'tv_promo'), (docSnap) => {
    if (docSnap.exists()) {
      const data = docSnap.data();
      document.getElementById('tv-promo-active').checked = data.active || false;
      document.getElementById('tv-promo-text').value = data.text || '';
      toggleTvPromoEditor(data.active);
    }
  }, (err) => {
    console.warn('tv_promo notice:', err);
  });
}

export function toggleTvPromoEditor(isActive) {
  const editor = document.getElementById('tv-promo-editor');
  if (isActive) {
    editor.style.opacity = '1';
    editor.style.pointerEvents = 'auto';
  } else {
    editor.style.opacity = '0.5';
    editor.style.pointerEvents = 'none';
  }
}

export const tvPromoCheckbox = document.getElementById('tv-promo-active');
export const btnSaveTvPromo = document.getElementById('btn-save-tv-promo');

if (tvPromoCheckbox) {
  tvPromoCheckbox.addEventListener('change', (e) => {
    toggleTvPromoEditor(e.target.checked);
  });
}

if (btnSaveTvPromo) {
  btnSaveTvPromo.addEventListener('click', async () => {
    btnSaveTvPromo.textContent = 'Saving...';
    try {
      await setDoc(doc(db, 'settings', 'tv_promo'), {
        active: tvPromoCheckbox.checked,
        text: document.getElementById('tv-promo-text').value,
        updatedAt: serverTimestamp()
      }, { merge: true });
      showToast('TV Promo saved successfully');
    } catch (e) {
      console.error('Error saving TV promo:', e);
      showToast('Error saving TV promo', true);
    }
    btnSaveTvPromo.textContent = 'Save TV Promo';
  });
}

export async function loadCartPromoSettings() {
  onSnapshot(doc(db, 'settings', 'cart_promo'), (docSnap) => {
    if (docSnap.exists()) {
      const data = docSnap.data();
      document.getElementById('cart-promo-active').checked = data.active || false;
      document.getElementById('cart-promo-html').value = data.html || '';
      toggleCartPromoEditor(data.active);
    }
  }, (err) => {
    console.warn('cart_promo notice:', err);
  });
}

export function toggleCartPromoEditor(isActive) {
  const editor = document.getElementById('cart-promo-editor');
  if (editor) {
    if (isActive) {
      editor.style.opacity = '1';
      editor.style.pointerEvents = 'auto';
    } else {
      editor.style.opacity = '0.5';
      editor.style.pointerEvents = 'none';
    }
  }
}

const cartPromoCheckbox = document.getElementById('cart-promo-active');
const btnSaveCartPromo = document.getElementById('btn-save-cart-promo');

if (cartPromoCheckbox) {
  cartPromoCheckbox.addEventListener('change', (e) => {
    toggleCartPromoEditor(e.target.checked);
  });
}

if (btnSaveCartPromo) {
  btnSaveCartPromo.addEventListener('click', async () => {
    btnSaveCartPromo.textContent = 'Saving...';
    try {
      await setDoc(doc(db, 'settings', 'cart_promo'), {
        active: cartPromoCheckbox.checked,
        html: document.getElementById('cart-promo-html').value,
        updatedAt: serverTimestamp()
      }, { merge: true });
      showToast('Cart Promo saved successfully');
    } catch (e) {
      console.error('Error saving cart promo:', e);
      showToast('Error saving cart promo', true);
    }
    btnSaveCartPromo.textContent = 'Save Cart Promo';
  });
}

export async function loadPopupSettings() {
  onSnapshot(doc(db, 'settings', 'popup'), (docSnap) => {
    if (docSnap.exists()) {
      const data = docSnap.data();
      document.getElementById('popup-active').checked = data.active || false;
      document.getElementById('popup-title').value = data.title || '';
      document.getElementById('popup-message').value = data.message || '';
      document.getElementById('popup-btn-text').value = data.buttonText || '';
      document.getElementById('popup-btn-url').value = data.buttonUrl || '';
      togglePopupEditor(data.active);
    }
  }, (err) => {
    console.warn('popup notice:', err);
  });
}

export const popupActiveCheckbox = document.getElementById('popup-active');
export const popupEditor = document.getElementById('popup-editor');
export const btnSavePopup = document.getElementById('btn-save-popup');

export function togglePopupEditor(isActive) {
  if (isActive) {
    popupEditor.style.opacity = '1';
    popupEditor.style.pointerEvents = 'auto';
  } else {
    popupEditor.style.opacity = '0.5';
    popupEditor.style.pointerEvents = 'none';
  }
}

if (popupActiveCheckbox) {
  popupActiveCheckbox.addEventListener('change', (e) => {
    togglePopupEditor(e.target.checked);
  });
}

if (btnSavePopup) {
  btnSavePopup.addEventListener('click', async () => {
    btnSavePopup.textContent = 'Saving...';
    try {
      await setDoc(doc(db, 'settings', 'popup'), {
        active: popupActiveCheckbox.checked,
        title: document.getElementById('popup-title').value,
        message: document.getElementById('popup-message').value,
        buttonText: document.getElementById('popup-btn-text').value,
        buttonUrl: document.getElementById('popup-btn-url').value,
        updatedAt: serverTimestamp()
      }, { merge: true });
      showToast('Pop-Up settings saved successfully');
    } catch (e) {
      console.error('Error saving popup settings:', e);
      showToast('Error saving settings', true);
    }
    btnSavePopup.textContent = 'Save Pop-Up Settings';
  });
}





// Marketing & Promotions Tab Switching
window.switchMarketingTab = function(tab) {
  const dealsTab = document.getElementById('mkt-tab-deals');
  const bannersTab = document.getElementById('mkt-tab-banners');
  const btnDeals = document.getElementById('btn-mkt-deals');
  const btnBanners = document.getElementById('btn-mkt-banners');

  if (tab === 'deals') {
    if (dealsTab) dealsTab.style.display = 'block';
    if (bannersTab) bannersTab.style.display = 'none';
    btnDeals?.classList.add('active');
    btnBanners?.classList.remove('active');
  } else if (tab === 'banners') {
    if (dealsTab) dealsTab.style.display = 'none';
    if (bannersTab) bannersTab.style.display = 'block';
    btnBanners?.classList.add('active');
    btnDeals?.classList.remove('active');
  }
};

export function normalizeAdminViewId(rawId) {
  if (!rawId) return null;
  const clean = String(rawId).trim().replace(/^[#?]+/, '').replace(/^view=/, '').toLowerCase();

  // Live order manager mappings
  if (['live-orders', 'live-orders-view', 'live', 'liveorders', 'order-manager', 'ordermanager', 'orders.html'].includes(clean)) {
    return 'live-orders-view';
  }
  // Order history mappings
  if (['orders', 'orders-view', 'all-orders', 'allorders', 'order-history'].includes(clean)) {
    return 'orders-view';
  }
  // Marketing & deals mappings
  if (['deals', 'deals-view', 'marketing', 'marketing-view', 'promotions'].includes(clean)) {
    return 'marketing-view';
  }
  // Menu manager mappings
  if (['menu', 'menu-manage', 'menu-manage-view', 'menu-management'].includes(clean)) {
    return 'menu-manage-view';
  }
  // TV layout mappings
  if (['tv', 'tv-layout', 'tv-layout-view', 'tv1', 'tv2'].includes(clean)) {
    return 'tv-layout-view';
  }
  // Retail / spices
  if (['retail', 'retail-manage-view', 'spices'].includes(clean)) {
    return 'retail-manage-view';
  }
  // Point of Sale (POS)
  if (['pos', 'pos-view', 'point-of-sale', 'register'].includes(clean)) {
    return 'pos-view';
  }
  // Shipping
  if (['shipping', 'shipping-manage-view', 'retail-shipping'].includes(clean)) {
    return 'shipping-manage-view';
  }
  // Customers / CRM
  if (['customers', 'customers-view', 'crm'].includes(clean)) {
    return 'customers-view';
  }
  // Catering
  if (['catering', 'catering-view'].includes(clean)) {
    return 'catering-view';
  }
  // Settings
  if (['settings', 'settings-view'].includes(clean)) {
    return 'settings-view';
  }
  // Inventory
  if (['inventory', 'inventory-view'].includes(clean)) {
    return 'inventory-view';
  }
  // Analytics
  if (['analytics', 'analytics-view', 'traffic'].includes(clean)) {
    return 'analytics-view';
  }
  // Expenses
  if (['expenses', 'expense-view', 'receipts'].includes(clean)) {
    return 'expense-view';
  }
  // Payroll
  if (['payroll', 'payroll-view', 'paystubs', 'tax-filings'].includes(clean)) {
    return 'payroll-view';
  }
  // Reviews
  if (['reviews', 'reviews-view'].includes(clean)) {
    return 'reviews-view';
  }
  // Loyalty
  if (['loyalty', 'loyalty-view', 'rewards'].includes(clean)) {
    return 'loyalty-view';
  }
  // Pickup
  if (['pickup', 'pickup-view'].includes(clean)) {
    return 'pickup-view';
  }
  // Economics
  if (['economics', 'economics-view'].includes(clean)) {
    return 'economics-view';
  }
  // Blog
  if (['blog', 'blog-management', 'blogs'].includes(clean)) {
    return 'blog-management';
  }
  // Careers / Job applicants
  if (['careers', 'careers-view', 'job-applicants', 'applicants', 'jobs'].includes(clean)) {
    return 'careers-view';
  }
  // Overview / Dashboard
  if (['dashboard', 'dashboard-view', 'overview'].includes(clean)) {
    return 'dashboard-view';
  }

  if (document.getElementById(clean)) {
    return clean;
  }
  return null;
}
window.normalizeAdminViewId = normalizeAdminViewId;

export function resolveInitialView() {
  const urlParams = new URLSearchParams(window.location.search);
  const viewParam = urlParams.get('view') || urlParams.get('tab') || urlParams.get('page');
  const hashParam = window.location.hash ? window.location.hash.replace(/^#/, '') : null;
  const rawTarget = viewParam || hashParam;

  if (rawTarget) {
    const target = normalizeAdminViewId(rawTarget);
    if (target) {
      switchAdminView(target);
      return;
    }
  }

  const pathname = window.location.pathname.replace(/\/+$/, '');
  const pathParts = pathname.split('/').filter(Boolean);
  if (pathParts.length > 1 && pathParts[0] === 'admin') {
    const target = normalizeAdminViewId(pathParts[1]);
    if (target) {
      switchAdminView(target);
    }
  }
}
window.resolveInitialView = resolveInitialView;

export function switchAdminView(targetId) {

  if (!targetId) return;

  const normalized = normalizeAdminViewId(targetId) || targetId;
  targetId = normalized;

  // Seamless redirection from legacy deals-view / marketing hash targets
  if (targetId === 'marketing-view' && (String(targetId).includes('deal') || window.location.hash.includes('deal'))) {
    if (typeof window.switchMarketingTab === 'function') {
      window.switchMarketingTab('deals');
    }
  }

  const navBtns = document.querySelectorAll('.crm-nav-item');
  const views = document.querySelectorAll('.crm-view');

  navBtns.forEach(b => b.classList.remove('active'));
  views.forEach(p => {
    p.style.display = 'none';
    p.classList.remove('active');
  });

  const targetBtn = document.querySelector(`.crm-nav-item[data-target="${targetId}"]`);
  if (targetBtn) {
    targetBtn.classList.add('active');
  }

  const targetView = document.getElementById(targetId);
  if (targetView) {
    targetView.style.display = targetId === 'pos-view' ? 'flex' : 'block';
    targetView.classList.add('active');
  }

  const crmMain = document.querySelector('.crm-main');
  if (crmMain) {
    if (targetId === 'pos-view') {
      crmMain.classList.add('pos-active-main');
      document.body.classList.add('pos-register-mode');
    } else {
      crmMain.classList.remove('pos-active-main');
      document.body.classList.remove('pos-register-mode');
    }
  }

  // Update mobile active view title
  const activeHeaderTitle = document.getElementById('mobile-active-view-title');
  if (activeHeaderTitle) {
    let titleText = '';
    if (targetBtn) {
      const activeLabel = targetBtn.querySelector('.label');
      if (activeLabel) titleText = activeLabel.textContent.trim();
    }
    if (!titleText && targetView) {
      const heading = targetView.querySelector('.crm-view-title');
      if (heading) titleText = heading.textContent.trim();
    }
    if (titleText) activeHeaderTitle.textContent = titleText;
  }

  if (typeof window.initAllDefaultDateInputs === 'function') {
    try { window.initAllDefaultDateInputs(); } catch (e) {}
  }

  if (targetId === 'dashboard-view') {
    if (typeof window.renderDashboard === 'function') {
      try { window.renderDashboard(); } catch (e) { console.warn('renderDashboard error:', e); }
    }
  }

  if (targetId === 'live-orders-view') {
    if (typeof window.renderLiveOrders === 'function') {
      try { window.renderLiveOrders(); } catch (e) { console.warn('renderLiveOrders error:', e); }
    }
  }

  if (targetId === 'pos-view') {
    if (typeof window.initPosInterface === 'function') {
      try { window.initPosInterface(); } catch (e) { console.warn('initPosInterface error:', e); }
    }
  }

  if (targetId === 'orders-view') {
    if (typeof window.renderAllOrders === 'function') {
      try { window.renderAllOrders(); } catch (e) { console.warn('renderAllOrders error:', e); }
    }
  }

  if (targetId === 'loyalty-view') {
    if (typeof window.renderLoyalty === 'function') {
      try { window.renderLoyalty(); } catch (e) { console.warn('renderLoyalty error:', e); }
    }
  }

  if (targetId === 'tv-layout-view') {
    if (typeof window.renderTvLayout === 'function') window.renderTvLayout();
    if (typeof window.setupTvLayoutListeners === 'function') window.setupTvLayoutListeners();
  }

  if (targetId === 'analytics-view') {
    if (typeof window.loadAnalytics === 'function') {
      try { window.loadAnalytics(); } catch (e) { console.warn('loadAnalytics error:', e); }
    }
  }

  if (targetId === 'customers-view') {
    if (typeof window.renderCustomers === 'function') {
      try { window.renderCustomers(); } catch (e) { console.warn('renderCustomers error:', e); }
    }
  }

  if (targetId === 'expense-view') {
    if (typeof window.initExpensesV2 === 'function') {
      try { window.initExpensesV2(); } catch (e) { console.warn('initExpensesV2 error:', e); }
    }
  }

  if (targetId === 'catering-view') {
    if (typeof window.renderCateringInquiries === 'function') window.renderCateringInquiries();
    if (typeof window.renderCateringQuotes === 'function') window.renderCateringQuotes();
    if (typeof window.renderConfirmedBookings === 'function') window.renderConfirmedBookings();
    if (typeof window.renderPackageRequests === 'function') window.renderPackageRequests();
    if (typeof window.renderCateringCatalog === 'function') window.renderCateringCatalog();
    if (typeof window.renderCateringPackagesAdmin === 'function') window.renderCateringPackagesAdmin();
  }

  if (targetId === 'payroll-view') {
    if (typeof window.initPayrollModule === 'function') window.initPayrollModule();
  }

  if (targetId === 'careers-view') {
    if (typeof window.renderCareersView === 'function') {
      try { window.renderCareersView(); } catch (e) { console.warn('renderCareersView error:', e); }
    }
  }

  if (targetId === 'inventory-view') {
    if (typeof window.renderInventoryView === 'function') {
      try { window.renderInventoryView(); } catch (e) { console.warn('renderInventoryView error:', e); }
    }
  }

  if (targetId === 'economics-view') {
    if (typeof window.renderEconomics === 'function') {
      try { window.renderEconomics(); } catch (e) { console.warn('renderEconomics error:', e); }
    }
  }

  if (targetId === 'reviews-view') {
    if (typeof window.renderReviews === 'function') {
      try { window.renderReviews(); } catch (e) { console.warn('renderReviews error:', e); }
    }
  }

  if (targetId === 'shipping-manage-view') {
    if (typeof window.fetchRetailOrders === 'function') {
      try { window.fetchRetailOrders(); } catch (e) { console.warn('fetchRetailOrders error:', e); }
    }
    if (typeof window.renderShippingOrders === 'function') {
      try { window.renderShippingOrders(); } catch (e) { console.warn('renderShippingOrders error:', e); }
    }
  }

  if (targetId === 'retail-manage-view') {
    if (typeof window.renderRetailItems === 'function') {
      try { window.renderRetailItems(); } catch (e) { console.warn('renderRetailItems error:', e); }
    }
  }

  if (targetId === 'blog-management') {
    if (typeof window.loadBlogPosts === 'function') {
      try { window.loadBlogPosts(); } catch (e) { console.warn('loadBlogPosts error:', e); }
    }
  }

  if (targetId === 'menu-manage-view') {
    if (typeof window.loadMenuAdmin === 'function') {
      try { window.loadMenuAdmin(); } catch (e) { console.warn('loadMenuAdmin error:', e); }
    }
  }

  if (targetId === 'pickup-view') {
    if (typeof window.loadPickupSettings === 'function') {
      try { window.loadPickupSettings(); } catch (e) { console.warn('loadPickupSettings error:', e); }
    }
    if (typeof window.renderUpcomingScheduledOrders === 'function') {
      try { window.renderUpcomingScheduledOrders(); } catch (e) { console.warn('renderUpcomingScheduledOrders error:', e); }
    }
  }

  if (targetId === 'marketing-view') {
    if (typeof window.populateDealSelects === 'function') {
      try { window.populateDealSelects(); } catch (e) { console.warn('populateDealSelects error:', e); }
    }
    if (typeof window.renderDealsList === 'function') {
      try { window.renderDealsList(); } catch (e) { console.warn('renderDealsList error:', e); }
    }
  }
}
window.switchAdminView = switchAdminView;

window.addEventListener('resize', () => {
  if (window.pageViewsChartInst && document.getElementById('analytics-view')?.classList.contains('active')) {
    window.pageViewsChartInst.resize();
  }
});

document.querySelectorAll('.crm-nav-item').forEach(btn => {
  btn.addEventListener('click', () => {
    const targetId = btn.dataset.target;
    switchAdminView(targetId);
    
    // Close mobile menu if open
    if (window.innerWidth <= 768 && typeof toggleMobileMenu === 'function') {
      const crmNav = document.querySelector('.crm-nav');
      if (crmNav && crmNav.classList.contains('open')) {
        toggleMobileMenu();
      }
    }
  });
});

window.addEventListener('hashchange', () => {
  resolveInitialView();
});

// Mobile Quick Orders Button listener
const quickOrdersBtn = document.getElementById('mobile-quick-orders-btn');
if (quickOrdersBtn) {
  quickOrdersBtn.addEventListener('click', () => {
    switchAdminView('live-orders-view');
  });
}

// Theme Toggle & Initial View Logic
function initThemeAndInitialView() {
  const themeToggle = document.getElementById('theme-toggle');
  const themeIcon = document.getElementById('theme-icon');
  const mobileThemeToggle = document.getElementById('mobile-theme-toggle');
  const currentTheme = localStorage.getItem('adminTheme') || 'dark';
  if (themeIcon) themeIcon.innerHTML = currentTheme === 'light' ? iconSun(16, 'ui-icon ui-icon-no-margin') : iconMoon(16, 'ui-icon ui-icon-no-margin');
  const themeText = document.getElementById('theme-text');
  if (themeText) themeText.textContent = currentTheme === 'light' ? 'Light' : 'Dark';
  const toggleTheme = () => {
    const newTheme = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', newTheme);
    localStorage.setItem('adminTheme', newTheme);
    if (themeIcon) themeIcon.innerHTML = newTheme === 'light' ? iconSun(16, 'ui-icon ui-icon-no-margin') : iconMoon(16, 'ui-icon ui-icon-no-margin');
    if (themeText) themeText.textContent = newTheme === 'light' ? 'Light' : 'Dark';
  };
  if (themeToggle) themeToggle.addEventListener('click', toggleTheme);
  if (mobileThemeToggle) mobileThemeToggle.addEventListener('click', toggleTheme);

  // Initialize date inputs
  if (typeof window.initAllDefaultDateInputs === 'function') {
    try { window.initAllDefaultDateInputs(); } catch (e) {}
  }

  // Sync active view from URL query (?view=...) or hash on initial load
  resolveInitialView();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initThemeAndInitialView);
} else {
  initThemeAndInitialView();
}

// Auto-inject data-labels for mobile responsive tables
function injectTableLabels() {
  document.querySelectorAll('table.crm-table').forEach(table => {
    const headers = Array.from(table.querySelectorAll('thead th')).map(th => th.textContent.trim());
    if (headers.length === 0) return;
    table.querySelectorAll('tbody tr').forEach(tr => {
      if (tr.children.length === 1 || tr.querySelector('td[colspan]')) {
        const singleTd = tr.querySelector('td');
        if (singleTd) singleTd.classList.add('table-empty-cell');
        return;
      }
      Array.from(tr.querySelectorAll('td')).forEach((td, i) => {
        if (!td.hasAttribute('data-label') && headers[i]) {
          td.setAttribute('data-label', headers[i]);
        }
      });
    });
  });
}

function initTableObservers() {
  injectTableLabels();
  // Also observe for dynamically injected tables
  const observer = new MutationObserver(() => injectTableLabels());
  observer.observe(document.body, { childList: true, subtree: true });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initTableObservers);
} else {
  initTableObservers();
}
