import { initCRMData } from './index.js';
import { loadMenuAdmin } from './menu.js';
import { showToast } from './orders.js';
import { db, app } from '../firebase.js';
import { auth } from '../auth.js';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { signInWithEmailAndPassword, onAuthStateChanged, signOut } from 'firebase/auth';
import { collection, doc, updateDoc, addDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { getLang, setLang, toggleLang, applyTranslations } from '../i18n/index.js';
import Chart from 'chart.js/auto';
import { iconStar } from '../icons.js';
import '../lib/button-utils.js';
import { aggregateRevenueBreakdown, calculateOrderFinancials, normalizeChannel, normalizeFulfillmentType, aggregateDailySales, calculateCdtfaTaxReport, generateCdtfaPrintableVoucher } from './revenue-engine.js';

export let state = {
  customers: [],
  orders: [],
  reviews: [],
  catering: [],
  quotes: [],
  packageRequests: [],
  cateringCatalog: [],
  cateringPackages: [],
  agreements: [],
  retailOrders: [],
  tiers: { silver: 100, gold: 300 },
  ingredients: [],
  events: [],
  unitSettings: { foodCostWarningThreshold: 30, foodCostDangerThreshold: 35, primeCostThreshold: 65 },
  unitPlatforms: { doordash: 30, ubereats: 30, grubhub: 30 }
};
window.state = state;


export const loginSection = document.getElementById('login-section');
export const dashboardSection = document.getElementById('dashboard-section');
export const loginForm = document.getElementById('login-form');
export const crmNavLinks = document.querySelectorAll('.crm-nav-item');
export const logoutBtn = document.getElementById('logout-btn');
export const mobileLogoutBtn = document.getElementById('mobile-logout-btn');
export const langToggle = document.getElementById('lang-toggle');
export const mobileLangToggle = document.getElementById('mobile-lang-toggle');
export const mobileMenuBtn = document.getElementById('mobile-menu-btn');
export const navOverlay = document.getElementById('crm-nav-overlay');
export const crmNav = document.querySelector('.crm-nav');
export const errorEl = document.getElementById('login-error');
export const ordersList = document.getElementById('orders-list');
export const pwaInstallBtn = document.getElementById('pwa-install-btn');
export const iosInstallHint = document.getElementById('ios-install-hint');
export const langToggleBtn = document.getElementById('lang-toggle');

// Chart instances
window.profitChartInst = null;
window.profitChartInst = null;

// Init Language
setLang(getLang());
applyTranslations();
if (langToggleBtn) {
  langToggleBtn.addEventListener('click', () => {
    toggleLang();
    applyTranslations();
    if (typeof window.renderEconomics === 'function') window.renderEconomics();
  });
}

// Global escapeHtml utility
export function escapeHtml(str) {
  if (str == null) return '';
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}
window.escapeHtml = escapeHtml;

// PWA Installation Logic
window.quill = null;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  window.deferredPrompt = e;
  if (pwaInstallBtn) pwaInstallBtn.style.display = 'block';
});

if (pwaInstallBtn) {
  pwaInstallBtn.addEventListener('click', async () => {
    if (window.deferredPrompt) {
      window.deferredPrompt.prompt();
      const { outcome } = await window.deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        pwaInstallBtn.style.display = 'none';
      }
      window.deferredPrompt = null;
    }
  });
}

window.addEventListener('appinstalled', () => {
  if (pwaInstallBtn) pwaInstallBtn.style.display = 'none';
  console.log('PWA was installed');
});

// iOS Detection & Hint
export const isIos = () => {
  const userAgent = window.navigator.userAgent.toLowerCase();
  return /iphone|ipad|ipod/.test(userAgent);
};
export const isInStandaloneMode = () => ('standalone' in window.navigator) && (window.navigator.standalone);

if (isIos() && !isInStandaloneMode() && iosInstallHint) {
  iosInstallHint.style.display = 'block';
}

// Mobile Nav Logic
export function toggleMobileMenu() {
  const isOpen = crmNav.classList.contains('open');
  if (isOpen) {
    crmNav.classList.remove('open');
    navOverlay.style.display = 'none';
    navOverlay.style.opacity = '0';
  } else {
    crmNav.classList.add('open');
    navOverlay.style.display = 'block';
    // Small delay to allow display: block to apply before opacity transition
    setTimeout(() => navOverlay.style.opacity = '1', 10);
  }
}

if (mobileMenuBtn) mobileMenuBtn.addEventListener('click', toggleMobileMenu);
if (navOverlay) navOverlay.addEventListener('click', toggleMobileMenu);

window.toggleMobileMenu = toggleMobileMenu;
const mobileCloseBtn = document.getElementById('mobile-close-btn');
if (mobileCloseBtn) mobileCloseBtn.addEventListener('click', toggleMobileMenu);


window.profitChartInst = null;

// Auth State Observer
onAuthStateChanged(auth, (user) => {
  if (user) {
    loginSection.style.display = 'none';
    dashboardSection.style.display = 'block';
    logoutBtn.style.display = 'block';
    const currentEmailEl = document.getElementById('settings-current-email');
    const currentUidEl = document.getElementById('settings-current-uid');
    if (currentEmailEl) currentEmailEl.textContent = user.email || 'N/A';
    if (currentUidEl) currentUidEl.textContent = user.uid || 'N/A';
    
    initCRMData();
    loadMenuAdmin();

    // Preserve and switch to target view requested via deep link (?view=... or #...)
    if (typeof window.resolveInitialView === 'function') {
      window.resolveInitialView();
    } else {
      setTimeout(() => {
        if (typeof window.resolveInitialView === 'function') {
          window.resolveInitialView();
        }
      }, 50);
    }
  } else {
    loginSection.style.display = 'block';
    dashboardSection.style.display = 'none';
    logoutBtn.style.display = 'none';

    
    if (window.ordersUnsub) window.ordersUnsub();
    if (window.reviewsUnsub) window.reviewsUnsub();
    if (window.settingsUnsub) window.settingsUnsub();
    if (window.cateringUnsub) window.cateringUnsub();
    if (window.cateringQuotesUnsub) window.cateringQuotesUnsub();
    if (window.cateringPackageRequestsUnsub) window.cateringPackageRequestsUnsub();
    if (window.dealsUnsub) window.dealsUnsub();
    if (window.ingredientsUnsub) window.ingredientsUnsub();
    if (window.eventsUnsub) window.eventsUnsub();
    if (window.unitSettingsUnsub) window.unitSettingsUnsub();
    if (window.unitPlatformsUnsub) window.unitPlatformsUnsub();
    if (window.analyticsUnsub) window.analyticsUnsub();
    if (window.expensesUnsub) window.expensesUnsub();
    if (window.inventoryUnsub) window.inventoryUnsub();
  }
});

// Login with progressive rate limiting
let failedAdminAttempts = 0;
let lockoutTimer = null;

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (lockoutTimer) return;

  const email = (document.getElementById('admin-email').value || '').trim();
  const password = document.getElementById('admin-password').value || '';
  const submitBtn = loginForm.querySelector('button[type="submit"]');

  if (failedAdminAttempts >= 5) {
    let remainingSeconds = 60;
    if (submitBtn) submitBtn.disabled = true;
    errorEl.textContent = `Too many failed attempts. Please wait ${remainingSeconds}s.`;
    lockoutTimer = setInterval(() => {
      remainingSeconds--;
      if (remainingSeconds <= 0) {
        clearInterval(lockoutTimer);
        lockoutTimer = null;
        failedAdminAttempts = 0;
        if (submitBtn) submitBtn.disabled = false;
        errorEl.textContent = '';
      } else {
        errorEl.textContent = `Too many failed attempts. Please wait ${remainingSeconds}s.`;
      }
    }, 1000);
    return;
  }
  
  try {
    errorEl.textContent = 'Logging in...';
    if (submitBtn) submitBtn.disabled = true;
    await signInWithEmailAndPassword(auth, email, password);
    errorEl.textContent = '';
    failedAdminAttempts = 0;
  } catch (error) {
    failedAdminAttempts++;
    if (failedAdminAttempts >= 5) {
      errorEl.textContent = 'Too many failed attempts. Locked for 60 seconds.';
    } else {
      errorEl.textContent = 'Invalid credentials. Please try again.';
    }
  } finally {
    if (!lockoutTimer && submitBtn) submitBtn.disabled = false;
  }
});

// Logout
logoutBtn.addEventListener('click', () => {
  signOut(auth);
});





export function getTier(spent) {
  if (spent >= state.tiers.gold) return 'Gold';
  if (spent >= state.tiers.silver) return 'Silver';
  return 'Bronze';
}

export function getTierColor(tier) {
  if (tier === 'Gold') return '#FFD700';
  if (tier === 'Silver') return '#C0C0C0';
  return '#CD7F32';
}

export function getTrailerOperatingStatus() {
  try {
    const now = new Date();
    const laString = now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' });
    const laDate = new Date(laString);
    const day = laDate.getDay(); // 0 is Sunday, 1 is Monday ... 6 is Saturday
    const hours = laDate.getHours();
    const minutes = laDate.getMinutes();
    const currentMinutes = hours * 60 + minutes;

    // Strict hours per AGENTS.md:
    // Monday to Saturday: 01:00 PM – 10:30 PM (13:00 to 22:30)
    // Sunday: Closed
    if (day === 0) {
      return {
        isOpen: false,
        text: 'Closed Today · Opens Monday 1:00 PM',
        stateClass: 'closed'
      };
    }

    const openMinutes = 13 * 60; // 13:00 = 780
    const closeMinutes = 22 * 60 + 30; // 22:30 = 1350

    if (currentMinutes >= openMinutes && currentMinutes < closeMinutes) {
      return {
        isOpen: true,
        text: 'Open Now · Closes 10:30 PM',
        stateClass: 'open'
      };
    } else if (currentMinutes < openMinutes) {
      return {
        isOpen: false,
        text: 'Closed · Opens Today at 1:00 PM',
        stateClass: 'busy'
      };
    } else {
      const nextDay = day === 6 ? 'Monday' : 'Tomorrow';
      return {
        isOpen: false,
        text: `Closed for Tonight · Opens ${nextDay} 1:00 PM`,
        stateClass: 'closed'
      };
    }
  } catch (err) {
    return { isOpen: true, text: 'Open Mon–Sat: 1:00 PM – 10:30 PM', stateClass: 'open' };
  }
}

export function updateRevenueTrendChart(days = 30) {
  const revCtx = document.getElementById('revenueChart');
  if (!revCtx) return;

  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);
  startDate.setHours(0, 0, 0, 0);

  const completedOrders = (state.orders || []).filter(o => o.status === 'completed' || o.status === 'partially_refunded' || o.status === 'paid');
  const relevantOrders = completedOrders.filter(o => o.date && o.date >= startDate);

  const dateBuckets = {};
  const dateLabels = [];
  const fullDateKeys = [];

  for (let i = days - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = d.toLocaleDateString('en-US');
    const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    dateBuckets[key] = { netRevenue: 0, count: 0, label };
    dateLabels.push(label);
    fullDateKeys.push(key);
  }

  relevantOrders.forEach(o => {
    const key = o.date ? new Date(o.date).toLocaleDateString('en-US') : '';
    if (key && dateBuckets[key]) {
      const refund = o.refundedAmount || (o.refundedAmountCents ? o.refundedAmountCents / 100 : 0) || 0;
      const gross = typeof o.total === 'number' ? o.total : (parseFloat(o.total) || 0);
      const net = Math.max(0, gross - refund);
      dateBuckets[key].netRevenue += net;
      dateBuckets[key].count += 1;
    }
  });

  const netData = fullDateKeys.map(k => dateBuckets[k].netRevenue);
  const countData = fullDateKeys.map(k => dateBuckets[k].count);

  const totalPeriodNet = netData.reduce((a, b) => a + b, 0);
  const avgDailyNet = days > 0 ? (totalPeriodNet / days) : 0;

  const totalEl = document.getElementById('trend-kpi-total');
  if (totalEl) totalEl.textContent = `$${totalPeriodNet.toFixed(2)}`;
  const avgEl = document.getElementById('trend-kpi-avg');
  if (avgEl) avgEl.textContent = `$${avgDailyNet.toFixed(2)}/d`;

  try {
    if (window.overviewRevenueChart) window.overviewRevenueChart.destroy();

    const ctx2d = revCtx.getContext('2d');
    const gradient = ctx2d.createLinearGradient(0, 0, 0, 240);
    gradient.addColorStop(0, 'rgba(16, 185, 129, 0.28)');
    gradient.addColorStop(0.7, 'rgba(16, 185, 129, 0.04)');
    gradient.addColorStop(1, 'rgba(16, 185, 129, 0.00)');

    window.overviewRevenueChart = new Chart(revCtx, {
      type: 'line',
      data: {
        labels: dateLabels,
        datasets: [{
          label: 'Real Net Take-Home ($)',
          data: netData,
          borderColor: '#10b981',
          borderWidth: 2.5,
          backgroundColor: gradient,
          fill: true,
          tension: 0.35,
          pointRadius: days <= 14 ? 3 : 0,
          pointHoverRadius: 6,
          pointBackgroundColor: '#10b981',
          pointBorderColor: '#ffffff',
          pointBorderWidth: 2,
          pointHitRadius: 10
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: {
          mode: 'index',
          intersect: false
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#09090b',
            titleColor: '#ffffff',
            titleFont: { size: 12, weight: '700' },
            bodyColor: '#10b981',
            bodyFont: { size: 13, weight: '800' },
            borderColor: '#27272a',
            borderWidth: 1,
            padding: 10,
            boxPadding: 4,
            displayColors: false,
            callbacks: {
              title: function(items) {
                return items[0].label || '';
              },
              label: function(context) {
                const val = context.parsed.y || 0;
                const idx = context.dataIndex;
                const count = countData[idx] || 0;
                return [
                  `Net: $${val.toFixed(2)}`,
                  `Orders: ${count} ticket${count === 1 ? '' : 's'}`
                ];
              }
            }
          }
        },
        scales: {
          y: {
            beginAtZero: true,
            grid: {
              color: 'rgba(255, 255, 255, 0.05)',
              drawBorder: false
            },
            ticks: {
              color: '#71717a',
              font: { size: 11, family: 'monospace' },
              callback: function(value) {
                return '$' + value;
              }
            }
          },
          x: {
            grid: { display: false },
            ticks: {
              color: '#71717a',
              font: { size: 10.5 },
              maxTicksLimit: days === 30 ? 8 : (days === 14 ? 7 : 7)
            }
          }
        }
      }
    });
  } catch (chartErr) {
    console.warn('overviewRevenueChart render notice:', chartErr);
  }
}

window.revenueTrendRange = 30;

window.switchRevenueTrendRange = (days) => {
  window.revenueTrendRange = days;
  [7, 14, 30].forEach(d => {
    const btn = document.getElementById(`btn-trend-${d}d`);
    if (btn) {
      if (d === days) btn.classList.add('active');
      else btn.classList.remove('active');
    }
  });
  const titleEl = document.getElementById('revenue-trend-title');
  if (titleEl) titleEl.textContent = `${days}-Day Revenue Trend`;
  updateRevenueTrendChart(days);
};

window.renderDashboard = renderDashboard;
window.getTrailerOperatingStatus = getTrailerOperatingStatus;
export function renderDashboard() {
  const completedOrders = (state.orders || []).filter(o => o.status === 'completed' || o.status === 'partially_refunded');
  const totalRevenue = completedOrders.reduce((sum, o) => {
    const refund = o.refundedAmount || (o.refundedAmountCents ? o.refundedAmountCents / 100 : 0) || 0;
    const gross = typeof o.total === 'number' ? o.total : (parseFloat(o.total) || 0);
    return sum + Math.max(0, gross - refund);
  }, 0);
  const aov = completedOrders.length > 0 ? (totalRevenue / completedOrders.length) : 0;
  const repeatCustomers = (state.customers || []).filter(c => c.totalOrders > 1).length;
  const repeatRate = state.customers && state.customers.length > 0 ? (repeatCustomers / state.customers.length) * 100 : 0;

  // --- 0. Trailer Operating Status ---
  const trailerStatus = getTrailerOperatingStatus();
  const trailerBadgeEl = document.getElementById('dash-trailer-status-badge');
  const trailerTextEl = document.getElementById('dash-trailer-status-text');
  if (trailerTextEl) trailerTextEl.textContent = trailerStatus.text;
  if (trailerBadgeEl) {
    const dot = trailerBadgeEl.querySelector('.flat-status-dot');
    if (dot) {
      dot.className = `flat-status-dot ${trailerStatus.stateClass}`;
      if (trailerStatus.stateClass === 'open') {
        trailerBadgeEl.style.background = 'rgba(16,185,129,0.1)';
        trailerBadgeEl.style.borderColor = 'rgba(16,185,129,0.3)';
        trailerBadgeEl.style.color = '#10b981';
      } else if (trailerStatus.stateClass === 'busy') {
        trailerBadgeEl.style.background = 'rgba(245,158,11,0.1)';
        trailerBadgeEl.style.borderColor = 'rgba(245,158,11,0.3)';
        trailerBadgeEl.style.color = '#f59e0b';
      } else {
        trailerBadgeEl.style.background = 'rgba(100,116,139,0.1)';
        trailerBadgeEl.style.borderColor = 'rgba(100,116,139,0.3)';
        trailerBadgeEl.style.color = '#94a3b8';
      }
    }
  }

  // --- 1. Today's Executive Pulse & Real Revenue Engine ---
  const toLaDateString = (d) => {
    if (!d) return '';
    const dateObj = d instanceof Date ? d : new Date(d);
    return isNaN(dateObj.getTime()) ? '' : dateObj.toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles' });
  };
  const todayStr = toLaDateString(new Date());
  const todayOrders = (state.orders || []).filter(o => o.date && toLaDateString(o.date) === todayStr);
  const todayCompleted = todayOrders.filter(o => o.status === 'completed' || o.status === 'partially_refunded');
  const todayPending = todayOrders.filter(o => o.status === 'pending');
  const todayCancelled = todayOrders.filter(o => o.status === 'cancelled' || o.status === 'canceled' || o.status === 'refunded');
  const todayActive = todayOrders.filter(o => o.status !== 'cancelled' && o.status !== 'canceled' && o.status !== 'refunded');

  // Compute exact financial breakdown with delivery app commissions (30% delivery / 6% pickup), tax, and coupons
  const revReport = aggregateRevenueBreakdown(todayCompleted);
  state.todayRevenueReport = revReport;

  const todayRefunds = todayOrders.reduce((sum, o) => {
    const refund = o.refundedAmount || (o.refundedAmountCents ? o.refundedAmountCents / 100 : 0) || 0;
    return sum + refund;
  }, 0);
  let todayItemsSold = 0;
  todayCompleted.forEach(o => {
    (o.items || []).forEach(i => { todayItemsSold += (i.qty || i.quantity || 1); });
  });

  const todayRevEl = document.getElementById('today-revenue');
  const todayRevSubtext = document.getElementById('today-revenue-subtext');
  if (todayRevEl) {
    todayRevEl.textContent = '$' + revReport.realNetTakeHome.toFixed(2);
  }
  if (todayRevSubtext) {
    const totalCuts = revReport.appCommissions + revReport.processingFees;
    if (revReport.totalOrders > 0) {
      todayRevSubtext.innerHTML = `Gross $${revReport.effectiveGross.toFixed(2)} &middot; Tax -$${revReport.salesTax.toFixed(2)} &middot; Cuts -$${totalCuts.toFixed(2)}`;
    } else if (todayRefunds > 0) {
      todayRevSubtext.textContent = `Gross: $${(revReport.effectiveGross + todayRefunds).toFixed(2)} · Refunds: -$${todayRefunds.toFixed(2)}`;
    } else {
      todayRevSubtext.textContent = 'Real take-home after tax, 30%/6% app cuts & promos';
    }
  }

  // Update Overview Channel Cards
  const chCardsNet = document.getElementById('channel-cards-net');
  const chCardsSub = document.getElementById('channel-cards-subtext');
  if (chCardsNet) chCardsNet.textContent = '$' + revReport.channels.cards.realNet.toFixed(2);
  if (chCardsSub) chCardsSub.textContent = `${revReport.channels.cards.orderCount} orders · 0% app cut · Net of tax & card fee`;

  const chDdNet = document.getElementById('channel-doordash-net');
  const chDdSub = document.getElementById('channel-doordash-subtext');
  if (chDdNet) chDdNet.textContent = '$' + revReport.channels.doordash.realNet.toFixed(2);
  if (chDdSub) {
    const dd = revReport.channels.doordash;
    chDdSub.textContent = `${dd.orderCount} orders · ${dd.deliveryOrders} del (30%) · ${dd.pickupOrders} pick (6%)`;
  }

  const chGhNet = document.getElementById('channel-grubhub-net');
  const chGhSub = document.getElementById('channel-grubhub-subtext');
  if (chGhNet) chGhNet.textContent = '$' + revReport.channels.grubhub.realNet.toFixed(2);
  if (chGhSub) {
    const gh = revReport.channels.grubhub;
    chGhSub.textContent = `${gh.orderCount} orders · ${gh.deliveryOrders} del (30%) · ${gh.pickupOrders} pick (6%)`;
  }

  const chUeNet = document.getElementById('channel-ubereats-net');
  const chUeSub = document.getElementById('channel-ubereats-subtext');
  if (chUeNet) chUeNet.textContent = '$' + revReport.channels.ubereats.realNet.toFixed(2);
  if (chUeSub) {
    const ue = revReport.channels.ubereats;
    chUeSub.textContent = `${ue.orderCount} orders · ${ue.deliveryOrders} del (30%) · ${ue.pickupOrders} pick (6%)`;
  }

  const todayOrdEl = document.getElementById('today-orders');
  if (todayOrdEl) {
    if (todayCancelled.length > 0) {
      todayOrdEl.innerHTML = `${todayActive.length} <small style="font-size: 12px; font-weight: normal; color: #ef4444;">(${todayCancelled.length} ref)</small>`;
    } else {
      todayOrdEl.textContent = todayOrders.length;
    }
  }

  const todayItemsEl = document.getElementById('today-items-sold');
  if (todayItemsEl) todayItemsEl.textContent = todayItemsSold;

  const todayPendEl = document.getElementById('today-pending');
  if (todayPendEl) {
    todayPendEl.textContent = todayPending.length;
    todayPendEl.style.color = todayPending.length > 0 ? '#f59e0b' : '#10b981';
  }

  // --- 2. Cross-Department Pulse: Catering ---
  const activeInquiries = (state.catering || []).filter(c => c.status === 'new' || c.status === 'contacted').length;
  const activeQuotes = (state.quotes || []).filter(q => q.status === 'sent' || q.status === 'viewed' || q.status === 'draft').length;
  const activeWaivers = (state.agreements || []).filter(a => a.status === 'sent' || a.status === 'signed_cash_pending').length;
  const quotePipe = (state.quotes || []).filter(q => q.status !== 'declined' && q.status !== 'expired' && q.status !== 'canceled').reduce((sum, q) => sum + (Number(q.pricing?.total) || 0), 0);
  const waiverPipe = (state.agreements || []).filter(a => a.status !== 'cancelled').reduce((sum, a) => sum + (Number(a.pricing?.estimatedTotal) || 0), 0);
  const totalCateringPipeline = quotePipe + waiverPipe;

  const inqEl = document.getElementById('dash-cat-inquiries');
  if (inqEl) inqEl.textContent = activeInquiries;
  const qtsEl = document.getElementById('dash-cat-quotes');
  if (qtsEl) qtsEl.textContent = activeQuotes;
  const wvsEl = document.getElementById('dash-cat-waivers');
  if (wvsEl) wvsEl.textContent = activeWaivers;
  const pipEl = document.getElementById('dash-cat-pipeline');
  if (pipEl) pipEl.textContent = `$${totalCateringPipeline.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

  // --- 3. Cross-Department Pulse: Retail & Operations ---
  const pendingShipments = (state.retailOrders || []).filter(r => r.status === 'paid' || r.status === 'processing' || r.status === 'pending').length;
  const retailSales = (state.retailOrders || []).filter(r => r.status !== 'cancelled' && r.status !== 'refunded').reduce((sum, r) => sum + (Number(r.total) || 0), 0);
  const pickupCount = todayOrders.filter(o => o.fulfillmentType === 'pickup' || o.fulfillment === 'pickup').length;

  const shipEl = document.getElementById('dash-pending-shipments');
  if (shipEl) shipEl.textContent = pendingShipments;
  const retEl = document.getElementById('dash-retail-sales');
  if (retEl) retEl.textContent = `$${retailSales.toFixed(2)}`;
  const pickEl = document.getElementById('dash-pickup-orders');
  if (pickEl) pickEl.textContent = pickupCount;

  // --- 4. Cross-Department Pulse: Reviews & Loyalty ---
  const reviews = state.reviews || [];
  const avgRating = reviews.length > 0 ? (reviews.reduce((acc, r) => acc + (Number(r.rating) || 5), 0) / reviews.length).toFixed(1) : '5.0';
  const loyaltyMembers = (state.customers || []).filter(c => (c.loyaltyPoints && c.loyaltyPoints > 0) || (c.totalOrders && c.totalOrders > 1)).length;

  const rateEl = document.getElementById('dash-avg-rating');
  if (rateEl) rateEl.textContent = `${avgRating} / 5.0`;
  const revCountEl = document.getElementById('dash-review-count');
  if (revCountEl) revCountEl.textContent = reviews.length;
  const loyEl = document.getElementById('dash-loyalty-members');
  if (loyEl) loyEl.textContent = loyaltyMembers;
  const rrEl = document.getElementById('dash-repeat-rate');
  if (rrEl) rrEl.textContent = `${Math.round(repeatRate)}%`;

  // --- 5. Cross-Department Pulse: Economics & Volume ---
  const revEl = document.getElementById('dash-total-revenue');
  if (revEl) revEl.textContent = `$${totalRevenue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const aovEl = document.getElementById('dash-aov');
  if (aovEl) aovEl.textContent = `$${aov.toFixed(2)}`;
  const custEl = document.getElementById('dash-total-customers');
  if (custEl) custEl.textContent = (state.customers || []).length;
  const ordEl = document.getElementById('dash-total-orders');
  if (ordEl) ordEl.textContent = (state.orders || []).length;

  // --- 6. Flat Charts: 30-Day Revenue Trend (Modern Fintech & Emerald Aesthetic) ---
  updateRevenueTrendChart(window.revenueTrendRange || 30);

  // --- 7. Flat Charts: Top Items Sold ---
  const itemCounts = {};
  completedOrders.forEach(o => {
    if (!o.items) return;
    o.items.forEach(i => {
      if (i.price === 0 || i.basePriceMoney === 0) return;
      const cleanName = (i.name || 'Unknown').trim().toLowerCase().replace(/(^|\s)\S/g, l => l.toUpperCase());
      itemCounts[cleanName] = (itemCounts[cleanName] || 0) + (i.qty || i.quantity || 1);
    });
  });
  const sortedItems = Object.entries(itemCounts).sort((a, b) => b[1] - a[1]).slice(0, 6);

  const topCtx = document.getElementById('topItemsChart');
  if (topCtx) {
    try {
      if (window.overviewTopItemsChart) window.overviewTopItemsChart.destroy();
      const flatColors = ['#e11d48', '#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#06b6d4'];
      window.overviewTopItemsChart = new Chart(topCtx, {
        type: 'bar',
        data: {
          labels: sortedItems.map(i => i[0].substring(0, 15) + (i[0].length > 15 ? '...' : '')),
          datasets: [{
            label: 'Quantity Sold',
            data: sortedItems.map(i => i[1]),
            backgroundColor: flatColors.slice(0, sortedItems.length),
            borderRadius: 6
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            y: {
              beginAtZero: true,
              grid: { color: 'rgba(255, 255, 255, 0.05)' },
              ticks: { color: '#a1a1aa', stepSize: 1, font: { size: 11 } }
            },
            x: {
              grid: { display: false },
              ticks: { color: '#a1a1aa', font: { size: 11 } }
            }
          }
        }
      });
    } catch (chartErr) {
      console.warn('overviewTopItemsChart render notice:', chartErr);
    }
  }

  // --- 8. Unified Live Operations Feed ---
  const feedEl = document.getElementById('dash-activity-feed');
  if (feedEl) {
    feedEl.innerHTML = '';
    const events = [];

    (state.orders || []).slice(0, 8).forEach(o => {
      events.push({
        type: 'order',
        date: o.date || new Date(),
        title: o.customerName || 'Guest Order',
        detail: `$${(o.total || 0).toFixed(2)} · ${(o.items || []).length} items`,
        badge: o.status === 'completed' ? 'Completed' : (o.status === 'pending' ? 'Kitchen Queue' : o.status),
        badgeColor: o.status === 'completed' ? '#10b981' : '#f59e0b'
      });
    });

    (state.agreements || []).slice(0, 4).forEach(a => {
      events.push({
        type: 'waiver',
        date: a.createdAtDate || new Date(),
        title: `${a.client?.name || 'Client'} (Catering)`,
        detail: `${a.agreementNumber} · $${(Number(a.pricing?.estimatedTotal) || 0).toFixed(2)}`,
        badge: a.status === 'deposit_paid' ? 'Deposit Paid' : (a.status === 'signed_cash_pending' ? 'Signed Cash' : 'Waiver Sent'),
        badgeColor: a.status === 'deposit_paid' ? '#10b981' : '#3b82f6'
      });
    });

    (state.reviews || []).slice(0, 3).forEach(r => {
      events.push({
        type: 'review',
        date: r.date || new Date(),
        title: `${r.name || 'Verified Customer'}`,
        detail: `${Number(r.rating) || 5}/5 - "${(r.comment || 'Authentic Afghan food').substring(0, 40)}..."`,
        badge: 'Review',
        badgeColor: '#f59e0b'
      });
    });

    events.sort((a, b) => b.date - a.date);

    if (events.length === 0) {
      feedEl.innerHTML = '<div style="padding: 16px; text-align: center; color: var(--text-muted); font-size: 13px;">No recent activity logged yet.</div>';
    } else {
      events.slice(0, 6).forEach(ev => {
        const div = document.createElement('div');
        div.className = 'crm-feed-item';
        div.style.cssText = 'display: flex; align-items: center; justify-content: space-between; padding: 10px 12px; border-bottom: 1px solid var(--border-admin); gap: 10px;';
        div.innerHTML = `
          <div style="min-width: 0;">
            <div style="font-weight: 700; font-size: 12.5px; color: var(--text-main); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(ev.title)}</div>
            <div style="font-size: 11px; color: var(--text-muted);">${escapeHtml(ev.detail)}</div>
          </div>
          <span style="font-size: 10px; font-weight: 700; padding: 2px 8px; border-radius: 2px; background: ${ev.badgeColor}22; color: ${ev.badgeColor}; border: 1px solid ${ev.badgeColor}44; white-space: nowrap;">
            ${escapeHtml(ev.badge)}
          </span>
        `;
        feedEl.appendChild(div);
      });
    }
  }

  // --- 9. Top VIP Guests Leaderboard ---
  const spendersEl = document.getElementById('dash-top-spenders');
  if (spendersEl) {
    spendersEl.innerHTML = '';
    const topSpenders = (state.customers || []).slice(0, 5);
    if (topSpenders.length === 0) {
      spendersEl.innerHTML = '<div style="padding: 16px; text-align: center; color: var(--text-muted); font-size: 13px;">No customer order records yet.</div>';
    } else {
      topSpenders.forEach((c, idx) => {
        const tier = getTier(c.totalSpent);
        const tierColor = getTierColor(tier);
        const d = document.createElement('div');
        d.className = 'crm-list-item';
        d.style.cssText = 'display: flex; align-items: center; justify-content: space-between; padding: 10px 12px; border-bottom: 1px solid var(--border-admin); cursor: pointer; transition: background 0.15s ease;';
        d.title = 'Click to open customer CRM record';
        d.onclick = () => {
          if (window.openCustomerDetails) window.openCustomerDetails(c.phone);
          else document.querySelector('[data-target="customers-view"]').click();
        };
        d.innerHTML = `
          <div style="display: flex; align-items: center; gap: 8px; min-width: 0;">
            <span style="width: 18px; font-size: 11px; font-weight: 800; color: var(--text-dim); text-align: center;">#${idx + 1}</span>
            <div style="min-width: 0;">
              <div style="font-weight: 700; font-size: 12.5px; color: var(--text-main); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(c.name || 'Valued Guest')}</div>
              <div style="font-size: 11px; color: var(--text-muted);">${c.totalOrders || 1} orders · ${escapeHtml(c.phone || '')}</div>
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="font-size: 10px; font-weight: 700; padding: 2px 7px; border-radius: 2px; background: ${tierColor}22; color: ${tierColor}; border: 1px solid ${tierColor}44;">${tier}</span>
            <strong style="color: #10b981; font-weight: 800; font-size: 13px;">$${(c.totalSpent || 0).toFixed(2)}</strong>
          </div>
        `;
        spendersEl.appendChild(d);
      });
    }
  }
}
export { renderCustomers, openCustomerDetail, closeCustomerSlideOver } from './customers.js';



export function renderAllOrders() {
  const tbody = document.getElementById('orders-table-body');
  if(!tbody) return;
  const term = (document.getElementById('order-search')?.value || '').toLowerCase().trim();
  const statusFilter = document.getElementById('order-status-filter')?.value || 'all';
  const channelFilter = document.getElementById('order-channel-filter')?.value || 'all';
  const fulfillmentFilter = document.getElementById('order-fulfillment-filter')?.value || 'all';

  const channelLabels = {
    doordash: 'DoorDash',
    ubereats: 'Uber Eats',
    grubhub: 'Grubhub',
    cards: 'Direct Cards',
    cash: 'Direct Cash',
    other: 'Direct Order'
  };

  tbody.innerHTML = '';
  const filteredOrders = (state.orders || [])
    .filter(o => !term || (o.id && o.id.toLowerCase().includes(term)) || (o.customerName && o.customerName.toLowerCase().includes(term)))
    .filter(o => statusFilter === 'all' || o.status === statusFilter)
    .filter(o => {
      if (channelFilter === 'all') return true;
      const c = normalizeChannel(o.source || o.channel, o.sourceName || o.method, o.tenders, o.tenderType);
      return c === channelFilter;
    })
    .filter(o => {
      if (fulfillmentFilter === 'all') return true;
      const f = normalizeFulfillmentType(o);
      return f === fulfillmentFilter;
    });

  if (filteredOrders.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; padding: 48px 16px; color: var(--text-muted); font-size: 13px;">
          <div style="font-weight: 700; color: var(--text-main); font-size: 16px; margin-bottom: 6px;">No orders found</div>
          <div>No orders match your current filter or search criteria.</div>
          ${term || statusFilter !== 'all' || channelFilter !== 'all' || fulfillmentFilter !== 'all' ? `
            <button type="button" class="btn-outline btn-sm" onclick="document.getElementById('order-search').value='';document.getElementById('order-status-filter').value='all';document.getElementById('order-channel-filter').value='all';document.getElementById('order-fulfillment-filter').value='all';window.renderAllOrders();" style="margin-top: 12px;">Reset Filters</button>
          ` : ''}
        </td>
      </tr>
    `;
    return;
  }

  filteredOrders.forEach(o => {
      const refund = o.refundedAmount || (o.refundedAmountCents ? o.refundedAmountCents / 100 : 0) || 0;
      const gross = typeof o.total === 'number' ? o.total : (parseFloat(o.total) || 0);
      const net = Math.max(0, gross - refund);

      const channel = normalizeChannel(o);
      const channelName = channelLabels[channel] || (o.source || o.method || 'Direct');
      const fulfillmentType = normalizeFulfillmentType(o);
      const isDelivery = fulfillmentType === 'delivery';

      let statusBadgeHtml = `<span class="status-badge status-pending">${escapeHtml(o.status || 'pending')}</span>`;
      if (o.status === 'completed') {
        statusBadgeHtml = `<span class="status-badge status-completed">completed</span>`;
      } else if (o.status === 'cancelled') {
        statusBadgeHtml = `<span class="status-badge status-cancelled">cancelled</span>`;
      } else if (o.status === 'refunded') {
        statusBadgeHtml = `<span class="status-badge" style="background: transparent; color: #ef4444; border: 1px solid var(--border-admin); font-weight: 700;">REFUNDED</span>`;
      } else if (o.status === 'partially_refunded') {
        statusBadgeHtml = `<span class="status-badge" style="background: transparent; color: #f59e0b; border: 1px solid var(--border-admin); font-weight: 700;">PARTIAL REFUND</span>`;
      }

      let totalDisplay = `$${gross.toFixed(2)}`;
      if (refund > 0) {
        totalDisplay = `<div><strong style="color: var(--accent-admin);">$${net.toFixed(2)}</strong> <span style="font-size: 11px; color: #ef4444; display: block; text-decoration: line-through;">$${gross.toFixed(2)}</span></div>`;
      }

      const tr = document.createElement('tr');
      tr.style.cursor = 'pointer';
      tr.innerHTML = `
        <td data-label="ID">${o.id.substring(0,8)}</td>
        <td data-label="Customer"><strong>${escapeHtml(o.customerName || 'Guest')}</strong></td>
        <td data-label="Channel &amp; Type">
          <div style="display: flex; gap: 4px; align-items: center; flex-wrap: wrap;">
            <span class="order-channel-badge badge-${channel}">${escapeHtml(channelName)}</span>
            <span class="badge-fulfillment ${isDelivery ? 'badge-delivery' : 'badge-pickup'}">${isDelivery ? 'Delivery' : 'Pickup'}</span>
          </div>
        </td>
        <td data-label="Date">${o.date ? o.date.toLocaleDateString() : 'N/A'}</td>
        <td data-label="Total">${totalDisplay}</td>
        <td data-label="Status">${statusBadgeHtml}</td>
      `;
      tr.addEventListener('click', () => window.openMockOrderDetail(o));
      tbody.appendChild(tr);
    });
}
window.renderAllOrders = renderAllOrders;

// CSV Export for Orders
export const exportOrdersBtn = document.getElementById('export-orders-btn');
if (exportOrdersBtn) {
  exportOrdersBtn.addEventListener('click', () => {
    if (state.orders.length === 0) return alert('No orders to export.');
    
    const headers = ['Order ID', 'Customer', 'Date', 'Status', 'Gross Total', 'Refunded', 'Net Total', 'Items'];
    const rows = state.orders.map(o => {
      const itemsStr = (o.items || []).map(i => `${(i.qty || i.quantity || 1)}x ${i.name}`).join('; ');
      const refund = o.refundedAmount || (o.refundedAmountCents ? o.refundedAmountCents / 100 : 0) || 0;
      const gross = typeof o.total === 'number' ? o.total : (parseFloat(o.total) || 0);
      const net = Math.max(0, gross - refund);
      return [
        o.id,
        o.customerName || 'Unknown',
        o.date.toISOString(),
        o.status,
        gross.toFixed(2),
        refund.toFixed(2),
        net.toFixed(2),
        `"${itemsStr}"`
      ];
    });
    
    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `orders_export_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  });
}

window.openMockOrderDetail = (order) => {
  const shortId = order.id ? (order.id.length > 8 ? order.id.slice(0, 8).toUpperCase() : order.id) : '...';
  const orderTitleEl = document.getElementById('modal-order-title');
  if (orderTitleEl) {
    orderTitleEl.textContent = `Order #${shortId}`;
    orderTitleEl.title = `Full ID: ${order.id}`;
  }
  const content = document.getElementById('modal-order-content');
  if (!content) return;

  const channelLabels = {
    doordash: 'DoorDash',
    ubereats: 'Uber Eats',
    grubhub: 'Grubhub',
    cards: 'Direct Cards (Trailer / Web)',
    cash: 'Direct Cash (Trailer)',
    other: 'Direct Order'
  };

  const channel = normalizeChannel(order);
  const channelName = channelLabels[channel] || (order.source || order.method || 'Direct');
  const fulfillmentType = normalizeFulfillmentType(order);
  const isDelivery = fulfillmentType === 'delivery';

  // Compute realistic net financials
  const fin = calculateOrderFinancials(order) || {
    grossTotal: typeof order.total === 'number' ? order.total : (parseFloat(order.total) || 0),
    effectiveGross: typeof order.total === 'number' ? order.total : (parseFloat(order.total) || 0),
    subtotal: typeof order.subtotal === 'number' ? order.subtotal : (parseFloat(order.total) || 0),
    tax: Number(order.tax || 0),
    discount: Number(order.discount || 0),
    commission: 0,
    commissionRatePercent: isDelivery ? 30 : 6,
    processingFee: 0,
    realNetPayout: typeof order.total === 'number' ? order.total : (parseFloat(order.total) || 0)
  };
  
  const isOrderRefunded = order.status === 'refunded';
  const refund = order.refundedAmount || (order.refundedAmountCents ? order.refundedAmountCents / 100 : 0) || 0;
  
  const itemsHtml = (order.items || []).map(i => {
    const qty = i.quantity || i.qty || 1;
    const price = parseFloat(i.price) || 0;
    const isItemRefunded = isOrderRefunded || i.refunded || i.isRefunded || i.status === 'refunded' ||
      (order.returns && order.returns.some(r => (r.returnLineItems || []).some(rli => rli.name === i.name)));
    return `
    <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--border-admin); padding: 10px 0; gap: 12px; ${isItemRefunded ? 'background: rgba(239, 68, 68, 0.05); padding-left: 8px; padding-right: 8px; border-radius: 2px;' : ''}">
      <div style="min-width: 0; word-break: break-word;">
        <span style="font-weight: 500; font-size: 14px; ${isItemRefunded ? 'text-decoration: line-through; color: var(--text-muted);' : ''}">
          <strong style="color: ${isItemRefunded ? '#ef4444' : 'var(--accent-admin)'};">${qty}x</strong> ${escapeHtml(i.name)}
        </span>
        ${isItemRefunded ? `<span style="display: inline-block; font-size: 10px; font-weight: 800; color: #ef4444; border: 1px solid rgba(239, 68, 68, 0.4); background: rgba(239, 68, 68, 0.1); padding: 1px 6px; border-radius: 2px; margin-left: 8px; text-transform: uppercase;">REFUNDED ITEM</span>` : ''}
      </div>
      <span style="font-weight: 600; font-size: 14px; flex-shrink: 0; ${isItemRefunded ? 'color: #ef4444;' : ''}">
        ${isItemRefunded ? `-$${(price * qty).toFixed(2)}` : `$${(price * qty).toFixed(2)}`}
      </span>
    </div>
  `}).join('');

  const dateStr = order.date ? (order.date.toLocaleString ? order.date.toLocaleString() : new Date(order.date).toLocaleString()) : 'Unknown';

  const gross = typeof order.total === 'number' ? order.total : (parseFloat(order.total) || 0);
  const net = Math.max(0, gross - refund);

  let statusBadgeHtml = `<span class="status-badge status-pending">${escapeHtml(order.status || 'pending')}</span>`;
  if (order.status === 'completed') {
    statusBadgeHtml = `<span class="status-badge status-completed">Completed</span>`;
  } else if (order.status === 'cancelled') {
    statusBadgeHtml = `<span class="status-badge status-cancelled">Cancelled</span>`;
  } else if (order.status === 'refunded') {
    statusBadgeHtml = `<span class="status-badge" style="background: transparent; color: #ef4444; border: 1px solid var(--border-admin); font-weight: 700;">REFUNDED</span>`;
  } else if (order.status === 'partially_refunded') {
    statusBadgeHtml = `<span class="status-badge" style="background: transparent; color: #f59e0b; border: 1px solid var(--border-admin); font-weight: 700;">PARTIAL REFUND</span>`;
  }

  const deliveryAddress = order.deliveryAddress || order.address || (order.fulfillments?.[0]?.deliveryDetails?.recipient?.address?.addressLine1) || '';
  const driverNote = order.driverNote || order.courierNote || '';
  const pType = order.pickup?.type === 'scheduled' ? 'Scheduled' : 'ASAP';

  const fulfillmentBannerHtml = isDelivery ? `
    <div style="background: var(--surface-admin); border: 1px solid var(--border-admin); border-left: 3px solid #ef4444; border-radius: 2px; padding: 10px 12px; margin-bottom: 16px;">
      <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
        <span style="color: #ef4444; font-weight: 800; font-size: 12px; letter-spacing: 0.5px; display: inline-flex; align-items: center; gap: 6px;">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="ui-icon ui-icon-no-margin"><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>
          DELIVERY &middot; DRIVER COLLECTS (${escapeHtml(channelName)})
        </span>
        <span class="badge-fulfillment badge-delivery">DELIVERY</span>
      </div>
      ${deliveryAddress ? `<div style="font-size: 13px; color: var(--text-main); margin-top: 6px;"><strong>Deliver to:</strong> ${escapeHtml(deliveryAddress)}</div>` : ''}
      ${driverNote ? `<div style="font-size: 12px; color: var(--text-muted); margin-top: 3px;"><strong>Courier Note:</strong> ${escapeHtml(driverNote)}</div>` : ''}
    </div>
  ` : `
    <div style="background: var(--surface-admin); border: 1px solid var(--border-admin); border-left: 3px solid #10b981; border-radius: 2px; padding: 10px 12px; margin-bottom: 16px;">
      <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
        <span style="color: #10b981; font-weight: 800; font-size: 12px; letter-spacing: 0.5px; display: inline-flex; align-items: center; gap: 6px;">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="ui-icon ui-icon-no-margin"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline></svg>
          TRAILER PICKUP &middot; CUSTOMER AT WINDOW (${escapeHtml(pType)})
        </span>
        <span class="badge-fulfillment badge-pickup">PICKUP</span>
      </div>
    </div>
  `;

  const returnsHtml = (order.returns && order.returns.length > 0) ? `
    <div style="margin-top: 16px; background: var(--surface-admin); border: 1px solid var(--border-admin); border-radius: 2px; padding: 12px;">
      <div style="font-size: 12px; font-weight: 700; color: #ef4444; text-transform: uppercase; margin-bottom: 6px; display: flex; align-items: center; gap: 6px;">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="ui-icon ui-icon-no-margin"><polyline points="9 14 4 9 9 4"></polyline><path d="M20 20v-7a4 4 0 0 0-4-4H4"></path></svg>
        <span>Returned / Refunded Items</span>
      </div>
      ${order.returns.map(r => `
        <div style="font-size: 13px; color: var(--text-main);">
          ${(r.returnLineItems || []).map(rli => `
            <div style="display: flex; justify-content: space-between; padding: 3px 0; border-bottom: 1px dashed rgba(239, 68, 68, 0.2);">
              <span>${escapeHtml(rli.quantity || 1)}x ${escapeHtml(rli.name)}</span>
              <span style="color: #ef4444; font-weight: 600;">-$${Number(rli.amount || 0).toFixed(2)}</span>
            </div>
          `).join('')}
        </div>
      `).join('')}
    </div>
  ` : '';

  // Commission and fee explanation text
  let feeRowHtml = '';
  if (fin.isDeliveryApp) {
    feeRowHtml = `
      <div style="display: flex; justify-content: space-between; margin-bottom: 6px; color: #f59e0b; font-size: 13.5px;">
        <span>${escapeHtml(channelName)} Commission (${fin.commissionRatePercent}% on ${isDelivery ? 'delivery' : 'pickup'}):</span>
        <span style="font-weight: 600;">-$${fin.commission.toFixed(2)}</span>
      </div>
    `;
  } else if (fin.channel === 'cards' && fin.processingFee > 0) {
    feeRowHtml = `
      <div style="display: flex; justify-content: space-between; margin-bottom: 6px; color: var(--text-muted); font-size: 13.5px;">
        <span>Card Processing Fee (Square ~2.6% + 10&cent;):</span>
        <span style="font-weight: 600;">-$${fin.processingFee.toFixed(2)}</span>
      </div>
    `;
  }

  content.innerHTML = `
    <!-- Order ID info banner -->
    <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; background: rgba(255,255,255,0.04); border: 1px solid var(--border-admin); border-radius: 4px; padding: 8px 12px; margin-bottom: 16px;">
      <div style="min-width: 0; flex: 1; overflow: hidden;">
        <div style="font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 600; letter-spacing: 0.5px;">Order ID</div>
        <div style="font-family: monospace; font-size: 13px; color: var(--text-main); word-break: break-all; user-select: all;">${escapeHtml(order.id)}</div>
      </div>
      <button type="button" class="btn-outline btn-small" style="padding: 4px 10px; font-size: 12px; flex-shrink: 0;" onclick="navigator.clipboard && navigator.clipboard.writeText('${escapeHtml(order.id)}'); window.showToast && window.showToast('Order ID copied!');">Copy</button>
    </div>

    <!-- Fulfillment Banner (Delivery vs Pickup) -->
    ${fulfillmentBannerHtml}

    <!-- Customer and Date Meta -->
    <div style="background: rgba(255,255,255,0.02); border: 1px solid var(--border-admin); border-radius: 4px; padding: 12px; margin-bottom: 16px; font-size: 14px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
      <div>
        <div style="color: var(--text-muted); margin-bottom: 4px;">Customer: <strong style="color: var(--text-main);">${escapeHtml(order.customerName || 'Walk-in / Guest')}</strong></div>
        <div style="color: var(--text-muted); font-size: 13px;">Placed on: <span style="color: var(--text-main);">${dateStr}</span></div>
        <div style="margin-top: 6px; display: flex; gap: 6px; align-items: center;">
          <span class="order-channel-badge badge-${channel}">${escapeHtml(channelName)}</span>
          <span class="badge-fulfillment ${isDelivery ? 'badge-delivery' : 'badge-pickup'}">${isDelivery ? 'Delivery' : 'Pickup'}</span>
        </div>
      </div>
      <div>${statusBadgeHtml}</div>
    </div>

    ${(order.cancellationReason || order.refundReason) ? `
    <!-- Cancellation / Refund Reason Banner -->
    <div style="margin-bottom: 16px; background: rgba(239, 68, 68, 0.08); border: 1px solid rgba(239, 68, 68, 0.35); border-left: 4px solid #ef4444; border-radius: 4px; padding: 12px 14px;">
      <div style="font-size: 11px; font-weight: 700; color: #ef4444; text-transform: uppercase; margin-bottom: 4px; display: flex; align-items: center; gap: 6px;">
        <span><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="ui-icon ui-icon-no-margin"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></span>
        <span>${order.cancellationReason ? 'Cancellation Reason' : 'Refund Reason'}</span>
      </div>
      <div style="font-size: 14px; color: var(--text-main); font-weight: 500; line-height: 1.4;">
        "${escapeHtml(order.cancellationReason || order.refundReason)}"
      </div>
      ${order.cardBrand ? `
      <div style="font-size: 12px; color: var(--text-muted); margin-top: 6px; display: flex; align-items: center; gap: 6px;">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="ui-icon ui-icon-no-margin"><rect x="1" y="4" width="22" height="16" rx="2" ry="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg> Refunded to: ${escapeHtml(order.cardBrand)} ending in &bull;&bull;&bull;&bull; ${escapeHtml(order.cardLast4 || '')}
      </div>
      ` : ''}
    </div>
    ` : ''}

    <!-- Items List -->
    <div style="margin-bottom: 16px;">
      <div style="font-size: 12px; font-weight: 600; text-transform: uppercase; color: var(--text-muted); margin-bottom: 6px; letter-spacing: 0.5px;">Ordered Items</div>
      ${itemsHtml || '<div style="color: var(--text-muted); font-size: 14px;">No item details available.</div>'}
    </div>

    <!-- Returns if any -->
    ${returnsHtml}

    <!-- Financial Breakdown & Net Earnings -->
    <div style="border-top: 2px solid var(--border-admin); padding-top: 14px; margin-top: 16px; font-size: 14px;">
      <div style="display: flex; justify-content: space-between; margin-bottom: 6px; color: var(--text-muted);">
        <span>Food Subtotal:</span>
        <span>$${fin.subtotal.toFixed(2)}</span>
      </div>
      ${fin.tax > 0 ? `
      <div style="display: flex; justify-content: space-between; margin-bottom: 6px; color: var(--text-muted);">
        <span>Sales Tax (Owed to CA CDTFA):</span>
        <span>$${fin.tax.toFixed(2)}</span>
      </div>
      ` : ''}
      ${fin.discount > 0 ? `
      <div style="display: flex; justify-content: space-between; margin-bottom: 6px; color: #ef4444;">
        <span>Discounts / Promos:</span>
        <span>-$${fin.discount.toFixed(2)}</span>
      </div>
      ` : ''}
      ${refund > 0 ? `
      <div style="display: flex; justify-content: space-between; margin-bottom: 6px; color: #ef4444; font-weight: 600;">
        <span>Refunded:</span>
        <span>-$${refund.toFixed(2)}</span>
      </div>
      ` : ''}
      ${feeRowHtml}
      
      <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 8px; border-top: 1px dashed var(--border-admin); padding-top: 8px;">
        <span style="color: var(--text-muted); font-size: 13px;">Customer Charged:</span>
        <span style="color: var(--text-main); font-weight: 600;">$${net.toFixed(2)}</span>
      </div>

      <!-- Real Net Take-Home ("How much really I made") -->
      <div style="background: rgba(16, 185, 129, 0.08); border: 1px solid #10b981; border-radius: 4px; padding: 10px 14px; margin-top: 10px; display: flex; justify-content: space-between; align-items: center;">
        <div>
          <div style="font-size: 11px; text-transform: uppercase; font-weight: 700; color: #10b981; letter-spacing: 0.5px;">Real Net Payout</div>
          <div style="font-size: 11px; color: var(--text-muted);">After commissions, tax &amp; processing</div>
        </div>
        <div style="font-size: 22px; font-weight: 800; color: #10b981;">
          $${fin.realNetPayout.toFixed(2)}
        </div>
      </div>
    </div>

    ${net > 0 && order.status !== 'cancelled' ? `
    <!-- Refund & Order Actions -->
    <div style="margin-top: 20px; padding: 14px; background: rgba(239, 68, 68, 0.05); border: 1px solid rgba(239, 68, 68, 0.2); border-radius: 4px;">
      <div style="font-size: 11px; text-transform: uppercase; color: #ef4444; font-weight: 700; letter-spacing: 0.5px; margin-bottom: 8px;">Refund Actions</div>
      <div style="display: flex; gap: 8px; flex-wrap: wrap;">
        <button type="button" class="btn-outline btn-small" onclick="window.issueAdminRefund('${escapeHtml(order.id)}', true, ${net})" style="flex: 1; min-width: 140px; padding: 8px 12px; font-weight: 600; font-size: 13px; border-color: rgba(239, 68, 68, 0.5); color: #ef4444; display: inline-flex; align-items: center; justify-content: center; gap: 6px;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="ui-icon ui-icon-no-margin"><polyline points="9 14 4 9 9 4"></polyline><path d="M20 20v-7a4 4 0 0 0-4-4H4"></path></svg>
          Refund Full ($${net.toFixed(2)})
        </button>
        <button type="button" class="btn-outline btn-small" onclick="window.issueAdminRefund('${escapeHtml(order.id)}', false, ${net})" style="flex: 1; min-width: 140px; padding: 8px 12px; font-weight: 600; font-size: 13px; border-color: rgba(245, 158, 11, 0.5); color: #f59e0b; display: inline-flex; align-items: center; justify-content: center; gap: 6px;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="ui-icon ui-icon-no-margin"><polyline points="9 14 4 9 9 4"></polyline><path d="M20 20v-7a4 4 0 0 0-4-4H4"></path></svg>
          Partial Item Refund
        </button>
      </div>
    </div>
    ` : ''}

    <!-- Prominent Bottom Close Button for Mobile -->
    <button type="button" class="btn-outline modal-bottom-close-btn" onclick="closeOrderModal()" style="width: 100%; margin-top: 24px; padding: 12px; font-weight: 600; font-size: 15px; border-radius: 4px; display: flex; align-items: center; justify-content: center; gap: 8px; cursor: pointer;">
      Close
    </button>
  `;
  document.getElementById('order-modal').classList.add('open');
};

window.issueAdminRefund = async (orderId, isFull, availableAmount) => {
  let refundAmt = availableAmount;
  let reason = '';

  if (isFull) {
    const inputReason = prompt(`Are you sure you want to issue a full refund of $${availableAmount.toFixed(2)} and cancel this order?\n\nIf the order was charged via Square, this will automatically refund the customer's card and update revenue totals.\n\nEnter reason (visible to customer and synced to Square):`, 'Customer requested cancellation / Item unavailable');
    if (inputReason === null) return;
    reason = inputReason.trim() || 'Full refund requested via admin';
  } else {
    const input = prompt(`Enter dollar amount to refund (max $${availableAmount.toFixed(2)}):`, availableAmount.toFixed(2));
    if (!input) return;
    refundAmt = parseFloat(input);
    if (isNaN(refundAmt) || refundAmt <= 0 || refundAmt > availableAmount) {
      alert(`Please enter a valid amount between $0.01 and $${availableAmount.toFixed(2)}`);
      return;
    }
    const inputReason = prompt('Reason or items being refunded (visible to customer and synced to Square):', 'Item return / customer request');
    if (inputReason === null) return;
    reason = inputReason.trim() || 'Item refund';
  }

  showToast('Processing refund...');
  try {
    const refundCallable = httpsCallable(getFunctions(app), 'refundSquarePayment');
    const result = await refundCallable({
      orderId,
      amount: refundAmt,
      reason,
      cancelOrder: isFull
    });

    if (result && result.data && result.data.success) {
      showToast(`Refund of $${result.data.refundedAmount.toFixed(2)} completed!`);
      closeOrderModal();
    } else {
      showToast('Refund processed.');
      closeOrderModal();
    }
  } catch (err) {
    console.error('Refund failed:', err);
    alert('Refund failed: ' + (err.message || 'Unknown error'));
  }
};

window.closeOrderModal = () => {
  const modal = document.getElementById('order-modal');
  if (modal) modal.classList.remove('open');
};

window.openMockOrderDetailById = (orderId) => {
  if (!orderId) return;
  const order = (state.orders || []).find(o => o.id === orderId || o.orderId === orderId);
  if (order) {
    window.openMockOrderDetail(order);
  } else if (typeof window.showToast === 'function') {
    window.showToast('Order details not found in cache');
  }
};

// Universal Modal Dismissal: Backdrop Tap & Escape Key
export function initModalDismissHandlers() {
  document.addEventListener('click', (e) => {
    // Backdrop click on .crm-modal
    if (e.target && e.target.classList.contains('crm-modal')) {
      e.target.classList.remove('open');
      if (e.target.style.display === 'flex') {
        e.target.style.display = 'none';
      }
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || e.key === 'Esc') {
      document.querySelectorAll('.crm-modal.open').forEach(m => {
        m.classList.remove('open');
        if (m.style.display === 'flex') m.style.display = 'none';
      });
      const slideOver = document.getElementById('customer-slide-over');
      if (slideOver && slideOver.classList.contains('open')) {
        slideOver.classList.remove('open');
      }
    }
  });
}
initModalDismissHandlers();

export function renderReviews() {
  const container = document.getElementById('reviews-container');
  if(!container) return;

// Review stats
const avgRatingEl = document.getElementById('review-avg-rating');
if (avgRatingEl && state.reviews.length > 0) {
  const avgRating = state.reviews.reduce((sum, r) => sum + parseInt(r.stars), 0) / state.reviews.length;
  avgRatingEl.innerHTML = `${avgRating.toFixed(1)} ${iconStar(18, 'ui-icon ui-icon-no-margin', '#FFD700')}`;
  const rtcEl = document.getElementById('review-total-count'); if (rtcEl) rtcEl.textContent = state.reviews.length;
  const r5El = document.getElementById('review-5star-count'); if (r5El) r5El.textContent = state.reviews.filter(r => parseInt(r.stars) === 5).length;
  const ruEl = document.getElementById('review-unresponded-count'); if (ruEl) ruEl.textContent = state.reviews.filter(r => !r.responded).length;
} else if (avgRatingEl) {
  avgRatingEl.innerHTML = `0.0 ${iconStar(18, 'ui-icon ui-icon-no-margin', '#FFD700')}`;
  const rtcEl0 = document.getElementById('review-total-count'); if (rtcEl0) rtcEl0.textContent = '0';
  const r5El0 = document.getElementById('review-5star-count'); if (r5El0) r5El0.textContent = '0';
  const ruEl0 = document.getElementById('review-unresponded-count'); if (ruEl0) ruEl0.textContent = '0';
}

  const statusFilter = document.getElementById('review-status-filter').value;
  
  container.innerHTML = '';
  
  let sortedReviews = [...state.reviews];
  if(statusFilter === 'unresponded') {
    sortedReviews.sort((a,b) => (a.responded === b.responded ? 0 : a.responded ? 1 : -1));
  }
  
  if (sortedReviews.length === 0) {
    container.innerHTML = '<p style="color: var(--gray);">No reviews added yet.</p>';
    return;
  }
  
  sortedReviews.forEach(r => {
    const card = document.createElement('div');
    card.className = 'crm-panel';
    card.style.opacity = r.responded ? '0.6' : '1';
    
    const stars = Math.max(0, Math.min(5, parseInt(r.stars) || 5));
    const cleanId = escapeHtml(r.id || '');
    const starSvgs = Array.from({ length: 5 }, (_, i) => 
      iconStar(14, 'ui-icon ui-icon-no-margin', i < stars ? '#FFD700' : 'none')
    ).join(' ');
    card.innerHTML = `
      <div style="display: flex; justify-content: space-between; margin-bottom: 12px;">
        <div>
          <strong style="font-size: 16px;">${escapeHtml(r.customerName || 'Anonymous')}</strong>
          <span style="color: var(--gray); font-size: 12px; margin-left: 8px;">via ${escapeHtml(r.platform || 'Direct')}</span>
        </div>
        <div style="color: #FFD700; display: flex; align-items: center; gap: 2px;">${starSvgs}</div>
      </div>
      <p style="margin-bottom: 16px; font-style: italic;">"${escapeHtml(r.text || '')}"</p>
      <label style="display: flex; align-items: center; gap: 8px; font-size: 13px; cursor: pointer;">
        <input type="checkbox" ${r.responded ? 'checked' : ''} onchange="toggleReviewResponse('${cleanId}', this.checked)">
        Mark as Responded
      </label>
    `;
    container.appendChild(card);
  });
}

// Add Review Manual Submit
export const addReviewForm = document.getElementById('add-review-form');
if (addReviewForm) {
  addReviewForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const customerName = document.getElementById('review-customer').value;
    const stars = parseInt(document.getElementById('review-stars').value);
    const platform = document.getElementById('review-platform').value;
    const text = document.getElementById('review-text').value;

    try {
      await addDoc(collection(db, 'reviews'), {
        customerName,
        stars,
        platform,
        text,
        responded: false,
        date: serverTimestamp()
      });
      addReviewForm.reset();
      showToast('Review added successfully!');
    } catch (error) {
      console.error("Error adding review:", error);
      alert('Failed to add review');
    }
  });
}

window.toggleReviewResponse = async (id, isResponded) => {
  try {
    await updateDoc(doc(db, 'reviews', id), {
      responded: isResponded
    });
  } catch (error) {
    console.error("Error updating review:", error);
  }
};

export function renderLoyalty() {
  const grid = document.getElementById('loyalty-tiers-grid');
  if(!grid) return;
  let bronze = 0, silver = 0, gold = 0, totalPoints = 0;
  state.customers.forEach(c => {
    const tier = getTier(c.totalSpent);
    if(tier === 'Gold') gold++;
    else if(tier === 'Silver') silver++;
    else bronze++;
    totalPoints += (c.loyaltyPoints || 0);
  });

  // Top 10 loyal customers
  const top10 = [...state.customers]
    .sort((a,b) => (b.loyaltyPoints || 0) - (a.loyaltyPoints || 0))
    .slice(0, 10);

  grid.innerHTML = `
    <div class="crm-stat-card" style="border-top: 3px solid #CD7F32;">
      <div class="stat-title">Bronze Customers</div>
      <div class="stat-value">${bronze}</div>
    </div>
    <div class="crm-stat-card" style="border-top: 3px solid #C0C0C0;">
      <div class="stat-title">Silver Customers</div>
      <div class="stat-value">${silver}</div>
    </div>
    <div class="crm-stat-card" style="border-top: 3px solid #FFD700;">
      <div class="stat-title">Gold Customers</div>
      <div class="stat-value">${gold}</div>
    </div>
    <div class="crm-stat-card" style="border-top: 3px solid var(--accent);">
      <div class="stat-title">Total Points Earned</div>
      <div class="stat-value" style="color: var(--accent);">${totalPoints.toLocaleString()}</div>
    </div>
  `;

  // Leaderboard
  let leaderboardEl = document.getElementById('loyalty-leaderboard');
  if (!leaderboardEl) {
    leaderboardEl = document.createElement('div');
    leaderboardEl.id = 'loyalty-leaderboard';
    leaderboardEl.className = 'crm-panel mt-m';
    grid.insertAdjacentElement('afterend', leaderboardEl);
    // Insert before the Tier Settings panel
    const tierPanel = grid.nextElementSibling?.nextElementSibling;
    if (tierPanel) grid.parentElement.insertBefore(leaderboardEl, tierPanel);
  }

  leaderboardEl.innerHTML = `
    <h2 class="crm-panel-title" style="margin-bottom: 16px; display: flex; align-items: center; gap: 8px;"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="ui-icon ui-icon-no-margin" style="color: var(--accent);"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg> Top Loyal Customers</h2>
    <div class="crm-table-container"><table class="crm-table" style="width: 100%; border-collapse: collapse;">
      <thead>
        <tr style="border-bottom: 1px solid var(--border); color: var(--gray);">
          <th style="padding: 8px; text-align: left;">#</th>
          <th style="padding: 8px; text-align: left;">Customer</th>
          <th style="padding: 8px; text-align: center;">Orders</th>
          <th style="padding: 8px; text-align: right;">Points</th>
          <th style="padding: 8px; text-align: right;">Tier</th>
        </tr>
      </thead>
      <tbody>
        ${top10.length === 0 ? '<tr><td colspan="5" style="text-align:center; padding:16px; color:var(--gray);">No customers yet</td></tr>' :
          top10.map((c, i) => {
            const tier = getTier(c.totalSpent);
            const color = getTierColor(tier);
            return `<tr style="border-bottom: 1px solid var(--border);">
              <td style="padding: 10px 8px; font-weight: bold; color: ${i < 3 ? 'var(--accent)' : 'var(--gray)'};">${i + 1}</td>
              <td style="padding: 10px 8px;"><strong>${escapeHtml(c.name || 'Customer')}</strong><br><span style="font-size: 12px; color: var(--gray);">${escapeHtml(c.phone || '')}</span></td>
              <td style="padding: 10px 8px; text-align: center;">${c.totalOrders}</td>
              <td style="padding: 10px 8px; text-align: right; font-weight: bold; color: var(--accent);">${(c.loyaltyPoints || 0).toLocaleString()}</td>
              <td style="padding: 10px 8px; text-align: right;"><span class="crm-badge" style="background: transparent; color: var(--text-main); border: 1px solid var(--border-admin);"><span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${color};margin-right:5px;"></span>${tier}</span></td>
            </tr>`;
          }).join('')}
      </tbody>
    </table></div>
  `;
}

export const saveTiersBtn = document.getElementById('btn-save-tiers');
if (saveTiersBtn) {
  saveTiersBtn.addEventListener('click', async () => {
    const s = parseInt(document.getElementById('tier-silver').value) || 100;
    const g = parseInt(document.getElementById('tier-gold').value) || 300;
    
    try {
      await setDoc(doc(db, 'settings', 'loyalty'), {
        silver: s,
        gold: g
      });
      showToast('Loyalty thresholds updated!');
    } catch (error) {
      console.error("Error saving settings:", error);
      alert('Failed to save settings');
    }
  });
}

// Event Listeners for Filters

export const orderSearch = document.getElementById('order-search');
if (orderSearch) orderSearch.addEventListener('input', renderAllOrders);

export const orderStatusFilter = document.getElementById('order-status-filter');
if (orderStatusFilter) orderStatusFilter.addEventListener('change', renderAllOrders);

export const orderChannelFilter = document.getElementById('order-channel-filter');
if (orderChannelFilter) orderChannelFilter.addEventListener('change', renderAllOrders);

export const orderFulfillmentFilter = document.getElementById('order-fulfillment-filter');
if (orderFulfillmentFilter) orderFulfillmentFilter.addEventListener('change', renderAllOrders);

export const reviewStatusFilter = document.getElementById('review-status-filter');
if (reviewStatusFilter) reviewStatusFilter.addEventListener('change', renderReviews);

export const syncSquareBtn = document.getElementById('sync-square-btn');
if (syncSquareBtn) {
  syncSquareBtn.addEventListener('click', async () => {
    const origHtml = syncSquareBtn.innerHTML;
    syncSquareBtn.disabled = true;
    syncSquareBtn.innerHTML = 'Syncing...';
    try {
      const resp = await fetch('https://us-central1-bigi-awasaana-7b3ce.cloudfunctions.net/syncSquareOrders');
      const data = await resp.json();
      if (data && data.success) {
        showToast(`Synced ${data.synced || 0} order(s) from Square`);
      } else {
        showToast('Square sync completed');
      }
    } catch (err) {
      console.error('Square sync error:', err);
      showToast('Square sync failed: ' + (err.message || 'Network error'), true);
    } finally {
      syncSquareBtn.disabled = false;
      syncSquareBtn.innerHTML = origHtml;
    }
  });
}

// ─────────────────────────────────────────────────────────────────
// Today's Real Revenue Breakdown Modal
// ─────────────────────────────────────────────────────────────────
let currentRevenueModalTab = 'channel';
let currentRevenueViewMode = (typeof window !== 'undefined' && window.innerWidth <= 768) ? 'cards' : 'cards';
let currentRevenueModalFilter = 'all';
let currentRevenueSelectedDate = 'today'; // 'today' | 'yesterday' | 'YYYY-MM-DD'
let currentDailyRangeDays = 7;
let currentCdtfaOptions = {
  periodType: 'quarterly',
  year: 2026,
  quarter: 'Q4',
  month: 11,
  prepayments: 0
};
let lastGeneratedCdtfaReport = null;

// Timezone & Date Key Utilities (America/Los_Angeles)
export const toLaDateKey = (d) => {
  if (!d) return '';
  const dateObj = d instanceof Date ? d : new Date(d);
  if (isNaN(dateObj.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', { 
    timeZone: 'America/Los_Angeles', 
    year: 'numeric', 
    month: '2-digit', 
    day: '2-digit' 
  }).format(dateObj);
};

export const getLaTodayYmd = () => toLaDateKey(new Date());

export function initAllDefaultDateInputs() {
  const todayYmd = getLaTodayYmd();
  const dateInputIds = [
    'ds-date',
    'exp-input-date',
    'review-input-date',
    'add-inv-date',
    'inventory-date-filter',
    'quote-event-date',
    'qwm-date',
    'tc-edit-date',
    'pf-date'
  ];
  dateInputIds.forEach(id => {
    const el = document.getElementById(id);
    if (el && !el.value) {
      el.value = todayYmd;
    }
  });
}

const getYesterdayLaKey = () => {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return toLaDateKey(d);
};

const formatDisplayDateLa = (dateKey) => {
  if (!dateKey) return '';
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return dt.toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
};

export function switchRevenueModalTab(tab) {
  currentRevenueModalTab = tab;

  // 1. Update sub-nav button active classes
  const btnChannel = document.getElementById('rev-tab-btn-channel');
  const btnDaily = document.getElementById('rev-tab-btn-daily');
  const btnCdtfa = document.getElementById('rev-tab-btn-cdtfa');

  if (btnChannel) btnChannel.classList.toggle('active', tab === 'channel');
  if (btnDaily) btnDaily.classList.toggle('active', tab === 'daily');
  if (btnCdtfa) btnCdtfa.classList.toggle('active', tab === 'cdtfa');

  // 2. Toggle Tab Views
  const viewChannel = document.getElementById('rev-tab-view-channel');
  const viewDaily = document.getElementById('rev-tab-view-daily');
  const viewCdtfa = document.getElementById('rev-tab-view-cdtfa');

  if (viewChannel) viewChannel.style.display = tab === 'channel' ? 'block' : 'none';
  if (viewDaily) viewDaily.style.display = tab === 'daily' ? 'block' : 'none';
  if (viewCdtfa) viewCdtfa.style.display = tab === 'cdtfa' ? 'block' : 'none';

  // 3. Header Action buttons toggle
  const viewSwitcher = document.getElementById('rev-view-switcher');
  const btnPrintHeader = document.getElementById('btn-print-cdtfa-header');
  const btnPrintFooter = document.getElementById('btn-cdtfa-print-action');

  if (viewSwitcher) {
    const isChannel = tab === 'channel';
    viewSwitcher.classList.toggle('rev-visible', isChannel);
    viewSwitcher.classList.toggle('rev-hidden', !isChannel);
    viewSwitcher.style.setProperty('display', isChannel ? 'flex' : 'none', 'important');
  }

  if (btnPrintHeader) {
    const isCdtfa = tab === 'cdtfa';
    btnPrintHeader.classList.toggle('rev-visible', isCdtfa);
    btnPrintHeader.classList.toggle('rev-hidden', !isCdtfa);
    btnPrintHeader.style.setProperty('display', isCdtfa ? 'inline-flex' : 'none', 'important');
  }

  if (btnPrintFooter) {
    const isCdtfa = tab === 'cdtfa';
    btnPrintFooter.classList.toggle('rev-visible', isCdtfa);
    btnPrintFooter.classList.toggle('rev-hidden', !isCdtfa);
    btnPrintFooter.style.setProperty('display', isCdtfa ? 'inline-flex' : 'none', 'important');
  }

  // 4. Trigger target tab render
  if (tab === 'channel') {
    renderRevenueBreakdownModal(currentRevenueModalFilter);
  } else if (tab === 'daily') {
    renderDailySalesTab();
  } else if (tab === 'cdtfa') {
    renderCdtfaTaxTab();
  }
}

export function switchRevenueViewMode(mode) {
  currentRevenueViewMode = mode;
  const switcher = document.getElementById('rev-view-switcher');
  if (switcher) {
    const btnCards = document.getElementById('rev-view-btn-cards');
    const btnTable = document.getElementById('rev-view-btn-table');
    if (btnCards) btnCards.classList.toggle('active', mode === 'cards');
    if (btnTable) btnTable.classList.toggle('active', mode === 'table');
  }

  const chCards = document.getElementById('modal-rev-channel-cards');
  const chTableWrap = document.getElementById('modal-rev-channel-table-wrap');
  const itmCards = document.getElementById('modal-rev-itemized-cards');
  const itmTableWrap = document.getElementById('modal-rev-itemized-table-wrap');
  const swipeHints = document.querySelectorAll('.rev-swipe-hint');

  const showCards = mode === 'cards';

  if (chCards) chCards.classList.toggle('is-hidden', !showCards);
  if (chTableWrap) chTableWrap.classList.toggle('is-hidden', showCards);
  if (itmCards) itmCards.classList.toggle('is-hidden', !showCards);
  if (itmTableWrap) itmTableWrap.classList.toggle('is-hidden', showCards);

  swipeHints.forEach(h => {
    h.classList.toggle('is-hidden', showCards);
    h.style.display = showCards ? 'none' : '';
  });
}

export function setRevenueSelectedDate(dateVal) {
  currentRevenueSelectedDate = dateVal;

  const btnToday = document.getElementById('btn-date-today');
  const btnYesterday = document.getElementById('btn-date-yesterday');
  const customPicker = document.getElementById('rev-custom-date-picker');
  const displayLabel = document.getElementById('rev-active-date-display');

  if (btnToday) btnToday.classList.toggle('active', dateVal === 'today');
  if (btnYesterday) btnYesterday.classList.toggle('active', dateVal === 'yesterday');

  if (dateVal === 'today') {
    if (displayLabel) displayLabel.textContent = 'Viewing: Today';
    if (customPicker) customPicker.value = '';
  } else if (dateVal === 'yesterday') {
    if (displayLabel) displayLabel.textContent = 'Viewing: Yesterday';
    if (customPicker) customPicker.value = '';
  } else {
    if (displayLabel) displayLabel.textContent = 'Viewing: ' + formatDisplayDateLa(dateVal);
    if (customPicker) customPicker.value = dateVal;
  }

  renderRevenueBreakdownModal(currentRevenueModalFilter);
}

export function inspectDayFromHistory(dateKey) {
  setRevenueSelectedDate(dateKey);
  switchRevenueModalTab('channel');
}

export function setDailySalesRange(rangeVal) {
  currentDailyRangeDays = rangeVal;

  const btn7 = document.getElementById('btn-daily-7d');
  const btn30 = document.getElementById('btn-daily-30d');
  const btnMonth = document.getElementById('btn-daily-month');
  const btnAll = document.getElementById('btn-daily-all');

  if (btn7) btn7.classList.toggle('active', rangeVal === 7);
  if (btn30) btn30.classList.toggle('active', rangeVal === 30);
  if (btnMonth) btnMonth.classList.toggle('active', rangeVal === 'month');
  if (btnAll) btnAll.classList.toggle('active', rangeVal === 'all');

  renderDailySalesTab();
}

export function renderDailySalesTab() {
  const tbody = document.getElementById('rev-daily-sales-tbody');
  if (!tbody) return;

  let startDateKey = null;
  const todayKey = toLaDateKey(new Date());

  if (typeof currentDailyRangeDays === 'number') {
    const d = new Date();
    d.setDate(d.getDate() - currentDailyRangeDays);
    startDateKey = toLaDateKey(d);
  } else if (currentDailyRangeDays === 'month') {
    const [y, m] = todayKey.split('-').map(Number);
    startDateKey = `${y}-${String(m).padStart(2, '0')}-01`;
  }

  const dailyReport = aggregateDailySales(state.orders || [], {
    startDate: startDateKey,
    endDate: null,
    channelFilter: 'all'
  });

  // Update Executive Daily Stats
  const statDays = document.getElementById('daily-stat-days');
  const statOrders = document.getElementById('daily-stat-orders');
  const statGross = document.getElementById('daily-stat-gross');
  const statCuts = document.getElementById('daily-stat-cuts');
  const statNet = document.getElementById('daily-stat-net');
  const statAvg = document.getElementById('daily-stat-avg');

  if (statDays) statDays.textContent = String(dailyReport.activeDayCount);
  if (statOrders) statOrders.textContent = `${dailyReport.totalOrders} total orders`;
  if (statGross) statGross.textContent = '$' + dailyReport.totalGross.toFixed(2);
  if (statCuts) statCuts.textContent = '-$' + (dailyReport.totalAppCommissions + dailyReport.totalProcessingFees).toFixed(2);
  if (statNet) statNet.textContent = '$' + dailyReport.totalRealNetPayout.toFixed(2);
  if (statAvg) statAvg.textContent = `Avg $${dailyReport.averageDailyNet.toFixed(2)} / day`;

  if (dailyReport.days.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="padding: 24px; text-align: center; color: var(--text-muted); font-size: 13px;">
          No completed sales records found in this date range.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = dailyReport.days.map(d => {
    const isToday = d.dateKey === todayKey;
    const isBest = dailyReport.bestDay && d.dateKey === dailyReport.bestDay.dateKey;
    const badge = isToday 
      ? `<span style="font-size: 10px; padding: 2px 5px; border-radius: 2px; background: rgba(59,130,246,0.15); color: #3b82f6; font-weight: 700; margin-left: 6px;">TODAY</span>`
      : (isBest ? `<span style="font-size: 10px; padding: 2px 5px; border-radius: 2px; background: rgba(16,185,129,0.15); color: #10b981; font-weight: 700; margin-left: 6px;">PEAK</span>` : '');

    const cutsAmt = d.appCommissions + d.processingFees;

    return `
      <tr style="border-bottom: 1px solid var(--border-admin); transition: background 0.15s ease;">
        <td style="padding: 10px 12px; font-weight: 700; color: var(--text-main);">
          ${d.displayDate} ${badge}
        </td>
        <td style="padding: 10px 12px; text-align: center; font-weight: 600; color: var(--text-main);">
          ${d.orderCount}
        </td>
        <td style="padding: 10px 12px; text-align: right; font-weight: 600; color: var(--text-main);">
          $${d.gross.toFixed(2)}
        </td>
        <td style="padding: 10px 12px; text-align: right; color: #ef4444; font-weight: 600;">
          -$${d.tax.toFixed(2)}
        </td>
        <td style="padding: 10px 12px; text-align: right; color: #f97316; font-weight: 600;">
          -$${cutsAmt.toFixed(2)}
        </td>
        <td style="padding: 10px 12px; text-align: right; font-weight: 800; color: #10b981; font-family: 'Plus Jakarta Sans', sans-serif;">
          $${d.realNetPayout.toFixed(2)}
        </td>
        <td style="padding: 10px 12px; text-align: center;">
          <button type="button" class="btn-outline" style="padding: 4px 10px; font-size: 11.5px; font-weight: 700;" onclick="window.inspectDayFromHistory('${d.dateKey}')">
            Inspect Day
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

export function setCdtfaPeriodType(type) {
  currentCdtfaOptions.periodType = type;

  const btnQ = document.getElementById('btn-cdtfa-quarterly');
  const btnM = document.getElementById('btn-cdtfa-monthly');
  const btnY = document.getElementById('btn-cdtfa-yearly');

  if (btnQ) btnQ.classList.toggle('active', type === 'quarterly');
  if (btnM) btnM.classList.toggle('active', type === 'monthly');
  if (btnY) btnY.classList.toggle('active', type === 'yearly');

  const qWrap = document.getElementById('cdtfa-quarter-wrap');
  const mWrap = document.getElementById('cdtfa-month-wrap');

  if (qWrap) qWrap.style.display = type === 'quarterly' ? 'flex' : 'none';
  if (mWrap) mWrap.style.display = type === 'monthly' ? 'flex' : 'none';

  renderCdtfaTaxTab();
}

export function setCdtfaQuarter(q) {
  currentCdtfaOptions.quarter = q;
  renderCdtfaTaxTab();
}

export function setCdtfaMonth(m) {
  currentCdtfaOptions.month = Number(m);
  renderCdtfaTaxTab();
}

export function setCdtfaYear(y) {
  currentCdtfaOptions.year = Number(y);
  renderCdtfaTaxTab();
}

export function updateCdtfaPrepayments(val) {
  currentCdtfaOptions.prepayments = Math.max(0, parseFloat(val) || 0);
  renderCdtfaTaxTab();
}

export function renderCdtfaTaxTab() {
  const report = calculateCdtfaTaxReport(state.orders || [], currentCdtfaOptions);
  lastGeneratedCdtfaReport = report;

  // Format Helper
  const fmt = (n) => '$' + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  // Update Top 4 KPI Cards
  const cGross = document.getElementById('cdtfa-card-gross');
  const cOrders = document.getElementById('cdtfa-card-orders');
  const cDeduct = document.getElementById('cdtfa-card-deduct');
  const cTaxable = document.getElementById('cdtfa-card-taxable');
  const cDue = document.getElementById('cdtfa-card-due');
  const cDueDate = document.getElementById('cdtfa-card-due-date');

  if (cGross) cGross.textContent = fmt(report.line1_grossSales);
  if (cOrders) cOrders.textContent = `${report.totalOrders} orders (${report.directOrderCount} direct, ${report.marketplaceOrderCount} apps)`;
  if (cDeduct) cDeduct.textContent = '-' + fmt(report.line2_marketplaceDeductions);
  if (cTaxable) cTaxable.textContent = fmt(report.line4_taxableSales);
  if (cDue) cDue.textContent = fmt(report.line9_remainingTaxDue);
  if (cDueDate) cDueDate.textContent = 'Due: ' + report.dueDateLabel;

  // Populate Line-by-Line CDTFA-401-A Worksheet Table
  const worksheetTbody = document.getElementById('cdtfa-worksheet-tbody');
  if (worksheetTbody) {
    worksheetTbody.innerHTML = `
      <tr style="border-bottom: 1px solid var(--border-admin);">
        <td style="padding: 10px 12px; font-weight: 800; color: var(--text-muted);">Line 1</td>
        <td style="padding: 10px 12px; font-weight: 700; color: var(--text-main);">
          Total Gross Sales &amp; Receipts
          <span style="display: block; font-size: 11px; font-weight: 400; color: var(--text-muted);">All channels combined: trailer POS cards, cash, website, DoorDash, Grubhub &amp; Uber Eats.</span>
        </td>
        <td style="padding: 10px 12px; text-align: right; font-weight: 800; font-family: monospace; font-size: 13.5px; color: var(--text-main);">
          ${fmt(report.line1_grossSales)}
        </td>
      </tr>
      <tr style="border-bottom: 1px solid var(--border-admin);">
        <td style="padding: 10px 12px; font-weight: 800; color: #3b82f6;">Line 2</td>
        <td style="padding: 10px 12px; font-weight: 700; color: var(--text-main);">
          Nontaxable Marketplace Facilitator Sales (AB 147)
          <span style="display: block; font-size: 11px; font-weight: 400; color: var(--text-muted);">Delivery app sales where DoorDash, Grubhub, or Uber Eats collected and remitted tax directly to CDTFA.</span>
        </td>
        <td style="padding: 10px 12px; text-align: right; font-weight: 800; font-family: monospace; font-size: 13.5px; color: #3b82f6;">
          -${fmt(report.line2_marketplaceDeductions)}
        </td>
      </tr>
      <tr style="border-bottom: 1px solid var(--border-admin);">
        <td style="padding: 10px 12px; font-weight: 800; color: var(--text-muted);">Line 3</td>
        <td style="padding: 10px 12px; font-weight: 600; color: var(--text-main);">
          Other Nontaxable Deductions (Resale &amp; Customer Refunds)
        </td>
        <td style="padding: 10px 12px; text-align: right; font-weight: 700; font-family: monospace; font-size: 13px; color: var(--text-muted);">
          -${fmt(report.line3_otherDeductions)}
        </td>
      </tr>
      <tr style="border-bottom: 1px solid var(--border-admin); background: var(--hover-bg);">
        <td style="padding: 10px 12px; font-weight: 800; color: #10b981;">Line 4</td>
        <td style="padding: 10px 12px; font-weight: 800; color: var(--text-main);">
          Taxable Transactions (Line 1 minus Line 2 minus Line 3)
          <span style="display: block; font-size: 11px; font-weight: 400; color: var(--text-muted);">Net direct food sales subject to California sales tax.</span>
        </td>
        <td style="padding: 10px 12px; text-align: right; font-weight: 800; font-family: monospace; font-size: 14px; color: #10b981;">
          ${fmt(report.line4_taxableSales)}
        </td>
      </tr>
      <tr style="border-bottom: 1px solid var(--border-admin);">
        <td style="padding: 10px 12px; font-weight: 800; color: var(--text-muted);">Line 5</td>
        <td style="padding: 10px 12px; color: var(--text-main);">
          State, Local and County Base Tax @ <strong>7.25%</strong>
        </td>
        <td style="padding: 10px 12px; text-align: right; font-weight: 700; font-family: monospace; font-size: 13px; color: var(--text-main);">
          ${fmt(report.line5_stateLocalTax)}
        </td>
      </tr>
      <tr style="border-bottom: 1px solid var(--border-admin);">
        <td style="padding: 10px 12px; font-weight: 800; color: var(--text-muted);">Line 6</td>
        <td style="padding: 10px 12px; color: var(--text-main);">
          Los Angeles County District Taxes @ <strong>2.25%</strong> (Schedule A1-19: Measure H, M, R, Prop A/C)
        </td>
        <td style="padding: 10px 12px; text-align: right; font-weight: 700; font-family: monospace; font-size: 13px; color: var(--text-main);">
          ${fmt(report.line6_districtTax)}
        </td>
      </tr>
      <tr style="border-bottom: 1px solid var(--border-admin); background: var(--hover-bg);">
        <td style="padding: 10px 12px; font-weight: 800; color: var(--text-main);">Line 7</td>
        <td style="padding: 10px 12px; font-weight: 700; color: var(--text-main);">
          Total Combined Sales Tax Liability @ ${report.combinedRatePercent}
        </td>
        <td style="padding: 10px 12px; text-align: right; font-weight: 800; font-family: monospace; font-size: 13.5px; color: var(--text-main);">
          ${fmt(report.line7_totalTaxLiability)}
        </td>
      </tr>
      <tr style="border-bottom: 1px solid var(--border-admin);">
        <td style="padding: 10px 12px; font-weight: 800; color: var(--text-muted);">Line 8</td>
        <td style="padding: 10px 12px; color: var(--text-main);">
          Advance Prepayments / Quarterly Prepayments Already Made to CDTFA
        </td>
        <td style="padding: 10px 12px; text-align: right; font-weight: 700; font-family: monospace; font-size: 13px; color: var(--text-muted);">
          -${fmt(report.line8_prepayments)}
        </td>
      </tr>
      <tr style="background: rgba(239,68,68,0.08); border-top: 2px solid #ef4444; border-bottom: 2px solid #ef4444;">
        <td style="padding: 12px; font-weight: 900; color: #ef4444;">Line 9</td>
        <td style="padding: 12px; font-weight: 800; color: #ef4444; font-size: 13.5px;">
          NET SALES &amp; USE TAX DUE TO STATE OF CALIFORNIA (CDTFA)
        </td>
        <td style="padding: 12px; text-align: right; font-weight: 900; font-family: monospace; font-size: 15px; color: #ef4444;">
          ${fmt(report.line9_remainingTaxDue)}
        </td>
      </tr>
    `;
  }

  // Populate Marketplace Facilitator Audit Table
  const marketTbody = document.getElementById('cdtfa-marketplace-tbody');
  if (marketTbody) {
    const mb = report.marketplaceBreakdown;
    marketTbody.innerHTML = `
      <tr style="border-bottom: 1px solid var(--border-admin);">
        <td style="padding: 8px 12px; font-weight: 700; color: var(--text-main);">DoorDash</td>
        <td style="padding: 8px 12px; text-align: center; color: var(--text-main);">${mb.doordash.orders}</td>
        <td style="padding: 8px 12px; text-align: right; color: var(--text-main);">${fmt(mb.doordash.gross)}</td>
        <td style="padding: 8px 12px; text-align: right; color: #3b82f6; font-weight: 700;">${fmt(mb.doordash.taxRemittedByApp)}</td>
        <td style="padding: 8px 12px; text-align: center; color: #10b981; font-weight: 700;">$0.00 (Exempt under AB 147)</td>
      </tr>
      <tr style="border-bottom: 1px solid var(--border-admin);">
        <td style="padding: 8px 12px; font-weight: 700; color: var(--text-main);">Grubhub</td>
        <td style="padding: 8px 12px; text-align: center; color: var(--text-main);">${mb.grubhub.orders}</td>
        <td style="padding: 8px 12px; text-align: right; color: var(--text-main);">${fmt(mb.grubhub.gross)}</td>
        <td style="padding: 8px 12px; text-align: right; color: #3b82f6; font-weight: 700;">${fmt(mb.grubhub.taxRemittedByApp)}</td>
        <td style="padding: 8px 12px; text-align: center; color: #10b981; font-weight: 700;">$0.00 (Exempt under AB 147)</td>
      </tr>
      <tr style="border-bottom: 1px solid var(--border-admin);">
        <td style="padding: 8px 12px; font-weight: 700; color: var(--text-main);">Uber Eats</td>
        <td style="padding: 8px 12px; text-align: center; color: var(--text-main);">${mb.ubereats.orders}</td>
        <td style="padding: 8px 12px; text-align: right; color: var(--text-main);">${fmt(mb.ubereats.gross)}</td>
        <td style="padding: 8px 12px; text-align: right; color: #3b82f6; font-weight: 700;">${fmt(mb.ubereats.taxRemittedByApp)}</td>
        <td style="padding: 8px 12px; text-align: center; color: #10b981; font-weight: 700;">$0.00 (Exempt under AB 147)</td>
      </tr>
    `;
  }
}

export function printCdtfaVoucher() {
  if (!lastGeneratedCdtfaReport) {
    lastGeneratedCdtfaReport = calculateCdtfaTaxReport(state.orders || [], currentCdtfaOptions);
  }
  const html = generateCdtfaPrintableVoucher(lastGeneratedCdtfaReport);
  const printWindow = window.open('', '_blank', 'width=900,height=750');
  if (printWindow) {
    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
    }, 350);
  }
}

export function openTodayRevenueBreakdown(initialChannel = 'all') {
  currentRevenueModalFilter = initialChannel;
  currentRevenueSelectedDate = 'today';
  const modal = document.getElementById('today-revenue-breakdown-modal');
  if (!modal) return;
  modal.style.removeProperty('display');
  modal.classList.add('open');
  modal.style.display = 'flex';

  // Default to Channel Payout Ledger tab
  switchRevenueModalTab('channel');

  const defaultMode = (typeof window !== 'undefined' && window.innerWidth <= 768) ? 'cards' : 'cards';
  switchRevenueViewMode(defaultMode);

  renderRevenueBreakdownModal(currentRevenueModalFilter);
}

export function closeTodayRevenueBreakdown() {
  const modal = document.getElementById('today-revenue-breakdown-modal');
  if (!modal) return;
  modal.classList.remove('open');
  modal.style.setProperty('display', 'none', 'important');
}

export function filterRevenueModalOrders(channel) {
  currentRevenueModalFilter = channel;
  renderRevenueBreakdownModal(currentRevenueModalFilter);
}

function renderChannelCardsHtml(report, fmtDeduction, currentFilter) {
  const ch = report.channels;
  const totalCuts = (report.appCommissions || 0) + (report.processingFees || 0);

  const channelsData = [
    {
      id: 'cards',
      name: 'Direct Cards (Trailer / Web)',
      rateBadge: '2.6% + 10¢ FEE',
      badgeClass: 'badge-blue',
      orders: ch.cards.orderCount,
      subDetail: `${ch.cards.orderCount} pickup`,
      gross: ch.cards.gross,
      tax: ch.cards.tax,
      discount: ch.cards.discount,
      cutFee: ch.cards.fees,
      cutLabel: 'Card Processing',
      realNet: ch.cards.realNet
    },
    {
      id: 'doordash',
      name: 'DoorDash',
      rateBadge: '30% DEL / 6% PICK',
      badgeClass: 'badge-orange',
      orders: ch.doordash.orderCount,
      subDetail: `${ch.doordash.deliveryOrders} del ($${ch.doordash.deliveryCommission.toFixed(2)} @ 30%) &middot; ${ch.doordash.pickupOrders} pick ($${ch.doordash.pickupCommission.toFixed(2)} @ 6%)`,
      gross: ch.doordash.gross,
      tax: ch.doordash.tax,
      discount: ch.doordash.discount,
      cutFee: ch.doordash.commission,
      cutLabel: 'App Commission',
      realNet: ch.doordash.realNet
    },
    {
      id: 'grubhub',
      name: 'Grubhub',
      rateBadge: '30% DEL / 6% PICK',
      badgeClass: 'badge-orange',
      orders: ch.grubhub.orderCount,
      subDetail: `${ch.grubhub.deliveryOrders} del ($${ch.grubhub.deliveryCommission.toFixed(2)} @ 30%) &middot; ${ch.grubhub.pickupOrders} pick ($${ch.grubhub.pickupCommission.toFixed(2)} @ 6%)`,
      gross: ch.grubhub.gross,
      tax: ch.grubhub.tax,
      discount: ch.grubhub.discount,
      cutFee: ch.grubhub.commission,
      cutLabel: 'App Commission',
      realNet: ch.grubhub.realNet
    },
    {
      id: 'ubereats',
      name: 'Uber Eats',
      rateBadge: '30% DEL / 6% PICK',
      badgeClass: 'badge-teal',
      orders: ch.ubereats.orderCount,
      subDetail: `${ch.ubereats.deliveryOrders} del ($${ch.ubereats.deliveryCommission.toFixed(2)} @ 30%) &middot; ${ch.ubereats.pickupOrders} pick ($${ch.ubereats.pickupCommission.toFixed(2)} @ 6%)`,
      gross: ch.ubereats.gross,
      tax: ch.ubereats.tax,
      discount: ch.ubereats.discount,
      cutFee: ch.ubereats.commission,
      cutLabel: 'App Commission',
      realNet: ch.ubereats.realNet
    }
  ];

  if (ch.cash && ch.cash.orderCount > 0) {
    channelsData.push({
      id: 'cash',
      name: 'Direct Cash (Trailer)',
      rateBadge: '0% FEE',
      badgeClass: 'badge-emerald',
      orders: ch.cash.orderCount,
      subDetail: `${ch.cash.orderCount} pickup`,
      gross: ch.cash.gross,
      tax: ch.cash.tax,
      discount: ch.cash.discount,
      cutFee: 0,
      cutLabel: 'Fee',
      realNet: ch.cash.realNet
    });
  }

  let html = channelsData.map(c => `
    <div class="rev-channel-card" data-channel="${c.id}">
      <div class="rev-card-top">
        <div class="rev-card-title-group">
          <span class="rev-channel-name">${c.name}</span>
          <span class="rev-rate-badge ${c.badgeClass}">${c.rateBadge}</span>
        </div>
        <div class="rev-card-net-block">
          <span class="rev-net-amount">$${c.realNet.toFixed(2)}</span>
          <span class="rev-net-label">Real Net Take-Home</span>
        </div>
      </div>
      <div class="rev-card-meta-line">
        <span>${c.orders} Orders &middot; ${c.subDetail}</span>
      </div>
      <div class="rev-card-metrics-grid">
        <div class="rev-card-metric">
          <span class="rev-submetric-label">Gross Sales</span>
          <span class="rev-submetric-val">$${c.gross.toFixed(2)}</span>
        </div>
        <div class="rev-card-metric">
          <span class="rev-submetric-label">Sales Tax</span>
          <span class="rev-submetric-val text-red">${fmtDeduction(c.tax)}</span>
        </div>
        <div class="rev-card-metric">
          <span class="rev-submetric-label">${c.cutLabel}</span>
          <span class="rev-submetric-val text-amber">${fmtDeduction(c.cutFee)}</span>
        </div>
        <div class="rev-card-metric">
          <span class="rev-submetric-label">Coupons</span>
          <span class="rev-submetric-val text-amber">${fmtDeduction(c.discount)}</span>
        </div>
      </div>
    </div>
  `).join('');

  // Grand Total Card
  html += `
    <div class="rev-channel-card rev-channel-card-total">
      <div class="rev-card-top">
        <div class="rev-card-title-group">
          <span class="rev-channel-name" style="font-size: 15px; font-weight: 800;">Grand Total Payout</span>
          <span class="rev-rate-badge badge-emerald">Consolidated</span>
        </div>
        <div class="rev-card-net-block">
          <span class="rev-net-amount" style="color: #10b981; font-size: 20px;">$${report.realNetTakeHome.toFixed(2)}</span>
          <span class="rev-net-label" style="color: #10b981; font-weight: 700;">Money In Bank</span>
        </div>
      </div>
      <div class="rev-card-meta-line">
        <span>${report.totalOrders} Orders Processed</span>
      </div>
      <div class="rev-card-metrics-grid">
        <div class="rev-card-metric">
          <span class="rev-submetric-label">Consolidated Gross</span>
          <span class="rev-submetric-val">$${report.effectiveGross.toFixed(2)}</span>
        </div>
        <div class="rev-card-metric">
          <span class="rev-submetric-label">CDTFA Sales Tax</span>
          <span class="rev-submetric-val text-red">${fmtDeduction(report.salesTax)}</span>
        </div>
        <div class="rev-card-metric">
          <span class="rev-submetric-label">Total App Cuts &amp; Fees</span>
          <span class="rev-submetric-val text-amber">${fmtDeduction(totalCuts)}</span>
        </div>
        <div class="rev-card-metric">
          <span class="rev-submetric-label">Coupons / Promos</span>
          <span class="rev-submetric-val text-amber">${fmtDeduction(report.couponsDiscounts)}</span>
        </div>
      </div>
    </div>
  `;

  return html;
}

function renderItemizedCardsHtml(orders, fmtDeduction) {
  if (!orders || orders.length === 0) {
    return `
      <div class="rev-empty-state" style="padding: 32px 16px; text-align: center; color: var(--text-dim); background: var(--surface-admin); border: 1px solid var(--border-admin); border-radius: 2px;">
        <p style="margin: 0; font-size: 13px;">No completed orders for this date in this filter.</p>
      </div>
    `;
  }

  return orders.map(o => {
    const timeStr = o.date ? new Date(o.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '--:--';
    const isDelivery = o.fulfillmentType === 'delivery';
    const isApp = o.isDeliveryApp;
    const isRefunded = o.status === 'refunded';
    const hasRefund = (o.refundedAmount || 0) > 0 || isRefunded || o.status === 'partially_refunded';
    const orderIdRaw = String(o.orderId || o.id || '');
    const orderIdShort = orderIdRaw.length > 6 ? orderIdRaw.slice(-6) : (orderIdRaw || 'N/A');
    const netPayout = typeof o.realNetPayout === 'number' ? o.realNetPayout : (parseFloat(o.realNetPayout) || 0);
    const grossAmt = typeof o.effectiveGross === 'number' ? o.effectiveGross : (parseFloat(o.effectiveGross) || (typeof o.grossTotal === 'number' ? o.grossTotal : 0) || 0);

    let fBadge = '';
    if (isApp) {
      fBadge = isDelivery
        ? `<span class="rev-rate-badge badge-red">30% Del</span>`
        : `<span class="rev-rate-badge badge-emerald">6% Pick</span>`;
    } else {
      fBadge = `<span class="rev-rate-badge badge-blue">Pickup</span>`;
    }

    let refundBadge = '';
    if (isRefunded) {
      refundBadge = `<span class="rev-item-refund-tag">REFUNDED FULL</span>`;
    } else if (hasRefund) {
      refundBadge = `<span class="rev-item-refund-tag" style="color: #f59e0b; border-color: rgba(245,158,11,0.4); background: rgba(245,158,11,0.1);">PARTIAL REFUND (-$${(o.refundedAmount || 0).toFixed(2)})</span>`;
    }

    const cutAmt = isApp ? (o.commission || 0) : (o.processingFee || 0);

    const itemsListHtml = (o.items && o.items.length > 0) ? (o.items || []).map(i => {
      const qty = i.quantity || i.qty || 1;
      const price = parseFloat(i.price) || 0;
      const isItemRefunded = isRefunded || i.refunded || i.isRefunded || i.status === 'refunded' ||
        (o.returns && o.returns.some(r => (r.returnLineItems || []).some(rli => rli.name === i.name)));
      return `
        <div class="rev-order-item-row" style="${isItemRefunded ? 'color: #ef4444;' : ''}">
          <span class="rev-item-name-col" style="${isItemRefunded ? 'text-decoration: line-through;' : ''}">
            <strong style="color: ${isItemRefunded ? '#ef4444' : 'var(--text-main)'};">${qty}x</strong> ${escapeHtml(i.name || 'Custom Item')}
            ${isItemRefunded ? `<span class="rev-item-refund-tag">Refunded</span>` : ''}
          </span>
          <span class="rev-item-price-col ${isItemRefunded ? 'text-red' : ''}">
            ${isItemRefunded ? `-$${(price * qty).toFixed(2)}` : `$${(price * qty).toFixed(2)}`}
          </span>
        </div>
      `;
    }).join('') : '<div style="color: var(--text-dim); font-size: 11px;">Standard ticket items</div>';

    const refundReasonHtml = o.refundReason ? `
      <div class="rev-order-refund-reason">
        <strong>Refund Reason:</strong> ${escapeHtml(o.refundReason)}
      </div>
    ` : '';

    return `
      <div class="rev-order-item-card" onclick="window.openMockOrderDetailById('${escapeHtml(orderIdRaw)}')" style="cursor: pointer;" title="Click to view complete order audit trail &amp; refund actions">
        <div class="rev-order-item-top">
          <div class="rev-order-badges">
            <span class="rev-order-time">${timeStr}</span>
            <span class="rev-order-channel channel-${(o.channel || 'cards').toLowerCase()}">${(o.channel || 'CARDS').toUpperCase()}</span>
            ${fBadge}
            ${refundBadge}
          </div>
          <div class="rev-order-net-box">
            <span class="rev-net-small-label">Real Net</span>
            <span class="rev-order-net ${isRefunded ? 'text-dim' : ''}">$${netPayout.toFixed(2)}</span>
          </div>
        </div>

        <div class="rev-order-customer">
          <span class="rev-order-cust-name">${escapeHtml(o.customerName || 'Guest')}</span>
          <span class="rev-order-id-badge">#${escapeHtml(orderIdShort)}</span>
        </div>

        <div class="rev-order-items-list">
          ${itemsListHtml}
        </div>

        ${refundReasonHtml}

        <div class="rev-order-deductions">
          <div class="rev-fin-chip">
            <span class="rev-fin-k">Gross:</span>
            <span class="rev-fin-v">$${grossAmt.toFixed(2)}</span>
          </div>
          ${(o.refundedAmount || 0) > 0 ? `
          <div class="rev-fin-chip text-red">
            <span class="rev-fin-k">Refund:</span>
            <span class="rev-fin-v">-$${o.refundedAmount.toFixed(2)}</span>
          </div>` : ''}
          <div class="rev-fin-chip">
            <span class="rev-fin-k">Tax:</span>
            <span class="rev-fin-v">${fmtDeduction(o.tax)}</span>
          </div>
          <div class="rev-fin-chip">
            <span class="rev-fin-k">Cut/Fee:</span>
            <span class="rev-fin-v">${fmtDeduction(cutAmt)}</span>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

export function renderRevenueBreakdownModal(channelFilter = 'all') {
  // 1. Determine target date key (America/Los_Angeles)
  let targetDateKey = '';
  if (currentRevenueSelectedDate === 'today') {
    targetDateKey = toLaDateKey(new Date());
  } else if (currentRevenueSelectedDate === 'yesterday') {
    targetDateKey = getYesterdayLaKey();
  } else {
    targetDateKey = currentRevenueSelectedDate;
  }

  // 2. Filter orders matching target date (including completed, paid, and refunded)
  const filteredOrders = (state.orders || []).filter(o => {
    const status = String(o.status || '').toLowerCase();
    const isCompleted = status === 'completed' || status === 'partially_refunded' || status === 'paid' || status === 'refunded';
    return o.date && toLaDateKey(o.date) === targetDateKey && isCompleted;
  });

  const report = aggregateRevenueBreakdown(filteredOrders);

  // Clean deduction formatter
  const fmtDeduction = (val) => {
    const num = Math.abs(Number(val) || 0);
    return num < 0.005 ? '$0.00' : '-$' + num.toFixed(2);
  };

  // Update top 6 executive metrics
  const mGross = document.getElementById('modal-rev-gross');
  const mRefunds = document.getElementById('modal-rev-refunds');
  const mRefundsSub = document.getElementById('modal-rev-refunds-subtext');
  const mTax = document.getElementById('modal-rev-tax');
  const mDiscounts = document.getElementById('modal-rev-discounts');
  const mCuts = document.getElementById('modal-rev-cuts');
  const mRealNet = document.getElementById('modal-rev-real-net');

  const totalCuts = (report.appCommissions || 0) + (report.processingFees || 0);

  if (mGross) mGross.textContent = '$' + (report.effectiveGross || 0).toFixed(2);
  if (mRefunds) mRefunds.textContent = fmtDeduction(report.refunds);
  if (mRefundsSub) {
    const cnt = report.refundedOrdersCount || 0;
    mRefundsSub.textContent = cnt > 0 ? `${cnt} refunded order${cnt === 1 ? '' : 's'}` : '0 customer refunds';
  }
  if (mTax) mTax.textContent = fmtDeduction(report.salesTax);
  if (mDiscounts) mDiscounts.textContent = fmtDeduction(report.couponsDiscounts);
  if (mCuts) mCuts.textContent = fmtDeduction(totalCuts);
  if (mRealNet) mRealNet.textContent = '$' + (report.realNetTakeHome || 0).toFixed(2);

  // 1. Channel Cards (Mobile-first view)
  const channelCardsContainer = document.getElementById('modal-rev-channel-cards');
  if (channelCardsContainer) {
    channelCardsContainer.innerHTML = renderChannelCardsHtml(report, fmtDeduction, channelFilter);
  }

  // 2. Channel Table Rows (Desktop/Comparative table)
  const tbody = document.getElementById('modal-rev-channel-tbody');
  if (tbody) {
    const ch = report.channels;

    const ddDel = ch.doordash.deliveryOrders > 0 ? `${ch.doordash.deliveryOrders} del ($${ch.doordash.deliveryCommission.toFixed(2)} @ 30%)` : `0 del`;
    const ddPick = ch.doordash.pickupOrders > 0 ? `${ch.doordash.pickupOrders} pick ($${ch.doordash.pickupCommission.toFixed(2)} @ 6%)` : `0 pick`;

    const ghDel = ch.grubhub.deliveryOrders > 0 ? `${ch.grubhub.deliveryOrders} del ($${ch.grubhub.deliveryCommission.toFixed(2)} @ 30%)` : `0 del`;
    const ghPick = ch.grubhub.pickupOrders > 0 ? `${ch.grubhub.pickupOrders} pick ($${ch.grubhub.pickupCommission.toFixed(2)} @ 6%)` : `0 pick`;

    const ueDel = ch.ubereats.deliveryOrders > 0 ? `${ch.ubereats.deliveryOrders} del ($${ch.ubereats.deliveryCommission.toFixed(2)} @ 30%)` : `0 del`;
    const uePick = ch.ubereats.pickupOrders > 0 ? `${ch.ubereats.pickupOrders} pick ($${ch.ubereats.pickupCommission.toFixed(2)} @ 6%)` : `0 pick`;

    const rows = [
      {
        channel: 'Direct Cards (Trailer / Web)',
        orders: ch.cards.orderCount,
        delivery: '-',
        pickup: `${ch.cards.orderCount} pickup`,
        gross: ch.cards.gross,
        tax: ch.cards.tax,
        discount: ch.cards.discount,
        cutFee: ch.cards.fees,
        feeLabel: 'Card processing fee (2.6%+10¢)',
        realNet: ch.cards.realNet
      },
      {
        channel: 'DoorDash',
        orders: ch.doordash.orderCount,
        delivery: ddDel,
        pickup: ddPick,
        gross: ch.doordash.gross,
        tax: ch.doordash.tax,
        discount: ch.doordash.discount,
        cutFee: ch.doordash.commission,
        feeLabel: '30% delivery / 6% pickup',
        realNet: ch.doordash.realNet
      },
      {
        channel: 'Grubhub',
        orders: ch.grubhub.orderCount,
        delivery: ghDel,
        pickup: ghPick,
        gross: ch.grubhub.gross,
        tax: ch.grubhub.tax,
        discount: ch.grubhub.discount,
        cutFee: ch.grubhub.commission,
        feeLabel: '30% delivery / 6% pickup',
        realNet: ch.grubhub.realNet
      },
      {
        channel: 'Uber Eats',
        orders: ch.ubereats.orderCount,
        delivery: ueDel,
        pickup: uePick,
        gross: ch.ubereats.gross,
        tax: ch.ubereats.tax,
        discount: ch.ubereats.discount,
        cutFee: ch.ubereats.commission,
        feeLabel: '30% delivery / 6% pickup',
        realNet: ch.ubereats.realNet
      }
    ];

    if (ch.cash && ch.cash.orderCount > 0) {
      rows.push({
        channel: 'Direct Cash (Trailer)',
        orders: ch.cash.orderCount,
        delivery: '-',
        pickup: `${ch.cash.orderCount} pickup`,
        gross: ch.cash.gross,
        tax: ch.cash.tax,
        discount: ch.cash.discount,
        cutFee: 0,
        feeLabel: '0% fee',
        realNet: ch.cash.realNet
      });
    }

    let html = rows.map(r => `
      <tr style="border-bottom: 1px solid var(--border-admin); transition: background 0.15s ease;">
        <td style="padding: 10px 12px; font-weight: 700; color: var(--text-main);">${r.channel}</td>
        <td style="padding: 10px 12px; text-align: center; color: var(--text-main); font-weight: 600;">${r.orders}</td>
        <td style="padding: 10px 12px; color: var(--text-muted); font-size: 11.5px;">${r.delivery}</td>
        <td style="padding: 10px 12px; color: var(--text-muted); font-size: 11.5px;">${r.pickup}</td>
        <td style="padding: 10px 12px; text-align: right; color: var(--text-main); font-weight: 600;">$${r.gross.toFixed(2)}</td>
        <td style="padding: 10px 12px; text-align: right; color: #ef4444;">${fmtDeduction(r.tax)}</td>
        <td style="padding: 10px 12px; text-align: right; color: #f59e0b;">${fmtDeduction(r.discount)}</td>
        <td style="padding: 10px 12px; text-align: right; color: #f97316;" title="${r.feeLabel}">${fmtDeduction(r.cutFee)}</td>
        <td style="padding: 10px 12px; text-align: right; font-weight: 800; color: #10b981; font-family: 'Plus Jakarta Sans', sans-serif;">$${r.realNet.toFixed(2)}</td>
      </tr>
    `).join('');

    // Grand Total Row
    html += `
      <tr style="background: var(--hover-bg); border-top: 2px solid var(--border-admin); font-weight: 800;">
        <td style="padding: 12px; color: var(--text-main);">Grand Total</td>
        <td style="padding: 12px; text-align: center; color: var(--text-main);">${report.totalOrders}</td>
        <td style="padding: 12px; color: var(--text-muted);" colspan="2">Consolidated Channel Payout</td>
        <td style="padding: 12px; text-align: right; color: var(--text-main); font-family: 'Plus Jakarta Sans', sans-serif;">$${report.effectiveGross.toFixed(2)}</td>
        <td style="padding: 12px; text-align: right; color: #ef4444; font-family: 'Plus Jakarta Sans', sans-serif;">${fmtDeduction(report.salesTax)}</td>
        <td style="padding: 12px; text-align: right; color: #f59e0b; font-family: 'Plus Jakarta Sans', sans-serif;">${fmtDeduction(report.couponsDiscounts)}</td>
        <td style="padding: 12px; text-align: right; color: #f97316; font-family: 'Plus Jakarta Sans', sans-serif;">${fmtDeduction(totalCuts)}</td>
        <td style="padding: 12px; text-align: right; color: #10b981; font-size: 14px; font-family: 'Plus Jakarta Sans', sans-serif;">$${report.realNetTakeHome.toFixed(2)}</td>
      </tr>
    `;

    tbody.innerHTML = html;
  }

  // 3. Itemized Orders (both cards and table)
  let ordersToDisplay = report.itemizedOrders || [];
  if (channelFilter && channelFilter !== 'all') {
    ordersToDisplay = ordersToDisplay.filter(o => o.channel === channelFilter);
  }

  // Update filter buttons styling
  const filterContainer = document.getElementById('modal-rev-channel-filter');
  if (filterContainer) {
    const btns = filterContainer.querySelectorAll('button');
    btns.forEach(b => {
      const onclickAttr = b.getAttribute('onclick') || '';
      b.style.background = '';
      b.style.color = '';
      b.style.fontWeight = '';
      if (onclickAttr.includes(`'${channelFilter}'`)) {
        b.classList.add('active');
      } else {
        b.classList.remove('active');
      }
    });
  }

  // Render Mobile Itemized Cards
  const itemizedCardsContainer = document.getElementById('modal-rev-itemized-cards');
  if (itemizedCardsContainer) {
    itemizedCardsContainer.innerHTML = renderItemizedCardsHtml(ordersToDisplay, fmtDeduction);
  }

  // Render Desktop Itemized Table
  const itemizedTbody = document.getElementById('modal-rev-itemized-tbody');
  if (itemizedTbody) {
    if (ordersToDisplay.length === 0) {
      itemizedTbody.innerHTML = `
        <tr>
          <td colspan="10" style="padding: 24px; text-align: center; color: var(--text-dim); font-size: 13px;">
            No completed orders for ${channelFilter === 'all' ? 'this date in this filter' : channelFilter}.
          </td>
        </tr>
      `;
    } else {
      itemizedTbody.innerHTML = ordersToDisplay.map(o => {
        const timeStr = o.date ? new Date(o.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '--:--';
        const isDelivery = o.fulfillmentType === 'delivery';
        const isApp = o.isDeliveryApp;
        const isRefunded = o.status === 'refunded';
        const hasRefund = (o.refundedAmount || 0) > 0 || isRefunded || o.status === 'partially_refunded';
        
        let fBadge = '';
        if (isApp) {
          fBadge = isDelivery
            ? `<span style="font-size: 10px; padding: 2px 6px; border-radius: 2px; background: transparent; color: var(--text-muted); border: 1px solid var(--border-admin); font-weight: 700; text-transform: uppercase; letter-spacing: 0.3px;">Delivery (30% cut)</span>`
            : `<span style="font-size: 10px; padding: 2px 6px; border-radius: 2px; background: transparent; color: var(--text-muted); border: 1px solid var(--border-admin); font-weight: 700; text-transform: uppercase; letter-spacing: 0.3px;">Pickup (6% cut)</span>`;
        } else {
          fBadge = `<span style="font-size: 10px; padding: 2px 6px; border-radius: 2px; background: transparent; color: var(--text-muted); border: 1px solid var(--border-admin); font-weight: 700; text-transform: uppercase; letter-spacing: 0.3px;">Pickup</span>`;
        }

        let refundBadge = '';
        if (isRefunded) {
          refundBadge = `<span style="font-size: 9px; font-weight: 800; color: #ef4444; border: 1px solid rgba(239, 68, 68, 0.4); background: rgba(239, 68, 68, 0.1); padding: 1px 5px; border-radius: 2px; margin-left: 6px; text-transform: uppercase;">REFUNDED</span>`;
        } else if (hasRefund) {
          refundBadge = `<span style="font-size: 9px; font-weight: 800; color: #f59e0b; border: 1px solid rgba(245, 158, 11, 0.4); background: rgba(245, 158, 11, 0.1); padding: 1px 5px; border-radius: 2px; margin-left: 6px; text-transform: uppercase;">PARTIAL</span>`;
        }

        const channelBadge = `<span style="font-size: 10px; font-weight: 700; color: var(--text-main); text-transform: uppercase;">${o.channel}</span>`;
        const cutAmt = isApp ? (o.commission || 0) : (o.processingFee || 0);

        const itemsSummary = (o.items || []).map(i => {
          const isItemRefunded = isRefunded || i.refunded || i.isRefunded || i.status === 'refunded' ||
            (o.returns && o.returns.some(r => (r.returnLineItems || []).some(rli => rli.name === i.name)));
          return `<span style="${isItemRefunded ? 'color: #ef4444; font-weight: 700; text-decoration: line-through;' : ''}">${(i.quantity || i.qty || 1)}x ${escapeHtml(i.name || 'Item')}${isItemRefunded ? ' [REFUNDED]' : ''}</span>`;
        }).join(', ');

        const refundCol = (o.refundedAmount || 0) > 0 || isRefunded
          ? `<span style="color: #ef4444; font-weight: 700;">-$${(o.refundedAmount || o.grossTotal || 0).toFixed(2)}</span>`
          : `<span style="color: var(--text-dim);">$0.00</span>`;

        return `
          <tr style="border-bottom: 1px solid var(--border-admin); cursor: pointer;" onclick="window.openMockOrderDetailById('${escapeHtml(o.orderId)}')" title="Click to view complete order audit trail">
            <td style="padding: 8px 10px; color: var(--text-muted); font-size: 11.5px; white-space: nowrap;">${timeStr}</td>
            <td style="padding: 8px 10px;">${channelBadge}</td>
            <td style="padding: 8px 10px; max-width: 220px; overflow: hidden; text-overflow: ellipsis;">
              <div style="color: var(--text-main); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
                ${escapeHtml(o.customerName || 'Guest')} ${refundBadge}
              </div>
              <div style="font-size: 11px; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 2px;">
                ${itemsSummary || 'Direct order ticket'}
              </div>
              ${o.refundReason ? `<div style="font-size: 10px; color: #ef4444; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">Reason: ${escapeHtml(o.refundReason)}</div>` : ''}
            </td>
            <td style="padding: 8px 10px;">${fBadge}</td>
            <td style="padding: 8px 10px; text-align: right; color: var(--text-main); font-weight: 600;">$${o.effectiveGross.toFixed(2)}</td>
            <td style="padding: 8px 10px; text-align: right;">${refundCol}</td>
            <td style="padding: 8px 10px; text-align: right; color: #ef4444;">${fmtDeduction(o.tax)}</td>
            <td style="padding: 8px 10px; text-align: right; color: #f59e0b;">${fmtDeduction(o.discount)}</td>
            <td style="padding: 8px 10px; text-align: right; color: #f97316;">${fmtDeduction(cutAmt)}</td>
            <td style="padding: 8px 10px; text-align: right; font-weight: 800; color: #10b981; font-family: 'Plus Jakarta Sans', sans-serif;">$${o.realNetPayout.toFixed(2)}</td>
          </tr>
        `;
      }).join('');
    }
  }
}

// Bind to window for HTML event handlers
window.openTodayRevenueBreakdown = openTodayRevenueBreakdown;
window.closeTodayRevenueBreakdown = closeTodayRevenueBreakdown;
window.filterRevenueModalOrders = filterRevenueModalOrders;
window.switchRevenueViewMode = switchRevenueViewMode;
window.switchRevenueModalTab = switchRevenueModalTab;
window.setRevenueSelectedDate = setRevenueSelectedDate;
window.setDailySalesRange = setDailySalesRange;
window.inspectDayFromHistory = inspectDayFromHistory;
window.setCdtfaPeriodType = setCdtfaPeriodType;
window.setCdtfaQuarter = setCdtfaQuarter;
window.setCdtfaMonth = setCdtfaMonth;
window.setCdtfaYear = setCdtfaYear;
window.updateCdtfaPrepayments = updateCdtfaPrepayments;
window.renderDailySalesTab = renderDailySalesTab;
window.renderCdtfaTaxTab = renderCdtfaTaxTab;
window.printCdtfaVoucher = printCdtfaVoucher;
window.toLaDateKey = toLaDateKey;
window.getLaTodayYmd = getLaTodayYmd;
window.initAllDefaultDateInputs = initAllDefaultDateInputs;

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initAllDefaultDateInputs);
} else {
  initAllDefaultDateInputs();
}


// Close modal on Escape key or backdrop click
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeTodayRevenueBreakdown();
});

const revModal = document.getElementById('today-revenue-breakdown-modal');
if (revModal) {
  revModal.addEventListener('click', (e) => {
    if (e.target === revModal) closeTodayRevenueBreakdown();
  });
}

