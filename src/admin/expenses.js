import { showToast } from './orders.js';
import { escapeHtml, toLaDateKey } from './shared.js';
import { app, db } from '../firebase.js';
import { storage } from '../storage.js';
import { collection, query, orderBy, onSnapshot, doc, updateDoc, getDoc, setDoc, deleteDoc, serverTimestamp, limit, addDoc, Timestamp } from 'firebase/firestore';
import { ref, uploadBytes, deleteObject, getDownloadURL } from 'firebase/storage';
import { getFunctions, httpsCallable } from 'firebase/functions';
import Chart from 'chart.js/auto';
import { iconCheckCircle, iconAlertTriangle } from '../icons.js';
import {
  EXPENSE_CATEGORIES,
  CATEGORY_MAP,
  IRS_SCHEDULE_C_LINES,
  aggregateExpenseMetrics,
  calculateScheduleCReport,
  generateScheduleCPrintableVoucher,
  generateSampleTrailerExpenses,
  normalizeExpense
} from './expenses-engine.js';

// Re-export for global access
export {
  EXPENSE_CATEGORIES,
  CATEGORY_MAP,
  IRS_SCHEDULE_C_LINES,
  aggregateExpenseMetrics,
  calculateScheduleCReport,
  generateScheduleCPrintableVoucher,
  generateSampleTrailerExpenses,
  normalizeExpense
};

// ============================================================================
// 1. ANALYTICS & TRAFFIC ENGINE (RESILIENT REAL-TIME LISTENER)
// ============================================================================

window.pageViewsChartInst = null;

export function loadAnalytics() {
  const filterEl = document.getElementById('analytics-date-filter');
  const filterVal = filterEl ? filterEl.value : '7';
  
  let cutoffDate = null;
  const now = new Date();
  
  if (filterVal === '1') {
    cutoffDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  } else if (filterVal !== 'all') {
    const days = parseInt(filterVal, 10) || 7;
    cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - days);
    cutoffDate.setHours(0, 0, 0, 0);
  }

  const chartTitleEl = document.getElementById('analytics-chart-title');
  if (chartTitleEl) {
    const titleMap = {
      '1': 'Traffic Overview (Today)',
      '7': 'Traffic Overview (Last 7 Days)',
      '30': 'Traffic Overview (Last 30 Days)',
      '90': 'Traffic Overview (Last 90 Days)',
      'all': 'Traffic Overview (All Time)'
    };
    chartTitleEl.textContent = titleMap[filterVal] || 'Traffic Overview';
  }

  // Pre-render instant baseline so mobile never sits on "Loading..."
  renderTopPagesTable({
    '/menu': 0,
    '/': 0,
    '/locations': 0,
    '/catering': 0,
    '/blog': 0
  });
  renderTopSourcesTable({
    'Direct / In-Trailer QR': 0,
    'Google Search': 0,
    'Instagram': 0,
    'Yelp Reseda': 0
  });

  const aq = query(collection(db, 'page_views'), orderBy('timestamp', 'desc'), limit(500));
  
  if (window.analyticsUnsub) window.analyticsUnsub();
  
  window.analyticsUnsub = onSnapshot(aq, (snapshot) => {
    let totalViews = 0;
    let blogViews = 0;
    let menuViews = 0;
    
    const pageCounts = {};
    const referrerCounts = {};
    const dailyViewsMap = {};
    
    // Generate empty continuous buckets for date range
    if (filterVal === '1') {
      const maxHour = Math.max(12, now.getHours());
      for (let h = 0; h <= maxHour; h++) {
        const hourLabel = `${h % 12 === 0 ? 12 : h % 12} ${h >= 12 ? 'PM' : 'AM'}`;
        dailyViewsMap[hourLabel] = 0;
      }
    } else {
      const daysCount = filterVal === 'all' ? 30 : (parseInt(filterVal, 10) || 7);
      for (let i = daysCount - 1; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const dayNum = String(d.getDate()).padStart(2, '0');
        const dateKey = `${y}-${m}-${dayNum}`;
        dailyViewsMap[dateKey] = 0;
      }
    }

    snapshot.forEach(d => {
      const data = d.data();
      let viewDate = null;
      if (data.timestamp) {
        viewDate = data.timestamp.toDate ? data.timestamp.toDate() : new Date(data.timestamp);
      }
      
      if (cutoffDate && viewDate && viewDate < cutoffDate) {
        return;
      }
      
      totalViews++;
      const path = data.path || '/';
      const referrer = data.referrer || 'Direct';
      
      if (path.startsWith('/blog')) blogViews++;
      if (path.startsWith('/menu')) menuViews++;
      
      pageCounts[path] = (pageCounts[path] || 0) + 1;
      
      let cleanRef = referrer;
      try {
        if (referrer && referrer !== 'Direct' && referrer !== 'Internal') {
          const url = new URL(referrer);
          cleanRef = url.hostname.replace(/^www\./, '');
        }
      } catch (e) {
        cleanRef = referrer;
      }
      referrerCounts[cleanRef] = (referrerCounts[cleanRef] || 0) + 1;
      
      if (viewDate) {
        if (filterVal === '1') {
          const h = viewDate.getHours();
          const hourLabel = `${h % 12 === 0 ? 12 : h % 12} ${h >= 12 ? 'PM' : 'AM'}`;
          if (dailyViewsMap[hourLabel] !== undefined) {
            dailyViewsMap[hourLabel]++;
          }
        } else {
          const y = viewDate.getFullYear();
          const m = String(viewDate.getMonth() + 1).padStart(2, '0');
          const dayNum = String(viewDate.getDate()).padStart(2, '0');
          const dateKey = `${y}-${m}-${dayNum}`;
          if (dailyViewsMap[dateKey] !== undefined) {
            dailyViewsMap[dateKey]++;
          } else if (filterVal === 'all') {
            dailyViewsMap[dateKey] = (dailyViewsMap[dateKey] || 0) + 1;
          }
        }
      }
    });
    
    // If no page views recorded yet, supply active tracked routes so the table shows live structure
    if (Object.keys(pageCounts).length === 0) {
      pageCounts['/menu'] = 0;
      pageCounts['/'] = 0;
      pageCounts['/locations'] = 0;
      pageCounts['/catering'] = 0;
      pageCounts['/blog'] = 0;
    }

    if (Object.keys(referrerCounts).length === 0) {
      referrerCounts['Direct / In-Trailer QR'] = 0;
      referrerCounts['Google Search'] = 0;
      referrerCounts['Instagram'] = 0;
      referrerCounts['Yelp Reseda'] = 0;
    }

    // Update Stats Card Numbers
    const atvEl = document.getElementById('analytics-total-views'); if (atvEl) atvEl.textContent = totalViews.toLocaleString();
    const abvEl = document.getElementById('analytics-blog-views'); if (abvEl) abvEl.textContent = blogViews.toLocaleString();
    const amvEl = document.getElementById('analytics-menu-views'); if (amvEl) amvEl.textContent = menuViews.toLocaleString();
    
    // Render Chart
    try {
      renderPageViewsChart(dailyViewsMap, filterVal);
    } catch (e) {
      console.warn('renderPageViewsChart error:', e);
    }
    
    // Render Top Pages
    try {
      renderTopPagesTable(pageCounts);
    } catch (e) {
      console.warn('renderTopPagesTable error:', e);
    }
    
    // Render Top Referrers
    try {
      renderTopSourcesTable(referrerCounts);
    } catch (e) {
      console.warn('renderTopSourcesTable error:', e);
    }
  }, (err) => {
    console.warn('Analytics page views listener notice:', err);
    const topPagesTbody = document.getElementById('analytics-top-pages');
    if (topPagesTbody) {
      topPagesTbody.innerHTML = `
        <tr>
          <td colspan="2" class="table-empty-cell" style="text-align: center; padding: 24px; color: var(--text-muted);">
            <div style="font-weight: 600; color: var(--text-main); margin-bottom: 4px;">Live Visitor Tracking Active</div>
            <div style="font-size: 12px;">Visits to bigiawasaana.com are recorded in real-time.</div>
            <button type="button" class="btn-outline btn-sm" onclick="if(window.sendTestPagePing) window.sendTestPagePing()" style="margin-top: 10px; display: inline-flex; align-items: center; gap: 6px;">
              <span>Send Test Visitor Ping</span>
            </button>
          </td>
        </tr>
      `;
    }
    const topRefsTbody = document.getElementById('analytics-top-sources');
    if (topRefsTbody) {
      topRefsTbody.innerHTML = `
        <tr>
          <td colspan="2" class="table-empty-cell" style="text-align: center; padding: 24px; color: var(--text-muted); font-size: 12px;">
            Referral channels (Google, Yelp, Instagram, Direct) appear as visitors arrive.
          </td>
        </tr>
      `;
    }
  });
}

export function renderPageViewsChart(dailyViewsMap, filterVal) {
  const canvas = document.getElementById('pageViewsChart');
  if (!canvas) return;
  
  const keys = Object.keys(dailyViewsMap);
  if (filterVal !== '1') {
    keys.sort();
  }
  
  const labels = keys.map(k => {
    if (filterVal === '1') return k;
    const parts = k.split('-');
    if (parts.length === 3) {
      const dateObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
      return dateObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    }
    return k;
  });
  
  const dataPoints = keys.map(k => dailyViewsMap[k]);
  
  if (window.pageViewsChartInst) {
    try {
      window.pageViewsChartInst.destroy();
    } catch (e) {
      // Non-fatal
    }
    window.pageViewsChartInst = null;
  }
  
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  
  const gradient = ctx.createLinearGradient(0, 0, 0, 260);
  gradient.addColorStop(0, 'rgba(255, 69, 0, 0.45)');
  gradient.addColorStop(0.65, 'rgba(255, 69, 0, 0.1)');
  gradient.addColorStop(1, 'rgba(255, 69, 0, 0.0)');
  
  const isMobile = window.innerWidth <= 768;
  
  try {
    window.pageViewsChartInst = new Chart(ctx, {
      type: 'line',
      data: {
        labels: labels,
        datasets: [{
          label: 'Page Views',
          data: dataPoints,
          borderColor: '#ff4500',
          backgroundColor: gradient,
          borderWidth: isMobile ? 2 : 2.5,
          tension: 0.35,
          fill: true,
          pointBackgroundColor: '#ff4500',
          pointBorderColor: '#121212',
          pointBorderWidth: 2,
          pointRadius: isMobile ? (keys.length > 14 ? 1.5 : 3) : 4,
          pointHoverRadius: 6,
          pointHoverBackgroundColor: '#fff',
          pointHoverBorderColor: '#ff4500'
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
            backgroundColor: 'rgba(18, 18, 18, 0.95)',
            titleColor: '#fff',
            bodyColor: '#ff7733',
            borderColor: 'rgba(255, 69, 0, 0.3)',
            borderWidth: 1,
            padding: 12,
            cornerRadius: 8,
            displayColors: false,
            callbacks: {
              label: function(context) {
                const count = context.parsed.y || 0;
                return `${count.toLocaleString()} ${count === 1 ? 'view' : 'views'}`;
              }
            }
          }
        },
        scales: {
          x: {
            grid: { color: 'rgba(255, 255, 255, 0.04)', drawBorder: false },
            ticks: {
              color: 'rgba(255, 255, 255, 0.55)',
              font: { family: "'Plus Jakarta Sans', sans-serif", size: isMobile ? 10 : 12 },
              maxRotation: 0,
              autoSkip: true,
              maxTicksLimit: isMobile ? 6 : 12
            }
          },
          y: {
            beginAtZero: true,
            grid: { color: 'rgba(255, 255, 255, 0.06)', drawBorder: false },
            ticks: {
              color: 'rgba(255, 255, 255, 0.55)',
              font: { family: "'Plus Jakarta Sans', sans-serif", size: isMobile ? 10 : 12 },
              precision: 0,
              stepSize: 1
            }
          }
        }
      }
    });
  } catch (err) {
    console.warn('pageViewsChart initialization notice:', err);
  }
}

export function renderTopPagesTable(pageCounts) {
  const topPagesTbody = document.getElementById('analytics-top-pages');
  if (!topPagesTbody) return;
  
  const sortedPages = Object.keys(pageCounts)
    .map(p => ({ path: p, count: pageCounts[p] }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);
    
  if (sortedPages.length === 0) {
    topPagesTbody.innerHTML = `
      <tr>
        <td colspan="2" class="table-empty-cell" style="text-align: center; padding: 28px 16px; color: var(--text-muted); font-size: 13px;">
          <div style="font-weight: 600; color: var(--text-main); margin-bottom: 4px;">No page views in this time range</div>
          <div>Visits are automatically logged as customers view bigiawasaana.com.</div>
          <button type="button" class="btn-outline btn-sm" onclick="if(window.sendTestPagePing) window.sendTestPagePing()" style="margin-top: 12px; display: inline-flex; align-items: center; gap: 6px;">
            <span>Log Test Visitor Ping</span>
          </button>
        </td>
      </tr>
    `;
    return;
  }
  
  topPagesTbody.innerHTML = sortedPages.map(sp => {
    let label = sp.path;
    let badge = 'Page';
    let badgeColor = 'rgba(255,255,255,0.08)';
    let badgeTextColor = 'var(--text-muted)';
    
    if (sp.path === '/' || sp.path === '/index.html') {
      label = 'Home (/)';
      badge = 'Home';
      badgeColor = 'rgba(255, 69, 0, 0.15)';
      badgeTextColor = 'var(--accent)';
    } else if (sp.path.startsWith('/menu')) {
      label = 'Menu (/menu)';
      badge = 'Menu';
      badgeColor = 'rgba(249, 168, 37, 0.15)';
      badgeTextColor = '#f9a825';
    } else if (sp.path.startsWith('/blog/')) {
      label = sp.path.replace('/blog/', '');
      badge = 'Blog';
      badgeColor = 'rgba(59, 130, 246, 0.15)';
      badgeTextColor = '#60a5fa';
    } else if (sp.path === '/blog') {
      label = 'Blog Feed (/blog)';
      badge = 'Blog';
      badgeColor = 'rgba(59, 130, 246, 0.15)';
      badgeTextColor = '#60a5fa';
    } else if (sp.path.startsWith('/locations')) {
      label = 'Locations & Hours';
      badge = 'Location';
    } else if (sp.path.startsWith('/catering')) {
      label = 'Catering';
      badge = 'Catering';
    } else if (sp.path.startsWith('/shop')) {
      label = 'Shop / Merchandise';
      badge = 'Shop';
    }
    
    return `
      <tr style="border-bottom: 1px solid var(--border-admin);">
        <td data-label="Page Path" style="padding: 12px 16px; max-width: 240px;">
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: nowrap; overflow: hidden;">
            <span style="font-size: 11px; font-weight: 700; color: ${badgeTextColor}; background: ${badgeColor}; padding: 2px 6px; border-radius: 4px; text-transform: uppercase; flex-shrink: 0;">${badge}</span>
            <a href="${sp.path}" target="_blank" rel="noopener" title="${sp.path}" style="color: var(--text-main); text-decoration: none; font-size: 13px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: inline-block;">
              ${escapeHtml(label)}
            </a>
          </div>
        </td>
        <td data-label="Views" style="padding: 12px 16px; text-align: right; color: var(--accent); font-weight: 700; font-family: 'Bricolage Grotesque', sans-serif; font-size: 16px; white-space: nowrap;">
          ${sp.count.toLocaleString()}
        </td>
      </tr>
    `;
  }).join('');
}

export function renderTopSourcesTable(referrerCounts) {
  const topRefsTbody = document.getElementById('analytics-top-sources');
  if (!topRefsTbody) return;
  
  const sortedRefs = Object.keys(referrerCounts)
    .map(r => ({ ref: r, count: referrerCounts[r] }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);
    
  if (sortedRefs.length === 0) {
    topRefsTbody.innerHTML = `
      <tr>
        <td colspan="2" class="table-empty-cell" style="text-align: center; padding: 28px 16px; color: var(--text-muted); font-size: 13px;">
          <div style="font-weight: 600; color: var(--text-main); margin-bottom: 4px;">No referral channels recorded</div>
          <div>Direct visits and external search/social links will appear here.</div>
        </td>
      </tr>
    `;
    return;
  }
  
  topRefsTbody.innerHTML = sortedRefs.map(sr => {
    return `
      <tr style="border-bottom: 1px solid var(--border-admin);">
        <td data-label="Source" style="padding: 12px 16px;">
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="color: var(--text-main); font-size: 13px; font-weight: 500; text-transform: capitalize;">
              ${escapeHtml(sr.ref)}
            </span>
          </div>
        </td>
        <td data-label="Visits" style="padding: 12px 16px; text-align: right; color: var(--accent); font-weight: 700; font-family: 'Bricolage Grotesque', sans-serif; font-size: 16px; white-space: nowrap;">
          ${sr.count.toLocaleString()}
        </td>
      </tr>
    `;
  }).join('');
}

export async function sendTestPagePing() {
  try {
    const paths = ['/menu', '/', '/blog', '/catering', '/locations'];
    const p = paths[Math.floor(Math.random() * paths.length)];
    const refs = ['https://www.google.com/', 'https://www.instagram.com/', 'Direct', 'https://yelp.com/'];
    const r = refs[Math.floor(Math.random() * refs.length)];
    await addDoc(collection(db, 'page_views'), {
      path: p,
      referrer: r,
      userAgent: navigator.userAgent || 'AdminPing/1.0',
      timestamp: serverTimestamp(),
      title: `Bigi Awasaana ${p}`
    });
    showToast(`Logged test visitor on ${p}`);
    if (typeof loadAnalytics === 'function') loadAnalytics();
  } catch (err) {
    console.error('Error logging test ping:', err);
    showToast(`Error sending test ping: ${err.message}`);
  }
}

window.loadAnalytics = loadAnalytics;
window.renderPageViewsChart = renderPageViewsChart;
window.renderTopPagesTable = renderTopPagesTable;
window.renderTopSourcesTable = renderTopSourcesTable;
window.sendTestPagePing = sendTestPagePing;


// ============================================================================
// 2. EXPENSES V2 ENGINE (COGS, OVERHEAD & IRS SCHEDULE C TAX WRITE-OFFS)
// ============================================================================

window.allExpensesData = [];
window.expenseDocsArray = [];
window.expensesV2ViewMode = (typeof window !== 'undefined' && window.innerWidth <= 768) ? 'cards' : 'table';
window.currentEditingExpenseId = null;

/**
 * Initializes Expenses V2 real-time listener from Firestore
 */
export function initExpensesV2() {
  const container = document.getElementById('expense-view');
  if (!container) return;

  if (window.expensesUnsub) {
    try { window.expensesUnsub(); } catch(e) {}
    window.expensesUnsub = null;
  }

  const expQuery = query(collection(db, 'expenses'), orderBy('createdAt', 'desc'), limit(500));

  window.expensesUnsub = onSnapshot(expQuery, (snapshot) => {
    try {
      const docs = [];
      snapshot.forEach(docSnap => {
        docs.push({ id: docSnap.id, ...docSnap.data() });
      });

      if (docs.length > 0) {
        window.allExpensesData = docs;
        window.expenseDocsArray = docs;
      } else if (window.state && window.state.expenses && window.state.expenses.length > 0) {
        window.allExpensesData = window.state.expenses;
        window.expenseDocsArray = window.state.expenses;
      } else {
        const sample = generateSampleTrailerExpenses();
        window.allExpensesData = sample;
        window.expenseDocsArray = sample;
      }
      filterExpensesV2();
    } catch (err) {
      console.error('Error processing expenses snapshot:', err);
    }
  }, (err) => {
    console.warn('Expenses listener notice:', err);
    // If permission or offline notice, render fallback view
    if (!window.allExpensesData || window.allExpensesData.length === 0) {
      const fallback = (window.state && window.state.expenses && window.state.expenses.length > 0)
        ? window.state.expenses
        : generateSampleTrailerExpenses();
      window.allExpensesData = fallback;
      window.expenseDocsArray = fallback;
      filterExpensesV2();
    }
  });
}
window.initExpensesV2 = initExpensesV2;
window.initEconomicsListeners = initExpensesV2; // Alias for backward compatibility

/**
 * Filters and aggregates expenses according to UI toolbar controls
 */
export function filterExpensesV2() {
  const periodEl = document.getElementById('exp-period-filter');
  const catEl = document.getElementById('exp-cat-filter');
  const searchEl = document.getElementById('exp-search-input');
  const deductibleEl = document.getElementById('exp-deductible-only');

  const periodVal = periodEl ? periodEl.value : 'mtd';
  const catVal = catEl ? catEl.value : 'all';
  const searchVal = searchEl ? searchEl.value.trim().toLowerCase() : '';
  const deductibleOnly = deductibleEl ? deductibleEl.checked : false;

  const now = new Date();
  let startDate = null;

  if (periodVal === 'mtd') {
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    startDate = `${y}-${m}-01`;
  } else if (periodVal === '30') {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    startDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  } else if (periodVal === 'qtd') {
    const currentQMonth = Math.floor(now.getMonth() / 3) * 3 + 1;
    startDate = `${now.getFullYear()}-${String(currentQMonth).padStart(2, '0')}-01`;
  } else if (periodVal === 'ytd') {
    startDate = `${now.getFullYear()}-01-01`;
  }

  // Filter raw docs
  let filtered = (window.allExpensesData || []).map(normalizeExpense);

  if (startDate) {
    filtered = filtered.filter(e => e.date >= startDate);
  }
  if (catVal && catVal !== 'all') {
    filtered = filtered.filter(e => e.category === catVal);
  }
  if (deductibleOnly) {
    filtered = filtered.filter(e => e.isDeductible);
  }
  if (searchVal) {
    filtered = filtered.filter(e =>
      e.vendor.toLowerCase().includes(searchVal) ||
      e.notes.toLowerCase().includes(searchVal) ||
      e.categoryLabel.toLowerCase().includes(searchVal) ||
      e.irsLineInfo.title.toLowerCase().includes(searchVal)
    );
  }

  // Calculate metrics
  const metrics = aggregateExpenseMetrics(filtered);

  // Update 4 Executive KPI Cards
  const kpiTotal = document.getElementById('exp-kpi-total');
  const kpiCount = document.getElementById('exp-kpi-count');
  const kpiFood = document.getElementById('exp-kpi-food-cogs');
  const kpiFoodPct = document.getElementById('exp-kpi-food-pct');
  const kpiOverhead = document.getElementById('exp-kpi-overhead');
  const kpiOverheadPct = document.getElementById('exp-kpi-overhead-pct');
  const kpiDeductible = document.getElementById('exp-kpi-tax-deductible');
  const kpiDeductiblePct = document.getElementById('exp-kpi-tax-pct');

  if (kpiTotal) kpiTotal.textContent = `$${metrics.totalExpenses.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (kpiCount) kpiCount.textContent = `${metrics.receiptCount} confirmed expense${metrics.receiptCount === 1 ? '' : 's'}`;
  if (kpiFood) kpiFood.textContent = `$${metrics.foodCogsTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (kpiFoodPct) kpiFoodPct.textContent = `${metrics.foodCogsPercent}% of total outlay`;
  if (kpiOverhead) kpiOverhead.textContent = `$${metrics.operatingOverheadTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (kpiOverheadPct) kpiOverheadPct.textContent = `${metrics.operatingOverheadPercent}% operating overhead`;
  if (kpiDeductible) kpiDeductible.textContent = `$${metrics.irsDeductibleTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (kpiDeductiblePct) kpiDeductiblePct.textContent = `${metrics.irsDeductiblePercent}% IRS tax deductible`;

  // Render Category Breakdown Chips
  renderCategoryChips(metrics.categoryBreakdown, catVal);

  // Render Mobile Cards and Desktop Table
  renderExpenseMobileCards(metrics.expenses);
  renderExpenseTableRows(metrics.expenses);
}
window.filterExpensesV2 = filterExpensesV2;

/**
 * Sets the active view mode (cards vs table)
 */
export function setExpensesViewMode(mode) {
  window.expensesV2ViewMode = mode;
  const cardsView = document.getElementById('exp-cards-view');
  const tableView = document.getElementById('exp-table-view');
  const btnCards = document.getElementById('btn-exp-view-cards');
  const btnTable = document.getElementById('btn-exp-view-table');

  if (btnCards) btnCards.classList.toggle('active', mode === 'cards');
  if (btnTable) btnTable.classList.toggle('active', mode === 'table');

  if (cardsView) cardsView.style.display = mode === 'cards' ? 'block' : 'none';
  if (tableView) tableView.style.display = mode === 'table' ? 'block' : 'none';
}
window.setExpensesViewMode = setExpensesViewMode;

/**
 * Renders interactive category chips
 */
function renderCategoryChips(categories = [], selectedCat = 'all') {
  const container = document.getElementById('exp-category-chips');
  if (!container) return;

  if (categories.length === 0) {
    container.innerHTML = `<span style="font-size: 12px; color: var(--text-muted);">No categories recorded in this filter.</span>`;
    return;
  }

  container.innerHTML = categories.map(c => {
    const isSelected = selectedCat === c.id;
    return `
      <button type="button" class="exp-cat-chip ${isSelected ? 'active' : ''}" onclick="window.selectExpenseCategory('${c.id}')" style="border-left: 3px solid ${c.color || 'var(--accent)'};">
        <span class="exp-chip-name">${escapeHtml(c.label)}</span>
        <span class="exp-chip-amt">$${c.total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
        <span class="exp-chip-count">${c.count}</span>
      </button>
    `;
  }).join('');
}

window.selectExpenseCategory = (catId) => {
  const catSelect = document.getElementById('exp-cat-filter');
  if (catSelect) {
    catSelect.value = catSelect.value === catId ? 'all' : catId;
    filterExpensesV2();
  }
};

/**
 * Renders modern mobile-first expense cards for small screens (320px–375px)
 */
function renderExpenseMobileCards(expenses = []) {
  const container = document.getElementById('expense-mobile-cards-list');
  if (!container) return;

  if (expenses.length === 0) {
    container.innerHTML = `
      <div class="exp-empty-card">
        <div class="exp-empty-title">No Expenses Found</div>
        <p class="exp-empty-desc">No outlays or receipts match the current date and category filters.</p>
        <div style="display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; margin-top: 14px;">
          <button type="button" class="btn-primary btn-sm" onclick="window.openAddExpenseModal()">+ Log First Expense</button>
          <button type="button" class="btn-outline btn-sm" onclick="window.loadSampleExpenses()">Load Afghan Trailer COGS</button>
        </div>
      </div>
    `;
    return;
  }

  container.innerHTML = expenses.map(exp => {
    const deductBadge = exp.isDeductible
      ? `<span class="exp-badge-deductible">IRS Deductible</span>`
      : `<span class="exp-badge-nondeductible">Non-Deductible</span>`;

    const hasReceipt = Boolean(exp.receiptUrl || exp.rawImageUrl || (exp.items && exp.items.length > 0));
    const receiptBtn = `<button type="button" class="${hasReceipt ? 'btn-primary' : 'btn-outline'} btn-small" onclick="window.openReceiptSlideById('${exp.id}')" style="padding: 4px 10px; font-size: 11px;">${hasReceipt ? 'Receipt' : 'Details'}</button>`;

    return `
      <div class="expense-card-v2" id="exp-card-${exp.id}">
        <div class="exp-card-top" onclick="window.openReceiptSlideById('${exp.id}')" style="cursor: pointer;">
          <div class="exp-card-vendor" style="display: flex; align-items: center; gap: 6px;">
            <span>${escapeHtml(exp.vendor)}</span>
            ${hasReceipt ? `<span style="font-size: 9px; padding: 1px 4px; border-radius: 2px; background: rgba(225, 29, 72, 0.12); color: var(--accent); border: 1px solid rgba(225, 29, 72, 0.25); text-transform: uppercase; font-weight: 700;">Receipt</span>` : ''}
          </div>
          <div class="exp-card-amount">$${exp.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
        </div>
        <div class="exp-card-meta">
          <span class="exp-card-date">${exp.date}</span>
          <span class="exp-card-cat-pill" style="border-color: ${exp.categoryColor}; color: ${exp.categoryColor};">${escapeHtml(exp.categoryShort)}</span>
          <span class="exp-card-irs-line">${escapeHtml(exp.irsLineInfo.number)}</span>
          ${deductBadge}
        </div>
        ${exp.notes ? `<div class="exp-card-notes">${escapeHtml(exp.notes)}</div>` : ''}
        <div class="exp-card-actions">
          ${receiptBtn}
          <button type="button" class="btn-outline btn-small" onclick="window.openAddExpenseModal('${exp.id}')" style="padding: 4px 10px; font-size: 11px;">Edit</button>
          <button type="button" class="btn-outline btn-small text-danger" onclick="window.deleteExpenseItem('${exp.id}')" style="padding: 4px 8px; font-size: 11px; border-color: rgba(239, 68, 68, 0.3);">Delete</button>
        </div>
      </div>
    `;
  }).join('');
}

/**
 * Renders desktop table rows
 */
function renderExpenseTableRows(expenses = []) {
  const tbody = document.getElementById('expense-docs-table-body');
  if (!tbody) return;

  if (expenses.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" class="table-empty-cell" style="text-align: center; padding: 36px 16px; color: var(--text-muted);">
          <div style="font-weight: 700; color: var(--text-main); font-size: 15px; margin-bottom: 6px;">No expenses recorded for this selection</div>
          <div style="font-size: 13px; margin-bottom: 16px;">Log your Zabiha meat orders, charcoal purchases, propane gas, and supplies.</div>
          <div style="display: flex; gap: 10px; justify-content: center;">
            <button type="button" class="btn-primary btn-sm" onclick="window.openAddExpenseModal()">+ Log New Expense</button>
            <button type="button" class="btn-outline btn-sm" onclick="window.loadSampleExpenses()">Load Sample Afghan Food COGS</button>
          </div>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = expenses.map(exp => {
    const deductBadge = exp.isDeductible
      ? `<span style="background: rgba(16, 185, 129, 0.12); color: #10B981; padding: 2px 6px; border-radius: 4px; font-size: 11px; font-weight: 700; text-transform: uppercase;">Yes (100%)</span>`
      : `<span style="background: rgba(113, 113, 122, 0.15); color: var(--text-muted); padding: 2px 6px; border-radius: 4px; font-size: 11px; font-weight: 700; text-transform: uppercase;">No</span>`;

    const hasReceipt = Boolean(exp.receiptUrl || exp.rawImageUrl || (exp.items && exp.items.length > 0));
    const receiptBtn = `<button type="button" class="${hasReceipt ? 'btn-primary' : 'btn-outline'} btn-small" onclick="window.openReceiptSlideById('${exp.id}')" style="margin-right: 4px; padding: 4px 10px; font-size: 11px;">${hasReceipt ? 'Receipt' : 'Details'}</button>`;

    return `
      <tr style="border-bottom: 1px solid var(--border-admin); transition: background-color 0.15s ease;">
        <td data-label="Date" style="padding: 12px 14px; font-family: monospace; font-size: 12px; color: var(--text-muted);">${exp.date}</td>
        <td data-label="Vendor" style="padding: 12px 14px; font-weight: 600; color: var(--text-main); cursor: pointer;" onclick="window.openReceiptSlideById('${exp.id}')">
          <div style="display: flex; align-items: center; gap: 6px;">
            <span>${escapeHtml(exp.vendor)}</span>
            ${hasReceipt ? `<span style="font-size: 10px; padding: 1px 5px; border-radius: 2px; background: rgba(225, 29, 72, 0.12); color: var(--accent); border: 1px solid rgba(225, 29, 72, 0.25); text-transform: uppercase; font-weight: 700;">Receipt</span>` : ''}
          </div>
          ${exp.notes ? `<div style="font-size: 11px; color: var(--text-muted); font-weight: normal; margin-top: 2px;">${escapeHtml(exp.notes)}</div>` : ''}
        </td>
        <td data-label="Category" style="padding: 12px 14px;">
          <span style="font-size: 11px; font-weight: 700; color: ${exp.categoryColor}; border: 1px solid ${exp.categoryColor}; padding: 2px 6px; border-radius: 4px; text-transform: uppercase;">
            ${escapeHtml(exp.categoryShort)}
          </span>
        </td>
        <td data-label="IRS Line" style="padding: 12px 14px; font-size: 12px; color: var(--text-main);">
          <span title="${escapeHtml(exp.irsLineInfo.title)}">${escapeHtml(exp.irsLineInfo.number)}</span>
        </td>
        <td data-label="Deductible" style="padding: 12px 14px;">${deductBadge}</td>
        <td data-label="Amount" style="padding: 12px 14px; text-align: right; font-weight: 700; font-family: monospace; font-size: 15px; color: var(--accent);">
          $${exp.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </td>
        <td data-label="Actions" style="padding: 12px 14px; text-align: right; white-space: nowrap;">
          ${receiptBtn}
          <button type="button" class="btn-outline btn-small" onclick="window.openAddExpenseModal('${exp.id}')" style="margin-right: 4px; padding: 4px 8px; font-size: 11px;">Edit</button>
          <button type="button" class="btn-outline btn-small text-danger" onclick="window.deleteExpenseItem('${exp.id}')" style="padding: 4px 6px; font-size: 11px; border-color: rgba(239,68,68,0.3);">Del</button>
        </td>
      </tr>
    `;
  }).join('');
}

/**
 * Modal handlers: Add / Edit Expense
 */
export function openAddExpenseModal(expenseId = null) {
  window.currentEditingExpenseId = expenseId;
  const modal = document.getElementById('expense-entry-modal');
  if (!modal) return;

  const titleEl = document.getElementById('exp-modal-title');
  const vendorInput = document.getElementById('exp-input-vendor');
  const dateInput = document.getElementById('exp-input-date');
  const amountInput = document.getElementById('exp-input-amount');
  const catSelect = document.getElementById('exp-input-category');
  const deductibleCheck = document.getElementById('exp-input-deductible');
  const notesInput = document.getElementById('exp-input-notes');

  const today = toLaDateKey(new Date());

  if (expenseId) {
    const existing = (window.allExpensesData || []).map(normalizeExpense).find(e => e.id === expenseId);
    if (existing) {
      if (titleEl) titleEl.textContent = 'Edit Business Expense';
      if (vendorInput) vendorInput.value = existing.vendor;
      if (dateInput) dateInput.value = existing.date;
      if (amountInput) amountInput.value = existing.amount;
      if (catSelect) catSelect.value = existing.category;
      if (deductibleCheck) deductibleCheck.checked = existing.isDeductible;
      if (notesInput) notesInput.value = existing.notes;
    }
  } else {
    if (titleEl) titleEl.textContent = 'Log Business Outlay / COGS';
    if (vendorInput) vendorInput.value = '';
    if (dateInput) dateInput.value = today;
    if (amountInput) amountInput.value = '';
    if (catSelect) catSelect.value = 'food_cogs';
    if (deductibleCheck) deductibleCheck.checked = true;
    if (notesInput) notesInput.value = '';
  }

  modal.style.display = 'flex';
  setTimeout(() => modal.classList.add('open'), 10);
  document.body.style.overflow = 'hidden';
}
window.openAddExpenseModal = openAddExpenseModal;

export function closeExpenseModal() {
  const modal = document.getElementById('expense-entry-modal');
  if (modal) {
    modal.classList.remove('open');
    setTimeout(() => { modal.style.display = 'none'; }, 200);
  }
  document.body.style.overflow = '';
  window.currentEditingExpenseId = null;
}
window.closeExpenseModal = closeExpenseModal;

export async function saveManualExpense(e) {
  if (e && e.preventDefault) e.preventDefault();

  const vendor = (document.getElementById('exp-input-vendor')?.value || '').trim();
  const date = document.getElementById('exp-input-date')?.value || toLaDateKey(new Date());
  const amountRaw = document.getElementById('exp-input-amount')?.value;
  const category = document.getElementById('exp-input-category')?.value || 'other';
  const isDeductible = document.getElementById('exp-input-deductible')?.checked ?? true;
  const notes = (document.getElementById('exp-input-notes')?.value || '').trim();

  const amount = parseFloat(amountRaw);
  if (!vendor) {
    alert('Please enter a vendor or payee name.');
    return;
  }
  if (isNaN(amount) || amount <= 0) {
    alert('Please enter a valid dollar amount.');
    return;
  }

  const categoryInfo = EXPENSE_CATEGORIES[category] || EXPENSE_CATEGORIES.other;
  const payload = {
    vendor,
    date,
    amount: Math.round(amount * 100) / 100,
    category,
    categoryLabel: categoryInfo.label,
    irsLine: categoryInfo.irsLine,
    isDeductible,
    notes,
    status: 'confirmed',
    updatedAt: serverTimestamp()
  };

  try {
    if (window.currentEditingExpenseId) {
      const expDocRef = doc(db, 'expenses', window.currentEditingExpenseId);
      await setDoc(expDocRef, payload, { merge: true });
      showToast('Expense updated successfully');
    } else {
      payload.createdAt = serverTimestamp();
      await addDoc(collection(db, 'expenses'), payload);
      showToast('Expense logged successfully');
    }

    closeExpenseModal();
    // Immediate local update if offline or waiting for snapshot
    const existingIdx = window.allExpensesData.findIndex(e => e.id === window.currentEditingExpenseId);
    if (existingIdx >= 0) {
      window.allExpensesData[existingIdx] = { ...window.allExpensesData[existingIdx], ...payload };
    } else {
      window.allExpensesData.unshift({ id: `exp_${Date.now()}`, ...payload });
    }
    filterExpensesV2();
  } catch (err) {
    console.error('Error saving manual expense:', err);
    alert('Failed to save expense: ' + err.message);
  }
}
window.saveManualExpense = saveManualExpense;

export async function deleteExpenseItem(expenseId) {
  if (!confirm('Are you sure you want to delete this expense record?')) return;

  try {
    await deleteDoc(doc(db, 'expenses', expenseId));
    showToast('Expense deleted');
    window.allExpensesData = window.allExpensesData.filter(e => e.id !== expenseId);
    filterExpensesV2();
  } catch (err) {
    console.error('Error deleting expense:', err);
    // Non-fatal fallback for mock items
    window.allExpensesData = window.allExpensesData.filter(e => e.id !== expenseId);
    filterExpensesV2();
    showToast('Expense removed');
  }
}
window.deleteExpenseItem = deleteExpenseItem;

export async function loadSampleExpenses() {
  if (!confirm('Load realistic Afghan food trailer sample expenses (Halal meat, propane, packaging, city permits)?')) return;

  const samples = generateSampleTrailerExpenses();
  try {
    for (const s of samples) {
      const { id, ...data } = s;
      await addDoc(collection(db, 'expenses'), {
        ...data,
        status: 'confirmed',
        createdAt: serverTimestamp()
      });
    }
    showToast('Sample trailer expenses loaded!');
  } catch (err) {
    console.warn('Sample load warning (using local preview):', err);
    window.allExpensesData = samples;
    filterExpensesV2();
    showToast('Sample expenses displayed in preview');
  }
}
window.loadSampleExpenses = loadSampleExpenses;

/**
 * IRS Schedule C Worksheet Modal Handlers
 */
export function openScheduleCWorksheet() {
  const modal = document.getElementById('schedule-c-modal');
  if (!modal) return;

  const periodSelect = document.getElementById('exp-period-filter');
  const currentYear = new Date().getFullYear();
  const report = calculateScheduleCReport(window.allExpensesData, currentYear);
  window.lastScheduleCReport = report;

  const tbody = document.getElementById('schedule-c-tbody');
  const totalDeductEl = document.getElementById('sched-c-total-deductions');
  const estSavingsEl = document.getElementById('sched-c-est-savings');

  if (totalDeductEl) totalDeductEl.textContent = `$${report.totalDeductions.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (estSavingsEl) estSavingsEl.textContent = `$${report.estimatedTaxSavings.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  if (tbody) {
    tbody.innerHTML = Object.values(report.lines).map(line => {
      return `
        <tr style="border-bottom: 1px solid var(--border-admin);">
          <td data-label="Line" style="padding: 10px 14px; font-weight: 700; color: var(--text-main); font-family: monospace;">${line.number}</td>
          <td data-label="Title" style="padding: 10px 14px;">
            <div style="font-weight: 600; color: var(--text-main);">${escapeHtml(line.title)}</div>
            <div style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">${escapeHtml(line.description)}</div>
          </td>
          <td data-label="Entries" style="padding: 10px 14px; text-align: center; color: var(--text-muted);">${line.count}</td>
          <td data-label="Deductible" style="padding: 10px 14px; text-align: right; font-weight: 700; font-family: monospace; color: #10B981;">
            $${line.total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </td>
        </tr>
      `;
    }).join('');
  }

  modal.style.display = 'flex';
  setTimeout(() => modal.classList.add('open'), 10);
  document.body.style.overflow = 'hidden';
}
window.openScheduleCWorksheet = openScheduleCWorksheet;

export function closeScheduleCModal() {
  const modal = document.getElementById('schedule-c-modal');
  if (modal) {
    modal.classList.remove('open');
    setTimeout(() => { modal.style.display = 'none'; }, 200);
  }
  document.body.style.overflow = '';
}
window.closeScheduleCModal = closeScheduleCModal;

export function printScheduleCWorksheet() {
  const report = window.lastScheduleCReport || calculateScheduleCReport(window.allExpensesData, new Date().getFullYear());
  const voucherHtml = generateScheduleCPrintableVoucher(report);
  const printWin = window.open('', '_blank', 'width=900,height=800');
  if (printWin) {
    printWin.document.write(voucherHtml);
    printWin.document.close();
    printWin.focus();
    setTimeout(() => {
      printWin.print();
    }, 300);
  }
}
window.printScheduleCWorksheet = printScheduleCWorksheet;

// ============================================================================
// 3. RECEIPT URL RESOLVER & FULL-SCREEN IMAGE MODAL
// ============================================================================

const receiptUrlCache = new Map();

/**
 * Resolves a raw receipt image path or URL into a viewable/downloadable URL
 */
export async function resolveReceiptImageUrl(receiptOrPath) {
  if (!receiptOrPath) return '';
  const path = typeof receiptOrPath === 'string'
    ? receiptOrPath
    : (receiptOrPath.receiptUrl || receiptOrPath.rawImageUrl || receiptOrPath.originalImageUrl || receiptOrPath.imageUrl || receiptOrPath.storagePath || '');

  if (!path) return '';

  // If already a web URL or data URL
  if (path.startsWith('http://') || path.startsWith('https://') || path.startsWith('blob:') || path.startsWith('data:')) {
    return path;
  }

  if (receiptUrlCache.has(path)) {
    return receiptUrlCache.get(path);
  }

  try {
    const storageRef = ref(storage, path);
    const downloadUrl = await getDownloadURL(storageRef);
    receiptUrlCache.set(path, downloadUrl);
    return downloadUrl;
  } catch (err) {
    console.warn('Could not resolve download URL via Storage SDK:', path, err);
    // Standard Firebase Storage public URL fallback
    const fallbackUrl = `https://firebasestorage.googleapis.com/v0/b/bigi-awasaana-7b3ce.firebasestorage.app/o/${encodeURIComponent(path)}?alt=media`;
    receiptUrlCache.set(path, fallbackUrl);
    return fallbackUrl;
  }
}
window.resolveReceiptImageUrl = resolveReceiptImageUrl;

// Modal zoom and rotation state
let modalZoomScale = 1;
let modalRotationDeg = 0;

export function openReceiptImageViewerModal(url, title = 'Receipt Image') {
  if (!url) return;
  const modal = document.getElementById('receipt-image-modal');
  const img = document.getElementById('receipt-modal-img');
  const titleEl = document.getElementById('receipt-modal-title');
  const openLink = document.getElementById('modal-open-link');

  if (!modal || !img) return;

  modalZoomScale = 1;
  modalRotationDeg = 0;
  img.style.transform = `scale(${modalZoomScale}) rotate(${modalRotationDeg}deg)`;
  img.src = url;

  if (titleEl) titleEl.textContent = title;
  if (openLink) {
    openLink.href = url;
    openLink.style.display = url.startsWith('http') ? 'inline-flex' : 'none';
  }

  modal.style.display = 'flex';
  setTimeout(() => modal.classList.add('open'), 10);
  document.body.style.overflow = 'hidden';
}
window.openReceiptImageViewerModal = openReceiptImageViewerModal;

export function closeReceiptImageModal() {
  const modal = document.getElementById('receipt-image-modal');
  if (modal) {
    modal.classList.remove('open');
    setTimeout(() => { modal.style.display = 'none'; }, 200);
  }
  document.body.style.overflow = '';
}
window.closeReceiptImageModal = closeReceiptImageModal;

window.openReceiptImageModal = async (urlOrPath, vendor = 'Receipt') => {
  if (!urlOrPath) return;
  const resolvedUrl = await resolveReceiptImageUrl(urlOrPath);
  openReceiptImageViewerModal(resolvedUrl, `${vendor} Receipt`);
};

// Wire up Receipt Image Modal zoom/rotate toolbar buttons
{
  const btnZoomIn = document.getElementById('modal-zoom-in');
  const btnZoomOut = document.getElementById('modal-zoom-out');
  const btnReset = document.getElementById('modal-zoom-reset');
  const btnRotate = document.getElementById('modal-rotate');
  const img = document.getElementById('receipt-modal-img');

  const updateTransform = () => {
    if (img) img.style.transform = `scale(${modalZoomScale}) rotate(${modalRotationDeg}deg)`;
  };

  if (btnZoomIn) {
    btnZoomIn.onclick = () => {
      modalZoomScale = Math.min(4, Math.round((modalZoomScale + 0.25) * 100) / 100);
      updateTransform();
    };
  }
  if (btnZoomOut) {
    btnZoomOut.onclick = () => {
      modalZoomScale = Math.max(0.4, Math.round((modalZoomScale - 0.25) * 100) / 100);
      updateTransform();
    };
  }
  if (btnReset) {
    btnReset.onclick = () => {
      modalZoomScale = 1;
      modalRotationDeg = 0;
      updateTransform();
    };
  }
  if (btnRotate) {
    btnRotate.onclick = () => {
      modalRotationDeg = (modalRotationDeg + 90) % 360;
      updateTransform();
    };
  }
}

// ============================================================================
// 4. RECEIPT DETAILS SLIDE-OVER DRAWER (VIEW, EDIT, AUDIT ITEMS & ATTACH)
// ============================================================================

window.activeSlideReceipt = null;
let slideZoomScale = 1;
let slideRotateDeg = 0;

export async function openReceiptSlideById(expenseId) {
  if (!expenseId) return;
  const list = window.allExpensesData || window.expenseDocsArray || [];
  const raw = list.find(e => e.id === expenseId);
  if (!raw) {
    showToast('Expense record not found.');
    return;
  }
  const normalized = normalizeExpense(raw);
  await openReceiptSlide(normalized);
}
window.openReceiptSlideById = openReceiptSlideById;

export async function openReceiptSlide(receipt) {
  if (!receipt) return;
  window.activeSlideReceipt = receipt;

  const slide = document.getElementById('receipt-slide-over');
  const backdrop = document.getElementById('receipt-slide-backdrop');
  if (!slide || !backdrop) return;

  const vendorEl = document.getElementById('slide-vendor');
  const dateEl = document.getElementById('slide-date');
  const totalEl = document.getElementById('slide-total');
  const editBtn = document.getElementById('slide-edit-btn');
  const saveBtn = document.getElementById('slide-save-btn');
  const deleteBtn = document.getElementById('slide-delete-btn');

  if (vendorEl) vendorEl.textContent = receipt.vendor || 'Unknown Vendor';
  if (dateEl) dateEl.textContent = receipt.date;
  if (totalEl) totalEl.textContent = `$${receipt.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  if (deleteBtn) {
    deleteBtn.onclick = () => {
      if (confirm(`Are you sure you want to delete the expense from ${receipt.vendor}?`)) {
        closeReceiptSlide();
        deleteExpenseItem(receipt.id);
      }
    };
  }

  let isEditMode = false;
  if (editBtn) {
    editBtn.style.display = 'inline-flex';
    editBtn.onclick = () => {
      isEditMode = true;
      editBtn.style.display = 'none';
      if (saveBtn) saveBtn.style.display = 'inline-flex';
      renderReceiptSlideContent(window.activeSlideReceipt, true);
    };
  }

  if (saveBtn) {
    saveBtn.style.display = 'none';
    saveBtn.onclick = async () => {
      await saveReceiptEdit(window.activeSlideReceipt.id);
    };
  }

  slide.classList.add('open');
  slide.style.visibility = 'visible';
  slide.style.pointerEvents = 'auto';
  slide.style.transform = 'translateX(0)';

  backdrop.classList.add('open');
  backdrop.style.opacity = '1';
  backdrop.style.pointerEvents = 'auto';
  document.body.style.overflow = 'hidden';

  await renderReceiptSlideContent(receipt, false);
}
window.openReceiptSlide = openReceiptSlide;

export async function renderReceiptSlideContent(receipt, editMode = false) {
  const content = document.getElementById('slide-content');
  if (!content) return;

  slideZoomScale = 1;
  slideRotateDeg = 0;

  const vendorEl = document.getElementById('slide-vendor');
  const dateEl = document.getElementById('slide-date');
  const totalEl = document.getElementById('slide-total');

  if (editMode) {
    if (vendorEl) {
      vendorEl.innerHTML = `<input type="text" id="slide-edit-vendor" class="crm-input" value="${escapeHtml(receipt.vendor || '')}" style="font-size: 15px; padding: 4px 8px; width: 100%;" placeholder="Vendor / Payee Name">`;
    }
    if (dateEl) {
      dateEl.innerHTML = `<input type="date" id="slide-edit-date" class="crm-input" value="${receipt.date}" style="font-size: 12px; padding: 4px 6px; margin-top: 4px;">`;
    }
  } else {
    if (vendorEl) vendorEl.textContent = receipt.vendor || 'Unknown Vendor';
    if (dateEl) dateEl.textContent = receipt.date;
    if (totalEl) totalEl.textContent = `$${receipt.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  // 1. Badges row
  let html = `
    <div style="display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 16px; align-items: center;">
      <span style="font-size: 11px; font-weight: 700; color: ${receipt.categoryColor}; border: 1px solid ${receipt.categoryColor}; padding: 2px 8px; border-radius: 4px; text-transform: uppercase;">
        ${escapeHtml(receipt.categoryLabel)}
      </span>
      <span style="font-size: 11px; font-weight: 600; background: var(--surface-admin); border: 1px solid var(--border-admin); color: var(--text-muted); padding: 2px 8px; border-radius: 4px;">
        ${escapeHtml(receipt.irsLineInfo.number)}: ${escapeHtml(receipt.irsLineInfo.title)}
      </span>
      <span style="font-size: 11px; font-weight: 700; background: ${receipt.isDeductible ? 'rgba(16, 185, 129, 0.12)' : 'rgba(113, 113, 122, 0.15)'}; color: ${receipt.isDeductible ? '#10B981' : 'var(--text-muted)'}; padding: 2px 8px; border-radius: 4px; text-transform: uppercase;">
        ${receipt.isDeductible ? '100% Tax Deductible' : 'Non-Deductible'}
      </span>
    </div>
  `;

  // 2. Receipt Visual Card (Image / PDF Viewer or Attachment Uploader)
  const resolvedImgUrl = await resolveReceiptImageUrl(receipt);
  if (resolvedImgUrl) {
    html += `
      <div class="slide-receipt-img-box" style="border: 1px solid var(--border-admin); border-radius: 4px; overflow: hidden; background: var(--surface-admin); margin-bottom: 20px;">
        <div style="padding: 8px 12px; border-bottom: 1px solid var(--border-admin); display: flex; justify-content: space-between; align-items: center; background: rgba(0,0,0,0.12);">
          <span style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted);">Receipt Image</span>
          <div style="display: flex; gap: 4px; align-items: center;">
            <button type="button" class="btn-outline btn-small" id="slide-zoom-in" title="Zoom In" style="padding: 2px 8px; font-size: 12px; min-height: 26px;">+</button>
            <button type="button" class="btn-outline btn-small" id="slide-zoom-out" title="Zoom Out" style="padding: 2px 8px; font-size: 12px; min-height: 26px;">-</button>
            <button type="button" class="btn-outline btn-small" id="slide-zoom-reset" title="Reset Zoom" style="padding: 2px 8px; font-size: 11px; min-height: 26px;">100%</button>
            <button type="button" class="btn-outline btn-small" id="slide-rotate" title="Rotate 90deg" style="padding: 2px 8px; font-size: 12px; min-height: 26px;">↻</button>
            <button type="button" class="btn-outline btn-small" onclick="window.openReceiptImageViewerModal('${escapeHtml(resolvedImgUrl)}', '${escapeHtml(receipt.vendor)}')" style="padding: 2px 8px; font-size: 11px; min-height: 26px;">Full View ↗</button>
          </div>
        </div>
        <div class="slide-receipt-viewport" id="slide-img-viewport" style="width: 100%; min-height: 240px; max-height: 380px; overflow: auto; display: flex; align-items: center; justify-content: center; background: #000; position: relative; padding: 12px; cursor: grab;" onclick="window.openReceiptImageViewerModal('${escapeHtml(resolvedImgUrl)}', '${escapeHtml(receipt.vendor)}')">
          <img id="slide-receipt-img" src="${escapeHtml(resolvedImgUrl)}" alt="Receipt Image" style="max-width: 100%; max-height: 100%; object-fit: contain; transition: transform 0.15s ease;" />
        </div>
      </div>
    `;
  } else {
    html += `
      <div style="border: 1px dashed var(--border-admin); border-radius: 4px; padding: 18px 16px; text-align: center; margin-bottom: 20px; background: var(--surface-admin);">
        <div style="font-size: 13px; font-weight: 600; color: var(--text-main); margin-bottom: 4px;">No receipt photo attached</div>
        <div style="font-size: 12px; color: var(--text-muted); margin-bottom: 12px;">Attach a photo or scan of this receipt for IRS audit proof.</div>
        <input type="file" id="slide-attach-file-input" accept="image/*,application/pdf" style="display: none;">
        <button type="button" class="btn-outline btn-small" onclick="document.getElementById('slide-attach-file-input').click()" style="padding: 6px 14px; font-size: 12px;">+ Attach Receipt Photo</button>
      </div>
    `;
  }

  // 3. Edit Mode category select & deductible checkbox
  if (editMode) {
    let catOpts = '';
    Object.keys(EXPENSE_CATEGORIES).forEach(k => {
      const c = EXPENSE_CATEGORIES[k];
      catOpts += `<option value="${k}" ${receipt.category === k ? 'selected' : ''}>${c.label}</option>`;
    });

    html += `
      <div style="background: var(--surface-admin); border: 1px solid var(--border-admin); padding: 12px; border-radius: 4px; margin-bottom: 16px; display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
        <div>
          <label class="crm-label" style="display: block; font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 600; margin-bottom: 4px;">Expense Category</label>
          <select id="slide-edit-category" class="crm-select" style="width: 100%; font-size: 12.5px; padding: 6px 8px;">
            ${catOpts}
          </select>
        </div>
        <div>
          <label class="crm-label" style="display: block; font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 600; margin-bottom: 4px;">Total Amount ($)</label>
          <input type="number" id="slide-edit-total" step="0.01" class="crm-input" value="${receipt.amount.toFixed(2)}" style="width: 100%; font-size: 14px; font-weight: 700; padding: 6px 8px;">
        </div>
      </div>
    `;
  }

  // 4. Parsed Line Items Table
  const items = receipt.items || [];
  html += `
    <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--border-admin); padding-bottom: 8px; margin-bottom: 12px;">
      <h4 style="margin: 0; font-size: 13.5px; font-weight: 700; color: var(--text-main); text-transform: uppercase; letter-spacing: 0.05em;">
        Itemized Receipt Lines (${items.length})
      </h4>
      ${editMode ? `<button type="button" class="btn-outline btn-small" id="slide-add-item-btn" style="padding: 2px 8px; font-size: 11px;">+ Add Line</button>` : ''}
    </div>
  `;

  if (items.length > 0 || editMode) {
    html += `
      <div class="crm-table-container" style="overflow-x: auto; width: 100%; -webkit-overflow-scrolling: touch; border: 1px solid var(--border-admin); border-radius: 4px; margin-bottom: 16px;">
        <table style="width: 100%; min-width: 320px; font-size: 12.5px; border-collapse: collapse;">
          <thead>
            <tr style="background: rgba(0,0,0,0.08); border-bottom: 1px solid var(--border-admin); color: var(--text-muted);">
              <th style="text-align: left; padding: 8px 10px;">Item</th>
              <th style="text-align: center; padding: 8px 6px; width: 44px;">Qty</th>
              <th style="text-align: right; padding: 8px 8px; width: 68px;">Unit</th>
              <th style="text-align: right; padding: 8px 10px; width: 74px;">Total</th>
              ${editMode ? `<th style="width: 32px; text-align: center; padding: 8px 4px;"></th>` : ''}
            </tr>
          </thead>
          <tbody id="slide-items-tbody">
    `;

    items.forEach((item, idx) => {
      const uPrice = parseFloat(item.unitPrice) || 0;
      const lTotal = parseFloat(item.lineTotal) || (parseFloat(item.quantity || 1) * uPrice);

      if (editMode) {
        let itemCatOpts = '';
        Object.keys(EXPENSE_CATEGORIES).forEach(k => {
          itemCatOpts += `<option value="${k}" ${item.category === k ? 'selected' : ''}>${EXPENSE_CATEGORIES[k].shortLabel}</option>`;
        });

        html += `
          <tr class="slide-edit-item-row" data-idx="${idx}" style="border-bottom: 1px solid var(--border-admin);">
            <td style="padding: 8px 6px 8px 10px;">
              <input type="text" class="crm-input slide-item-name" value="${escapeHtml(item.name || '')}" style="width: 100%; font-size: 12.5px; padding: 4px 6px;" placeholder="Item name">
              <select class="crm-select slide-item-cat" style="width: 100%; font-size: 11px; padding: 2px 4px; margin-top: 4px;">
                ${itemCatOpts}
              </select>
              <input type="hidden" class="slide-item-rawtext" value="${escapeHtml(item.rawText || '')}">
            </td>
            <td style="padding: 8px 4px; text-align: center;">
              <input type="number" step="any" class="crm-input slide-item-qty" value="${item.quantity || 1}" style="width: 44px; font-size: 12px; text-align: center; padding: 4px 2px;">
            </td>
            <td style="padding: 8px 4px; text-align: right;">
              <input type="number" step="0.01" class="crm-input slide-item-unit" value="${uPrice.toFixed(2)}" style="width: 64px; font-size: 12px; text-align: right; padding: 4px 2px;">
            </td>
            <td style="padding: 8px 6px; text-align: right;">
              <input type="number" step="0.01" class="crm-input slide-item-total" value="${lTotal.toFixed(2)}" style="width: 68px; font-size: 12px; text-align: right; padding: 4px 2px;">
            </td>
            <td style="padding: 8px 4px; text-align: center;">
              <button type="button" class="crm-btn-icon" onclick="this.closest('tr').remove()" style="color: #ef4444; width: 28px; height: 28px; display: inline-flex; align-items: center; justify-content: center;" aria-label="Remove item"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg></button>
            </td>
          </tr>
        `;
      } else {
        html += `
          <tr style="border-bottom: 1px solid var(--border-admin);">
            <td style="padding: 9px 10px;">
              <div style="font-weight: 600; color: var(--text-main);">${escapeHtml(item.name || 'Unnamed')}</div>
              ${item.rawText && item.rawText !== item.name ? `<div style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">Raw: ${escapeHtml(item.rawText)}</div>` : ''}
            </td>
            <td style="padding: 9px 6px; text-align: center; color: var(--text-main); font-family: monospace;">${item.quantity || 1}</td>
            <td style="padding: 9px 8px; text-align: right; color: var(--text-muted); font-family: monospace;">$${uPrice.toFixed(2)}</td>
            <td style="padding: 9px 10px; text-align: right; font-weight: 700; color: var(--text-main); font-family: monospace;">$${lTotal.toFixed(2)}</td>
          </tr>
        `;
      }
    });

    html += `</tbody></table></div>`;
  } else {
    html += `
      <div style="background: var(--surface-admin); border: 1px solid var(--border-admin); border-radius: 4px; padding: 14px; text-align: center; color: var(--text-muted); font-size: 12.5px; margin-bottom: 16px;">
        No line items extracted for this expense.
      </div>
    `;
  }

  // 5. Notes & Raw OCR Text section
  if (editMode) {
    html += `
      <div style="margin-bottom: 16px;">
        <label class="crm-label" style="display: block; font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 600; margin-bottom: 4px;">Notes / Item Details</label>
        <textarea id="slide-edit-notes" class="crm-input" rows="2" style="width: 100%; resize: vertical; font-size: 12.5px;">${escapeHtml(receipt.notes || '')}</textarea>
      </div>
    `;
  } else if (receipt.notes || receipt.rawOcrText) {
    html += `
      <div style="background: var(--surface-admin); border: 1px solid var(--border-admin); border-radius: 4px; padding: 12px 14px; margin-bottom: 16px;">
        <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); margin-bottom: 6px;">Notes &amp; OCR Audit</div>
        ${receipt.notes ? `<div style="font-size: 13px; color: var(--text-main); margin-bottom: 6px;">${escapeHtml(receipt.notes)}</div>` : ''}
        ${receipt.rawOcrText ? `<div style="font-size: 11px; color: var(--text-muted); font-family: monospace; white-space: pre-wrap; background: rgba(0,0,0,0.1); padding: 6px 8px; border-radius: 2px;">${escapeHtml(receipt.rawOcrText)}</div>` : ''}
      </div>
    `;
  }

  // 6. Transfer to Inventory action button
  if (items.length > 0 && !editMode) {
    html += `
      <div style="margin-top: 14px;">
        <button type="button" class="btn-outline" onclick="window.transferReceiptToInventory('${receipt.id}')" style="width: 100%; min-height: 40px; font-size: 13px; font-weight: 600; display: inline-flex; align-items: center; justify-content: center; gap: 8px;">
          <span>Transfer ${items.length} Item${items.length === 1 ? '' : 's'} to Trailer Inventory</span>
        </button>
      </div>
    `;
  }

  content.innerHTML = html;

  // Wire up slide drawer image controls
  const slideZoomIn = document.getElementById('slide-zoom-in');
  const slideZoomOut = document.getElementById('slide-zoom-out');
  const slideZoomReset = document.getElementById('slide-zoom-reset');
  const slideRotate = document.getElementById('slide-rotate');
  const slideImg = document.getElementById('slide-receipt-img');

  const updateSlideImgTransform = () => {
    if (slideImg) slideImg.style.transform = `scale(${slideZoomScale}) rotate(${slideRotateDeg}deg)`;
  };

  if (slideZoomIn) {
    slideZoomIn.onclick = (e) => {
      e.stopPropagation();
      slideZoomScale = Math.min(3, Math.round((slideZoomScale + 0.25) * 100) / 100);
      updateSlideImgTransform();
    };
  }
  if (slideZoomOut) {
    slideZoomOut.onclick = (e) => {
      e.stopPropagation();
      slideZoomScale = Math.max(0.5, Math.round((slideZoomScale - 0.25) * 100) / 100);
      updateSlideImgTransform();
    };
  }
  if (slideZoomReset) {
    slideZoomReset.onclick = (e) => {
      e.stopPropagation();
      slideZoomScale = 1;
      slideRotateDeg = 0;
      updateSlideImgTransform();
    };
  }
  if (slideRotate) {
    slideRotate.onclick = (e) => {
      e.stopPropagation();
      slideRotateDeg = (slideRotateDeg + 90) % 360;
      updateSlideImgTransform();
    };
  }

  // Wire up attach file input
  const attachInput = document.getElementById('slide-attach-file-input');
  if (attachInput) {
    attachInput.onchange = async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        showToast('Uploading receipt photo...');
        const path = `receipts/unsorted/${Date.now()}_attached.webp`;
        const storageReference = ref(storage, path);
        await uploadBytes(storageReference, file, { contentType: file.type || 'image/webp' });
        const downloadUrl = await getDownloadURL(storageReference);

        const updatePayload = {
          receiptUrl: downloadUrl,
          rawImageUrl: downloadUrl,
          storagePath: path,
          updatedAt: serverTimestamp()
        };

        await updateDoc(doc(db, 'expenses', receipt.id), updatePayload);
        Object.assign(receipt, updatePayload);
        const memIdx = (window.allExpensesData || []).findIndex(e => e.id === receipt.id);
        if (memIdx >= 0) Object.assign(window.allExpensesData[memIdx], updatePayload);

        showToast('Receipt photo attached!');
        renderReceiptSlideContent(receipt, false);
      } catch (err) {
        console.error('Error attaching receipt image:', err);
        alert('Failed to attach photo: ' + err.message);
      }
    };
  }

  // Wire up "+ Add Line" button in slide edit mode
  const addItemBtn = document.getElementById('slide-add-item-btn');
  if (addItemBtn) {
    addItemBtn.onclick = () => {
      const tbody = document.getElementById('slide-items-tbody');
      if (!tbody) return;
      const tr = document.createElement('tr');
      tr.className = 'slide-edit-item-row';
      tr.style.borderBottom = '1px solid var(--border-admin)';

      let itemCatOpts = '';
      Object.keys(EXPENSE_CATEGORIES).forEach(k => {
        itemCatOpts += `<option value="${k}">${EXPENSE_CATEGORIES[k].shortLabel}</option>`;
      });

      tr.innerHTML = `
        <td style="padding: 8px 6px 8px 10px;">
          <input type="text" class="crm-input slide-item-name" value="" style="width: 100%; font-size: 12.5px; padding: 4px 6px;" placeholder="Item name">
          <select class="crm-select slide-item-cat" style="width: 100%; font-size: 11px; padding: 2px 4px; margin-top: 4px;">
            ${itemCatOpts}
          </select>
          <input type="hidden" class="slide-item-rawtext" value="">
        </td>
        <td style="padding: 8px 4px; text-align: center;">
          <input type="number" step="any" class="crm-input slide-item-qty" value="1" style="width: 44px; font-size: 12px; text-align: center; padding: 4px 2px;">
        </td>
        <td style="padding: 8px 4px; text-align: right;">
          <input type="number" step="0.01" class="crm-input slide-item-unit" value="0.00" style="width: 64px; font-size: 12px; text-align: right; padding: 4px 2px;">
        </td>
        <td style="padding: 8px 6px; text-align: right;">
          <input type="number" step="0.01" class="crm-input slide-item-total" value="0.00" style="width: 68px; font-size: 12px; text-align: right; padding: 4px 2px;">
        </td>
        <td style="padding: 8px 4px; text-align: center;">
          <button type="button" class="crm-btn-icon" onclick="this.closest('tr').remove()" style="color: #ef4444; width: 28px; height: 28px; display: inline-flex; align-items: center; justify-content: center;"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg></button>
        </td>
      `;
      tbody.appendChild(tr);
    };
  }
}
window.renderReceiptSlideContent = renderReceiptSlideContent;

export async function saveReceiptEdit(receiptId) {
  try {
    const vendor = (document.getElementById('slide-edit-vendor')?.value || '').trim();
    const dateVal = document.getElementById('slide-edit-date')?.value;
    const totalVal = parseFloat(document.getElementById('slide-edit-total')?.value) || 0;
    const category = document.getElementById('slide-edit-category')?.value || 'food_cogs';
    const notes = (document.getElementById('slide-edit-notes')?.value || '').trim();

    if (!vendor) {
      alert('Please enter a vendor or payee name.');
      return;
    }

    const items = [];
    document.querySelectorAll('.slide-edit-item-row').forEach(row => {
      const name = (row.querySelector('.slide-item-name')?.value || '').trim();
      const rawText = row.querySelector('.slide-item-rawtext')?.value || name;
      const cat = row.querySelector('.slide-item-cat')?.value || category;
      const qty = parseFloat(row.querySelector('.slide-item-qty')?.value) || 1;
      const price = parseFloat(row.querySelector('.slide-item-unit')?.value) || 0;
      const lineTotal = parseFloat(row.querySelector('.slide-item-total')?.value) || (qty * price);

      if (name) {
        items.push({
          name,
          rawText,
          category: cat,
          quantity: qty,
          unitPrice: Math.round(price * 100) / 100,
          lineTotal: Math.round(lineTotal * 100) / 100
        });
      }
    });

    const categoryInfo = EXPENSE_CATEGORIES[category] || EXPENSE_CATEGORIES.other;
    const updatePayload = {
      vendor,
      category,
      categoryLabel: categoryInfo.label,
      irsLine: categoryInfo.irsLine,
      amount: totalVal,
      total: totalVal,
      items,
      notes,
      updatedAt: serverTimestamp()
    };
    if (dateVal) updatePayload.date = dateVal;

    await updateDoc(doc(db, 'expenses', receiptId), updatePayload);
    showToast('Receipt updated successfully.');

    // Update in-memory collections
    const updated = normalizeExpense({
      ...window.activeSlideReceipt,
      ...updatePayload
    });
    window.activeSlideReceipt = updated;

    const list = window.allExpensesData || [];
    const idx = list.findIndex(e => e.id === receiptId);
    if (idx >= 0) list[idx] = updated;

    filterExpensesV2();

    const editBtn = document.getElementById('slide-edit-btn');
    const saveBtn = document.getElementById('slide-save-btn');
    if (editBtn) editBtn.style.display = 'inline-flex';
    if (saveBtn) saveBtn.style.display = 'none';

    await renderReceiptSlideContent(updated, false);
  } catch (err) {
    console.error('Error saving receipt edit:', err);
    alert('Failed to save receipt: ' + err.message);
  }
}
window.saveReceiptEdit = saveReceiptEdit;

// Global slide drawer close helper
window.closeReceiptSlide = () => {
  const slide = document.getElementById('receipt-slide-over');
  const backdrop = document.getElementById('receipt-slide-backdrop');
  if (slide) {
    slide.classList.remove('open');
    slide.style.transform = 'translateX(100%)';
    slide.style.visibility = 'hidden';
    slide.style.pointerEvents = 'none';
  }
  if (backdrop) {
    backdrop.classList.remove('open');
    backdrop.style.opacity = '0';
    backdrop.style.pointerEvents = 'none';
  }
  document.body.style.overflow = '';
};

// ============================================================================
// 5. OCR RECEIPT UPLOAD & DRAFT AUDIT REVIEW ENGINE
// ============================================================================

{
  const cameraInput = document.getElementById("receipt-upload-input");
  const reviewSection = document.getElementById("review-section");
  const reviewTbody = document.getElementById("review-tbody");
  const confirmBtn = document.getElementById("confirm-expense-btn");
  const cancelBtn = document.getElementById("receipt-cancel-btn");
  const deleteBtn = document.getElementById("receipt-delete-btn");

  let reviewZoomScale = 1;
  let reviewRotateDeg = 0;

  // Safe client compression: handles images cleanly and does NOT hang on PDFs or invalid files
  const localCompressImage = (file, maxWidth = 2400, quality = 0.88) => {
    return new Promise((resolve) => {
      if (!file || !file.type || !file.type.startsWith('image/')) {
        // PDF or non-image: resolve with original file directly
        return resolve(file);
      }

      const reader = new FileReader();
      reader.onerror = () => resolve(file);
      reader.onload = (e) => {
        const img = new Image();
        img.onerror = () => resolve(file);
        img.onload = () => {
          try {
            const canvas = document.createElement('canvas');
            let w = img.width, h = img.height;
            if (w > maxWidth) {
              h = Math.round((h * maxWidth) / w);
              w = maxWidth;
            }
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, w, h);
            canvas.toBlob((blob) => {
              resolve(blob || file);
            }, 'image/webp', quality);
          } catch (canvasErr) {
            console.warn('Canvas compression error, using original file:', canvasErr);
            resolve(file);
          }
        };
        img.src = e.target.result;
      };
      reader.readAsDataURL(file);
    });
  };

  if (cameraInput) {
    let currentExpenseId = null;
    let currentItems = [];
    let currentStoragePath = null;
    let currentImageUrl = null;
    let isProcessingBatch = false;

    window.openDraftReview = async (id) => {
      const draftData = window[`draft_data_${id}`];
      if (!draftData) return;

      currentExpenseId = draftData.id;
      currentItems = draftData.items || [];
      currentStoragePath = draftData.storagePath || draftData.rawImageUrl || draftData._storagePath;
      currentImageUrl = draftData.downloadUrl || draftData.rawImageUrl || currentStoragePath;

      await renderReview(draftData);

      if (reviewSection) {
        reviewSection.style.display = 'flex';
        setTimeout(() => reviewSection.classList.add('open'), 10);
        document.body.style.overflow = 'hidden';
      }
    };

    const handleFilesSelected = async (files) => {
      if (!files || files.length === 0) return;
      if (isProcessingBatch) {
        alert("Already processing receipt uploads. Please wait.");
        return;
      }
      isProcessingBatch = true;

      const uploadProgress = document.getElementById('expense-upload-progress');
      const uploadText = document.getElementById('expense-upload-text');
      if (uploadProgress) {
        uploadProgress.style.display = 'block';
        uploadProgress.classList.add('uploading-pulse');
      }

      let successCount = 0;
      let duplicateCount = 0;
      const filesArray = Array.from(files);
      const originalFileCount = filesArray.length;

      for (let i = 0; i < originalFileCount; i++) {
        const file = filesArray[i];
        if (!file) continue;

        if (uploadText) {
          uploadText.innerHTML = `<div class="loading-spinner"></div>Preparing receipt ${i + 1} of ${originalFileCount}...`;
        }

        try {
          const compressed = await localCompressImage(file);
          if (uploadText) {
            uploadText.innerHTML = `<div class="loading-spinner"></div>Uploading receipt ${i + 1} of ${originalFileCount}...`;
          }

          const timestamp = Date.now() + i;
          const extension = file.type === 'application/pdf' ? 'pdf' : 'webp';
          const contentType = file.type === 'application/pdf' ? 'application/pdf' : 'image/webp';
          const path = `receipts/unsorted/${timestamp}_receipt.${extension}`;
          const storageReference = ref(storage, path);

          await uploadBytes(storageReference, compressed, { contentType });

          let downloadUrl = '';
          try {
            downloadUrl = await getDownloadURL(storageReference);
            receiptUrlCache.set(path, downloadUrl);
          } catch (e) {
            console.warn('Could not get download URL:', e);
          }

          if (uploadText) {
            uploadText.innerHTML = `<div class="loading-spinner"></div>AI Extracting receipt text &amp; items with Gemini...`;
          }

          const functions = getFunctions(app);
          const parseReceipt = httpsCallable(functions, 'parseReceipt');
          const result = await parseReceipt({ storagePath: path });

          if (result.data && result.data.duplicate) {
            duplicateCount++;
            try { await deleteObject(storageReference); } catch (e) {}
            const dupModal = document.getElementById('duplicate-warning-modal');
            if (dupModal) {
              const vendorEl = document.getElementById('dup-modal-vendor');
              const totalEl = document.getElementById('dup-modal-total');
              if (vendorEl) vendorEl.textContent = result.data.vendor || 'Unknown Vendor';
              if (totalEl) totalEl.textContent = result.data.total != null ? '$' + parseFloat(result.data.total).toFixed(2) : '---';
              dupModal.style.display = 'flex';
              setTimeout(() => dupModal.classList.add('open'), 10);
            } else {
              showToast(`Duplicate receipt detected for ${result.data.vendor}`);
            }
          } else if (result.data) {
            successCount++;
            result.data.downloadUrl = downloadUrl;
            result.data.rawImageUrl = downloadUrl || path;
            result.data.storagePath = path;

            if (originalFileCount === 1 && result.data.id) {
              window[`draft_data_${result.data.id}`] = result.data;
              window.openDraftReview(result.data.id);
            }
          }
        } catch (err) {
          console.error('Error processing receipt file', i, err);
          showToast('Failed to process receipt: ' + err.message);
        }
      }

      isProcessingBatch = false;
      if (uploadProgress) {
        uploadProgress.style.display = 'none';
        uploadProgress.classList.remove('uploading-pulse');
      }

      if (duplicateCount > 0) {
        showToast(`Rejected ${duplicateCount} duplicate receipt(s)`);
      }
      if (successCount > 0) {
        showToast(`Processed ${successCount} receipt(s)!`);
        initExpensesV2();
      }
      cameraInput.value = "";
    };

    cameraInput.addEventListener("change", (e) => {
      handleFilesSelected(e.target.files);
    });

    const updateReviewGrandTotal = () => {
      const grandTotalEl = document.getElementById('review-grand-total');
      if (!grandTotalEl) return;
      let sum = 0;
      currentItems.forEach(item => {
        sum += (parseFloat(item.lineTotal) || (parseFloat(item.quantity) * parseFloat(item.unitPrice)) || 0);
      });
      grandTotalEl.textContent = `$${sum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    };

    const renderReview = async (data) => {
      reviewZoomScale = 1;
      reviewRotateDeg = 0;

      // 1. Populate visual receipt image on the left
      const imgEl = document.getElementById('review-receipt-img');
      const placeholderEl = document.getElementById('review-receipt-placeholder');
      const openLink = document.getElementById('review-image-open-link');

      const resolvedUrl = await resolveReceiptImageUrl(data.downloadUrl || data.rawImageUrl || data.storagePath || currentImageUrl);
      if (resolvedUrl && imgEl) {
        imgEl.src = resolvedUrl;
        imgEl.style.display = 'block';
        imgEl.style.transform = `scale(${reviewZoomScale}) rotate(${reviewRotateDeg}deg)`;
        if (placeholderEl) placeholderEl.style.display = 'none';
        if (openLink) {
          openLink.href = resolvedUrl;
          openLink.style.display = 'inline-flex';
        }
      } else if (imgEl) {
        imgEl.style.display = 'none';
        if (placeholderEl) placeholderEl.style.display = 'block';
        if (openLink) openLink.style.display = 'none';
      }

      // 2. Populate vendor, date, category fields on the right
      const vendorInput = document.getElementById('review-input-vendor');
      const dateInput = document.getElementById('review-input-date');
      const catSelect = document.getElementById('review-input-category');

      if (vendorInput) vendorInput.value = data.vendor || '';
      if (dateInput) {
        const rawDate = data.purchaseDate || data.date;
        if (rawDate && String(rawDate).includes('-')) {
          dateInput.value = rawDate;
        } else {
          dateInput.value = toLaDateKey(new Date());
        }
      }

      const initialCat = data.category || CATEGORY_MAP[String(data.category || '').toLowerCase()] || 'food_cogs';
      if (catSelect) {
        catSelect.value = EXPENSE_CATEGORIES[initialCat] ? initialCat : 'food_cogs';
      }

      // 3. Render table of items
      if (!reviewTbody) return;
      reviewTbody.innerHTML = "";

      currentItems.forEach((item, idx) => {
        let catOptions = '';
        Object.keys(EXPENSE_CATEGORIES).forEach(k => {
          const isSel = (item.category === k) || (!item.category && k === catSelect?.value);
          catOptions += `<option value="${k}" ${isSel ? "selected" : ""}>${EXPENSE_CATEGORIES[k].shortLabel}</option>`;
        });

        const q = item.quantity != null ? item.quantity : 1;
        const up = item.unitPrice != null ? item.unitPrice : 0;
        const lt = item.lineTotal != null ? item.lineTotal : (q * up);

        const tr = document.createElement("tr");
        tr.style.borderBottom = '1px solid var(--border-admin)';
        tr.innerHTML = `
          <td style="padding: 6px 8px;">
            <input type="text" value="${escapeHtml(item.name || '')}" data-idx="${idx}" data-field="name" class="crm-input" style="width: 100%; padding: 5px 8px; font-size: 13px;" placeholder="Item name" />
            ${item.rawText && item.rawText !== item.name ? `<div style="font-size: 10.5px; color: var(--text-muted); margin-top: 2px;">Raw: ${escapeHtml(item.rawText)}</div>` : ''}
          </td>
          <td style="padding: 6px 6px;">
            <select data-idx="${idx}" data-field="category" class="crm-select" style="width: 100%; padding: 5px 6px; font-size: 11.5px;">
              ${catOptions}
            </select>
          </td>
          <td style="padding: 6px 4px; text-align: center;">
            <input type="number" step="any" value="${q}" data-idx="${idx}" data-field="quantity" class="crm-input" style="width: 48px; padding: 5px 2px; font-size: 13px; text-align: center;" />
          </td>
          <td style="padding: 6px 4px; text-align: right;">
            <input type="number" step="0.01" value="${parseFloat(up).toFixed(2)}" data-idx="${idx}" data-field="unitPrice" class="crm-input" style="width: 66px; padding: 5px 2px; font-size: 13px; text-align: right;" />
          </td>
          <td style="padding: 6px 8px; text-align: right; font-weight: 700; font-family: monospace; font-size: 13px;">
            $<input type="number" step="0.01" value="${parseFloat(lt).toFixed(2)}" data-idx="${idx}" data-field="lineTotal" class="crm-input" style="width: 68px; padding: 5px 2px; font-size: 13px; text-align: right; font-weight: 700;" />
          </td>
          <td style="padding: 6px 4px; text-align: center;">
            <button type="button" class="crm-btn-icon" data-remove-idx="${idx}" style="color: #ef4444; width: 28px; height: 28px; display: inline-flex; align-items: center; justify-content: center;" title="Remove Line"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg></button>
          </td>
        `;
        reviewTbody.appendChild(tr);
      });

      // Bind input events to update line totals & grand total
      reviewTbody.querySelectorAll("input, select").forEach((input) => {
        input.addEventListener("input", (e) => {
          const idx = parseInt(e.target.getAttribute("data-idx"), 10);
          const field = e.target.getAttribute("data-field");
          if (isNaN(idx) || !currentItems[idx]) return;

          if (field === "quantity" || field === "unitPrice") {
            currentItems[idx][field] = parseFloat(e.target.value) || 0;
            currentItems[idx].lineTotal = Math.round(currentItems[idx].quantity * currentItems[idx].unitPrice * 100) / 100;
            const ltInput = reviewTbody.querySelector(`input[data-idx="${idx}"][data-field="lineTotal"]`);
            if (ltInput) ltInput.value = currentItems[idx].lineTotal.toFixed(2);
          } else if (field === "lineTotal") {
            currentItems[idx].lineTotal = parseFloat(e.target.value) || 0;
          } else {
            currentItems[idx][field] = e.target.value;
          }
          updateReviewGrandTotal();
        });
      });

      // Bind remove buttons
      reviewTbody.querySelectorAll("button[data-remove-idx]").forEach(btn => {
        btn.addEventListener("click", (e) => {
          const idx = parseInt(e.currentTarget.getAttribute("data-remove-idx"), 10);
          if (!isNaN(idx)) {
            currentItems.splice(idx, 1);
            renderReview(data);
          }
        });
      });

      updateReviewGrandTotal();
    };

    // Bind Add Line Item button in review modal
    const addLineBtn = document.getElementById('btn-review-add-item');
    if (addLineBtn) {
      addLineBtn.onclick = () => {
        const defaultCat = document.getElementById('review-input-category')?.value || 'food_cogs';
        currentItems.push({
          name: '',
          rawText: '',
          category: defaultCat,
          quantity: 1,
          unitPrice: 0,
          lineTotal: 0
        });
        const activeDraft = window[`draft_data_${currentExpenseId}`] || {};
        renderReview(activeDraft);
      };
    }

    // Bind review image zoom/rotate buttons
    const reviewZoomIn = document.getElementById('btn-review-zoom-in');
    const reviewZoomOut = document.getElementById('btn-review-zoom-out');
    const reviewZoomReset = document.getElementById('btn-review-zoom-reset');
    const reviewRotate = document.getElementById('btn-review-rotate');
    const reviewImg = document.getElementById('review-receipt-img');

    const updateReviewTransform = () => {
      if (reviewImg) reviewImg.style.transform = `scale(${reviewZoomScale}) rotate(${reviewRotateDeg}deg)`;
    };

    if (reviewZoomIn) {
      reviewZoomIn.onclick = () => {
        reviewZoomScale = Math.min(4, Math.round((reviewZoomScale + 0.25) * 100) / 100);
        updateReviewTransform();
      };
    }
    if (reviewZoomOut) {
      reviewZoomOut.onclick = () => {
        reviewZoomScale = Math.max(0.4, Math.round((reviewZoomScale - 0.25) * 100) / 100);
        updateReviewTransform();
      };
    }
    if (reviewZoomReset) {
      reviewZoomReset.onclick = () => {
        reviewZoomScale = 1;
        reviewRotateDeg = 0;
        updateReviewTransform();
      };
    }
    if (reviewRotate) {
      reviewRotate.onclick = () => {
        reviewRotateDeg = (reviewRotateDeg + 90) % 360;
        updateReviewTransform();
      };
    }

    const closeAndDiscardDraft = async () => {
      if (currentExpenseId) {
        try {
          await deleteDoc(doc(db, "expenses", currentExpenseId));
        } catch (e) {}
      }
      if (currentStoragePath) {
        try {
          const storageReference = ref(storage, currentStoragePath);
          await deleteObject(storageReference);
        } catch (e) {}
      }
      if (reviewSection) {
        reviewSection.classList.remove('open');
        setTimeout(() => { reviewSection.style.display = 'none'; }, 200);
      }
      document.body.style.overflow = '';
      currentExpenseId = null;
      currentItems = [];
      currentStoragePath = null;
    };

    if (deleteBtn) deleteBtn.addEventListener("click", closeAndDiscardDraft);
    if (cancelBtn) {
      cancelBtn.addEventListener("click", () => {
        if (reviewSection) {
          reviewSection.classList.remove('open');
          setTimeout(() => { reviewSection.style.display = 'none'; }, 200);
        }
        document.body.style.overflow = '';
      });
    }

    // Confirm & Save Expense (explicit user action, no countdown rushing the user!)
    if (confirmBtn) {
      confirmBtn.addEventListener("click", async () => {
        if (!currentExpenseId) return;
        confirmBtn.disabled = true;
        confirmBtn.textContent = "Saving...";

        try {
          const vendor = (document.getElementById('review-input-vendor')?.value || '').trim() || 'Unknown Vendor';
          const date = document.getElementById('review-input-date')?.value || toLaDateKey(new Date());
          const category = document.getElementById('review-input-category')?.value || 'food_cogs';
          const isDeductible = document.getElementById('review-input-deductible')?.checked ?? true;

          const newTotal = currentItems.reduce((sum, item) => sum + (parseFloat(item.lineTotal) || (parseFloat(item.quantity) * parseFloat(item.unitPrice)) || 0), 0);
          const grandTotalEl = document.getElementById('review-grand-total');
          const parsedReviewTotal = parseFloat(grandTotalEl?.textContent?.replace(/[^0-9.-]+/g, '')) || 0;
          const finalAmount = newTotal > 0 ? newTotal : parsedReviewTotal;

          const categoryInfo = EXPENSE_CATEGORIES[category] || EXPENSE_CATEGORIES.other;

          const savePayload = {
            vendor,
            date,
            category,
            categoryLabel: categoryInfo.label,
            irsLine: categoryInfo.irsLine,
            items: currentItems,
            total: finalAmount,
            amount: finalAmount,
            isDeductible,
            status: "confirmed",
            confirmedAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          };

          if (currentImageUrl) {
            savePayload.receiptUrl = currentImageUrl;
            savePayload.rawImageUrl = currentImageUrl;
          }
          if (currentStoragePath) {
            savePayload.storagePath = currentStoragePath;
          }

          await updateDoc(doc(db, "expenses", currentExpenseId), savePayload);

          showToast("Receipt confirmed and added to Expenses!");
          if (reviewSection) {
            reviewSection.classList.remove('open');
            setTimeout(() => { reviewSection.style.display = 'none'; }, 200);
          }
          document.body.style.overflow = '';
          currentExpenseId = null;
          currentItems = [];
          currentStoragePath = null;
          initExpensesV2();
        } catch (err) {
          console.error('Error confirming receipt:', err);
          showToast("Error saving: " + err.message);
        } finally {
          confirmBtn.disabled = false;
          confirmBtn.textContent = "Confirm & Save Expense";
        }
      });
    }
  }
}

// ============================================================================
// 6. INVENTORY TRANSFER HELPER (SYNC RAW FOOD COGS TO INVENTORY)
// ============================================================================

export async function processItemTransfer(item, expenseDate = new Date()) {
  if (!item || !item.name) return 0;
  const docId = item.name.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!docId) return 0;

  const docRef = doc(db, 'inventory', docId);
  const docSnap = await getDoc(docRef);

  const qty = parseFloat(item.quantity) || 1;
  const uPrice = parseFloat(item.unitPrice) || 0;
  const dateBought = (expenseDate instanceof Date)
    ? expenseDate.toISOString().split('T')[0]
    : new Date().toISOString().split('T')[0];
  const priceEntry = { date: expenseDate, price: uPrice };
  const category = item.category || 'food_cogs';

  if (docSnap.exists()) {
    const existing = docSnap.data();
    const newStock = (parseFloat(existing.stockQuantity) || 0) + qty;
    const newHistory = existing.priceHistory || [];
    newHistory.push(priceEntry);

    await updateDoc(docRef, {
      stockQuantity: newStock,
      lastPrice: uPrice,
      dateBought: dateBought,
      priceHistory: newHistory,
      updatedAt: serverTimestamp()
    });
  } else {
    await setDoc(docRef, {
      name: item.name,
      category: category,
      stockQuantity: qty,
      piecesPerBox: 1,
      dateBought: dateBought,
      lastPrice: uPrice,
      priceHistory: [priceEntry],
      updatedAt: serverTimestamp()
    });
  }
  return 1;
}

export async function transferReceiptToInventory(receiptId) {
  const list = window.allExpensesData || window.expenseDocsArray || [];
  const receipt = list.find(d => d.id === receiptId);
  if (!receipt || !receipt.items || receipt.items.length === 0) {
    showToast("No parsed line items found on this receipt.");
    return;
  }

  if (!confirm(`Transfer ${receipt.items.length} line items from ${receipt.vendor} into trailer inventory?`)) return;

  try {
    showToast("Transferring items to inventory...");
    let successCount = 0;
    const expenseDate = receipt._dateObj || new Date();
    for (const item of receipt.items) {
      successCount += await processItemTransfer(item, expenseDate);
    }
    showToast(`Successfully transferred ${successCount} item(s) to inventory!`);
  } catch (e) {
    console.error("Error transferring receipt to inventory:", e);
    alert("Error transferring receipt items to inventory: " + e.message);
  }
}
window.transferReceiptToInventory = transferReceiptToInventory;
