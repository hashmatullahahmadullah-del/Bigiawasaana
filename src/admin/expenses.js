import { showToast } from './orders.js';
import { escapeHtml } from './shared.js';
import { app, db } from '../firebase.js';
import { storage } from '../storage.js';
import { collection, query, orderBy, onSnapshot, doc, updateDoc, getDoc, setDoc, deleteDoc, serverTimestamp, limit, addDoc } from 'firebase/firestore';
import { ref, uploadBytes, deleteObject } from 'firebase/storage';
import { getFunctions, httpsCallable } from 'firebase/functions';
import Chart from 'chart.js/auto';
import { iconCheckCircle, iconAlertTriangle } from '../icons.js';
import {
  EXPENSE_CATEGORIES,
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

  const aq = query(collection(db, 'page_views'), orderBy('timestamp', 'desc'), limit(5000));
  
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
              font: { family: "'Outfit', sans-serif", size: isMobile ? 10 : 12 },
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
              font: { family: "'Outfit', sans-serif", size: isMobile ? 10 : 12 },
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
        <td data-label="Views" style="padding: 12px 16px; text-align: right; color: var(--accent); font-weight: 700; font-family: 'Barlow Condensed', sans-serif; font-size: 16px; white-space: nowrap;">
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
        <td data-label="Visits" style="padding: 12px 16px; text-align: right; color: var(--accent); font-weight: 700; font-family: 'Barlow Condensed', sans-serif; font-size: 16px; white-space: nowrap;">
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

    const receiptBtn = exp.receiptUrl
      ? `<button type="button" class="btn-outline btn-small" onclick="window.openReceiptImageModal('${escapeHtml(exp.receiptUrl)}', '${escapeHtml(exp.vendor)}')" style="padding: 4px 8px; font-size: 11px;">Receipt</button>`
      : '';

    return `
      <div class="expense-card-v2" id="exp-card-${exp.id}">
        <div class="exp-card-top">
          <div class="exp-card-vendor">${escapeHtml(exp.vendor)}</div>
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

    return `
      <tr style="border-bottom: 1px solid var(--border-admin);">
        <td data-label="Date" style="padding: 12px 14px; font-family: monospace; font-size: 12px; color: var(--text-muted);">${exp.date}</td>
        <td data-label="Vendor" style="padding: 12px 14px; font-weight: 600; color: var(--text-main);">
          <div>${escapeHtml(exp.vendor)}</div>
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

  const today = new Date().toISOString().split('T')[0];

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
  const date = document.getElementById('exp-input-date')?.value || new Date().toISOString().split('T')[0];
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

window.openReceiptImageModal = (url, vendor) => {
  if (!url) return;
  const win = window.open(url, '_blank');
  if (win) win.focus();
};


// ============================================================================
// 3. OCR RECEIPT UPLOAD ENGINE (AI PARSING VIA GEMINI & STORAGE)
// ============================================================================

{
  const cameraInput = document.getElementById("receipt-upload-input");
  const statusEl = document.getElementById("expense-upload-text") || { textContent: "" };
  const reviewSection = document.getElementById("review-section");
  const reviewMeta = document.getElementById("review-meta");
  const reviewTbody = document.getElementById("review-tbody");
  const confirmBtn = document.getElementById("confirm-expense-btn");
  const receiptActions = document.getElementById("receipt-actions");
  const retakeBtn = document.getElementById("receipt-retake-btn");
  const deleteBtn = document.getElementById("receipt-delete-btn");

  const localCompressImage = (file, maxWidth = 1600, quality = 0.7) => {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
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
            resolve(blob);
          }, 'image/webp', quality);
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
    let isProcessingBatch = false;
    let autoSaveInterval = null;
    let autoSaveCountdown = 10;
    
    window.openDraftReview = (id, autoSave = false) => {
      const draftData = window[`draft_data_${id}`];
      if (draftData) {
        currentExpenseId = draftData.id;
        currentItems = draftData.items || [];
        currentStoragePath = draftData.rawImageUrl || draftData._storagePath;
        renderReview(draftData);
        if (statusEl) statusEl.textContent = `Draft opened for review.`;
        if (receiptActions) receiptActions.style.display = "flex";
        if (reviewSection) {
          reviewSection.style.display = 'flex';
          setTimeout(() => reviewSection.classList.add('open'), 10);
        }
        
        if (autoSave) {
          if (autoSaveInterval) clearInterval(autoSaveInterval);
          autoSaveCountdown = 10;
          if (confirmBtn) confirmBtn.textContent = `Confirm & Save Expense (${autoSaveCountdown}s)`;
          autoSaveInterval = setInterval(() => {
            autoSaveCountdown--;
            if (autoSaveCountdown > 0) {
              if (confirmBtn) confirmBtn.textContent = `Confirm & Save Expense (${autoSaveCountdown}s)`;
            } else {
              clearInterval(autoSaveInterval);
              if (confirmBtn) {
                confirmBtn.textContent = `Confirm & Save Expense`;
                confirmBtn.click();
              }
            }
          }, 1000);
        } else {
          if (autoSaveInterval) clearInterval(autoSaveInterval);
          if (confirmBtn) confirmBtn.textContent = `Confirm & Save Expense`;
        }
      }
    };

    const handleFilesSelected = async (files) => {
      if (!files || files.length === 0) return;
      if (isProcessingBatch) {
        alert("Already processing a batch. Please wait.");
        return;
      }
      isProcessingBatch = true;
      
      const uploadProgress = document.getElementById('expense-upload-progress');
      const uploadText = document.getElementById('expense-upload-text');
      if (uploadProgress) {
        uploadProgress.style.display = 'block';
        uploadProgress.classList.add('uploading-pulse');
      }
      
      if (receiptActions) receiptActions.style.display = "none";
      if (reviewSection) {
        reviewSection.classList.remove('open');
        setTimeout(() => { reviewSection.style.display = 'none'; }, 300);
      }

      let successCount = 0;
      let duplicateCount = 0;
      const filesArray = Array.from(files);
      const originalFileCount = filesArray.length;
        
      for (let i = 0; i < originalFileCount; i++) {
        const file = filesArray[i];
        if (!file) continue;
        if (uploadText) uploadText.innerHTML = `<div class="loading-spinner"></div>Compressing receipt ${i + 1} of ${originalFileCount}...`;
        try {
          const compressed = await localCompressImage(file);
          if (uploadText) uploadText.innerHTML = `<div class="loading-spinner"></div>Uploading receipt ${i + 1} of ${originalFileCount}...`;
          const timestamp = Date.now() + i;
          const path = `receipts/unsorted/${timestamp}_receipt.webp`;
          const storageReference = ref(storage, path);
          await uploadBytes(storageReference, compressed, { contentType: 'image/webp' });
          
          if (uploadText) uploadText.innerHTML = `<div class="loading-spinner"></div>AI Analyzing receipt ${i + 1} of ${originalFileCount}...`;
          const functions = getFunctions(app);
          const parseReceipt = httpsCallable(functions, 'parseReceipt');
          const result = await parseReceipt({ storagePath: path });
          
          if (result.data && result.data.duplicate) {
            duplicateCount++;
            try { await deleteObject(storageReference); } catch(e) {}
            const dupModal = document.getElementById('duplicate-warning-modal');
            if (dupModal) {
              document.getElementById('dup-modal-vendor').textContent = result.data.vendor || 'Unknown Vendor';
              document.getElementById('dup-modal-total').textContent = result.data.total != null ? '$' + parseFloat(result.data.total).toFixed(2) : '---';
              dupModal.style.display = 'flex';
              setTimeout(() => dupModal.classList.add('open'), 10);
            } else {
              showToast(`Duplicate receipt rejected for ${result.data.vendor}`);
            }
          } else if (result.data) {
            successCount++;
            if (originalFileCount === 1 && result.data.id) {
              window[`draft_data_${result.data.id}`] = result.data;
              window.openDraftReview(result.data.id, true);
            }
          }
        } catch (err) {
          console.error('Error processing receipt file', i, err);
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

    const renderReview = (data) => {
      if (!reviewMeta || !reviewTbody) return;
      reviewMeta.innerHTML = `<strong>Vendor:</strong> ${escapeHtml(data.vendor || "Unknown")}&nbsp;&nbsp;|&nbsp;&nbsp;<strong>Total:</strong> $${data.total != null ? parseFloat(data.total).toFixed(2) : "0.00"}&nbsp;&nbsp;|&nbsp;&nbsp;<strong>Date:</strong> ${data.purchaseDate || "Unknown"}`;
      
      const categories = [
        { id: "food_cogs", label: "Food & Halal Meat (COGS)" },
        { id: "propane_utilities", label: "Propane & Utilities" },
        { id: "packaging_supplies", label: "Packaging & Disposables" },
        { id: "equipment_repairs", label: "Equipment & Repairs" },
        { id: "permits_licenses", label: "Permits & Licenses" },
        { id: "other", label: "Other Business Expense" }
      ];

      reviewTbody.innerHTML = "";
      currentItems.forEach((item, idx) => {
        let catOptions = `<option value="">-- Select Category --</option>`;
        categories.forEach(c => {
          catOptions += `<option value="${c.id}" ${item.category === c.id ? "selected" : ""}>${c.label}</option>`;
        });

        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td><input type="text" value="${escapeHtml(item.name)}" data-idx="${idx}" data-field="name" class="crm-input" style="padding: 6px; font-size: 13px;" /></td>
          <td>
            <select data-idx="${idx}" data-field="category" class="crm-select" style="padding: 6px; font-size: 12px; margin-bottom: 4px;">
              ${catOptions}
            </select>
          </td>
          <td><input type="number" step="any" value="${item.quantity != null ? item.quantity : 1}" data-idx="${idx}" data-field="quantity" class="crm-input" style="padding: 6px; font-size: 13px; text-align: center;" /></td>
          <td><input type="number" step="0.01" value="${item.unitPrice != null ? item.unitPrice : 0}" data-idx="${idx}" data-field="unitPrice" class="crm-input" style="padding: 6px; font-size: 13px; text-align: right;" /></td>
          <td style="text-align: right; font-weight: 700; font-family: monospace;">$${item.lineTotal != null ? parseFloat(item.lineTotal).toFixed(2) : "0.00"}</td>
        `;
        reviewTbody.appendChild(tr);
      });

      reviewTbody.querySelectorAll("input, select").forEach((input) => {
        input.addEventListener("change", (e) => {
          const idx = parseInt(e.target.getAttribute("data-idx"), 10);
          const field = e.target.getAttribute("data-field");
          if (field === "quantity" || field === "unitPrice") {
            currentItems[idx][field] = parseFloat(e.target.value) || 0;
            currentItems[idx].lineTotal = currentItems[idx].quantity * currentItems[idx].unitPrice;
          } else {
            currentItems[idx][field] = e.target.value;
          }
          renderReview(data);
        });
      });
    };

    const closeAndDiscardDraft = async () => {
      if (autoSaveInterval) clearInterval(autoSaveInterval);
      if (currentExpenseId) {
        try {
          await deleteDoc(doc(db, "expenses", currentExpenseId));
        } catch(e) {}
      }
      if (currentStoragePath) {
        try {
          const storageReference = ref(storage, currentStoragePath);
          await deleteObject(storageReference);
        } catch(e) {}
      }
      if (reviewSection) {
        reviewSection.classList.remove('open');
        setTimeout(() => { reviewSection.style.display = 'none'; }, 300);
      }
      if (receiptActions) receiptActions.style.display = "none";
      currentExpenseId = null;
      currentItems = [];
      currentStoragePath = null;
    };

    if (retakeBtn) retakeBtn.addEventListener("click", closeAndDiscardDraft);
    if (deleteBtn) deleteBtn.addEventListener("click", closeAndDiscardDraft);

    if (confirmBtn) {
      confirmBtn.addEventListener("click", async () => {
        if (!currentExpenseId) return;
        if (autoSaveInterval) clearInterval(autoSaveInterval);
        confirmBtn.disabled = true;
        confirmBtn.textContent = "Saving...";

        try {
          const newTotal = currentItems.reduce((sum, item) => sum + (parseFloat(item.lineTotal) || (parseFloat(item.quantity) * parseFloat(item.unitPrice)) || 0), 0);
          const parsedReviewTotal = parseFloat(document.querySelector('#review-meta')?.innerText.split('$')[1]) || 0;
          
          await updateDoc(doc(db, "expenses", currentExpenseId), {
            items: currentItems,
            total: newTotal > 0 ? newTotal : parsedReviewTotal,
            amount: newTotal > 0 ? newTotal : parsedReviewTotal,
            status: "confirmed",
            isDeductible: true,
            confirmedAt: serverTimestamp(),
          });

          showToast("Receipt confirmed and added to Expenses!");
          if (reviewSection) {
            reviewSection.classList.remove('open');
            setTimeout(() => { reviewSection.style.display = 'none'; }, 300);
          }
          if (receiptActions) receiptActions.style.display = "none";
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

// Global slide drawer helpers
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
