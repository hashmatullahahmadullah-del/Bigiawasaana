/**
 * Bigi Awasaana — Customers & Loyalty CRM V2 Module
 * Modern flat UI, mobile-first responsive cards, executive pulse metrics,
 * stream segregation (VIPs vs Card Tap Regulars vs Walk-In Tap Stream),
 * and direct Firestore customer profile synchronization.
 */

import { state, escapeHtml } from './shared.js';
import { showToast } from './orders.js';
import { db } from '../firebase.js';
import { doc, setDoc, updateDoc, increment, serverTimestamp } from 'firebase/firestore';
import {
  normalizePhone,
  formatPhoneNumber,
  calculateTier,
  getTierColor,
  formatVisitRecency,
  processCustomersAndOrders,
  filterAndSortCustomers
} from './customers-engine.js';

let activeStream = 'registered'; // 'registered' | 'cards' | 'taps'
let searchTerm = '';
let selectedTier = 'all';
let currentSort = 'spent_desc';

/**
 * Initialize event listeners for Customers CRM V2
 */
export function initCustomersCRM() {
  // Stream Navigation Tabs
  const streamTabs = document.querySelectorAll('.cust-stream-tab');
  streamTabs.forEach(tab => {
    tab.addEventListener('click', () => {
      const targetStream = tab.getAttribute('data-stream');
      if (!targetStream || targetStream === activeStream) return;
      activeStream = targetStream;
      streamTabs.forEach(t => t.classList.toggle('active', t === tab));
      renderCustomers();
    });
  });

  // Search input
  const searchInput = document.getElementById('customer-search');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      searchTerm = e.target.value;
      renderCustomers();
    });
  }

  // Tier filter dropdown
  const tierFilter = document.getElementById('customer-tier-filter');
  if (tierFilter) {
    tierFilter.addEventListener('change', (e) => {
      selectedTier = e.target.value;
      renderCustomers();
    });
  }

  // Sort dropdown
  const sortSelect = document.getElementById('customer-sort-filter');
  if (sortSelect) {
    sortSelect.addEventListener('change', (e) => {
      currentSort = e.target.value;
      renderCustomers();
    });
  }

  // Export CSV button
  const exportBtn = document.getElementById('btn-export-customers');
  if (exportBtn) {
    exportBtn.addEventListener('click', exportCustomersCSV);
  }

  // Add / Register VIP Customer Button
  const addBtn = document.getElementById('btn-open-add-customer');
  if (addBtn) {
    addBtn.addEventListener('click', () => openCustomerModal());
  }
}

/**
 * Switch active customer stream ('registered' | 'cards' | 'taps')
 */
export function switchCustomerStream(stream) {
  if (!['registered', 'cards', 'taps'].includes(stream)) return;
  activeStream = stream;
  const streamTabs = document.querySelectorAll('.cust-stream-tab');
  streamTabs.forEach(t => t.classList.toggle('active', t.getAttribute('data-stream') === stream));
  renderCustomers();
}

// Bind globals immediately for inline HTML onclicks, diagnostics, and test harnesses
if (typeof window !== 'undefined') {
  window.initCustomersCRM = initCustomersCRM;
  window.switchCustomerStream = switchCustomerStream;
  window.openCustomerModal = openCustomerModal;
  window.closeCustomerModal = closeCustomerModal;
  window.saveCustomerModal = saveCustomerModal;
  window.openCustomerDetail = openCustomerDetail;
  window.closeCustomerSlideOver = closeCustomerSlideOver;
  window.addBonusPointsPrompt = addBonusPointsPrompt;
  window.convertCardToVip = convertCardToVip;
  window.convertTapInToVip = convertTapInToVip;
  window.renderCustomers = renderCustomers;
  window.processCustomersAndOrders = processCustomersAndOrders;
  window.exportCustomersCSV = exportCustomersCSV;
}

/**
 * Main render function for Customers CRM V2
 */
export function renderCustomers() {
  const pulse = state.customerPulseMetrics || {
    totalVipCount: 0,
    vipTotalRevenue: 0,
    avgVipLtv: 0,
    totalPointsBalance: 0,
    goldCount: 0,
    silverCount: 0,
    bronzeCount: 0,
    cardRegularsCount: 0,
    cardRegularsRevenue: 0,
    walkInOrdersCount: 0,
    walkInTotalVolume: 0,
    guestAvgTicket: 0
  };

  // 1. Update Executive Customer Pulse Cards
  const vipsCountEl = document.getElementById('cust-kpi-vip-count');
  if (vipsCountEl) vipsCountEl.textContent = pulse.totalVipCount;

  const vipsMetaEl = document.getElementById('cust-kpi-vip-breakdown');
  if (vipsMetaEl) {
    vipsMetaEl.textContent = `${pulse.goldCount} Gold · ${pulse.silverCount} Silver · ${pulse.bronzeCount} Bronze`;
  }

  const vipsRevEl = document.getElementById('cust-kpi-vip-revenue');
  if (vipsRevEl) {
    vipsRevEl.textContent = `$${pulse.vipTotalRevenue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  const vipsLtvEl = document.getElementById('cust-kpi-vip-ltv');
  if (vipsLtvEl) {
    vipsLtvEl.textContent = `Avg LTV: $${pulse.avgVipLtv.toFixed(2)}`;
  }

  const walkinVolEl = document.getElementById('cust-kpi-walkin-volume');
  if (walkinVolEl) {
    walkinVolEl.textContent = `$${pulse.walkInTotalVolume.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  const walkinMetaEl = document.getElementById('cust-kpi-walkin-meta');
  if (walkinMetaEl) {
    walkinMetaEl.textContent = `${pulse.walkInOrdersCount} Orders · Avg $${pulse.guestAvgTicket.toFixed(2)}`;
  }

  const pointsEl = document.getElementById('cust-kpi-points');
  if (pointsEl) {
    pointsEl.textContent = `${pulse.totalPointsBalance.toLocaleString()} pts`;
  }

  // 2. Update Stream Tab Badge Counts
  const vipsBadge = document.getElementById('cust-tab-count-vips');
  if (vipsBadge) vipsBadge.textContent = (state.registeredCustomers || state.customers || state.firestoreCustomers || []).length;

  const cardsBadge = document.getElementById('cust-tab-count-cards');
  if (cardsBadge) cardsBadge.textContent = (state.cardTapCustomers || []).length;

  const tapsBadge = document.getElementById('cust-tab-count-taps');
  if (tapsBadge) tapsBadge.textContent = (state.guestTapOrders || []).length;

  // 3. Determine Active Dataset
  let dataset = [];
  if (activeStream === 'registered') {
    dataset = state.registeredCustomers || state.customers || state.firestoreCustomers || [];
  } else if (activeStream === 'cards') {
    dataset = state.cardTapCustomers || [];
  } else if (activeStream === 'taps') {
    dataset = state.guestTapOrders || [];
  }

  // 4. Update table headers dynamically based on stream
  const thead = document.querySelector('#customers-table-container thead');
  if (thead) {
    if (activeStream === 'taps') {
      thead.innerHTML = `
        <tr>
          <th>Order # &amp; Items</th>
          <th>Tender / Card</th>
          <th>Type</th>
          <th>Total</th>
          <th>Channel</th>
          <th>Status</th>
          <th>Date Placed</th>
          <th style="text-align: right;">Actions</th>
        </tr>
      `;
    } else {
      thead.innerHTML = `
        <tr>
          <th>Customer / Identity</th>
          <th>Contact</th>
          <th>Tier</th>
          <th>Total Spent</th>
          <th>Orders</th>
          <th>Points</th>
          <th>Last Visit</th>
          <th style="text-align: right;">Actions</th>
        </tr>
      `;
    }
  }

  // 5. Render based on active stream
  if (activeStream === 'taps') {
    renderGuestTapStream(dataset);
  } else {
    renderStandardCustomerStream(dataset);
  }
}

/**
 * Render Standard VIP or Card Regular Stream (Mobile Cards + Desktop Table)
 */
function renderStandardCustomerStream(rawList) {
  const filteredList = filterAndSortCustomers(rawList, {
    term: searchTerm,
    tier: selectedTier,
    sortBy: currentSort
  });

  const cardsContainer = document.getElementById('customers-cards-list');
  const tbody = document.getElementById('customers-table-body');
  const emptyState = document.getElementById('customers-empty-state');

  if (filteredList.length === 0) {
    if (cardsContainer) cardsContainer.innerHTML = '';
    if (tbody) tbody.innerHTML = '';
    if (emptyState) emptyState.style.display = 'block';
    return;
  }

  if (emptyState) emptyState.style.display = 'none';

  // --- Render Mobile Cards (< 768px) ---
  if (cardsContainer) {
    cardsContainer.innerHTML = '';
    filteredList.forEach(c => {
      const cardEl = document.createElement('div');
      cardEl.className = 'customer-card-v2';
      
      const tierColor = getTierColor(c.tier);
      const rec = c.recency || formatVisitRecency(c.lastVisit);
      const isCardProfile = c.type === 'card_tap';

      cardEl.innerHTML = `
        <div class="cust-card-header">
          <div class="cust-card-title-group">
            <h3 class="cust-card-name">${escapeHtml(c.name || (isCardProfile ? c.cardLabel : 'Valued Guest'))}</h3>
            ${c.phone ? `
              <a href="tel:${escapeHtml(c.phone)}" class="cust-card-contact" style="color: var(--text-muted); text-decoration: none; display: inline-flex; align-items: center; gap: 4px;">
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"></path></svg>
                <span>${escapeHtml(c.displayPhone || c.phone)}</span>
              </a>
            ` : `
              <span class="cust-card-contact">${escapeHtml(c.displayPhone || 'No phone recorded')}</span>
            `}
          </div>
          <span class="cust-tier-badge" style="background: transparent; color: var(--text-main); border: 1px solid var(--border-admin);">
            <span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${tierColor};margin-right:5px;"></span>${escapeHtml(c.tier)}
          </span>
        </div>

        <div class="cust-card-stats-row">
          <div class="cust-card-stat">
            <div class="cust-stat-label">Spent</div>
            <div class="cust-stat-val text-emerald">$${(Number(c.totalSpent) || 0).toFixed(2)}</div>
          </div>
          <div class="cust-card-stat">
            <div class="cust-stat-label">Orders</div>
            <div class="cust-stat-val">${c.totalOrders || 0}</div>
          </div>
          <div class="cust-card-stat">
            <div class="cust-stat-label">Loyalty</div>
            <div class="cust-stat-val text-amber">${(Number(c.loyaltyPoints) || 0).toLocaleString()} pts</div>
          </div>
        </div>

        <div class="cust-card-footer">
          <div class="cust-recency-pill" style="color: ${rec.color};">
            <span class="cust-dot" style="background: ${rec.color};"></span>
            <span>${escapeHtml(rec.label)}</span>
          </div>
          <div class="cust-card-actions">
            ${isCardProfile ? `
              <button type="button" class="btn-outline btn-small" onclick="convertCardToVip('${escapeHtml(c.id)}')">
                Link Phone
              </button>
            ` : `
              <button type="button" class="btn-outline btn-small" onclick="addBonusPointsPrompt('${escapeHtml(c.phone)}')">
                + Points
              </button>
            `}
            <button type="button" class="btn-primary btn-small" onclick="openCustomerDetail('${escapeHtml(c.id)}')">
              View History
            </button>
          </div>
        </div>
      `;
      cardsContainer.appendChild(cardEl);
    });
  }

  // --- Render Desktop Table (>= 768px) ---
  if (tbody) {
    tbody.innerHTML = '';
    filteredList.forEach(c => {
      const tr = document.createElement('tr');
      tr.style.cursor = 'pointer';
      tr.className = 'cust-table-row';
      const tierColor = getTierColor(c.tier);
      const rec = c.recency || formatVisitRecency(c.lastVisit);
      const isCardProfile = c.type === 'card_tap';

      tr.innerHTML = `
        <td data-label="Customer">
          <div style="font-weight: 700; color: var(--text-main); font-size: 13.5px;">
            ${escapeHtml(c.name || (isCardProfile ? c.cardLabel : 'Valued Guest'))}
          </div>
          ${c.email ? `<div style="font-size: 11px; color: var(--text-muted);">${escapeHtml(c.email)}</div>` : ''}
        </td>
        <td data-label="Contact">
          <span style="font-family: monospace; font-size: 12px; color: var(--text-main);">
            ${escapeHtml(c.displayPhone || c.phone || 'In-Person Tap')}
          </span>
        </td>
        <td data-label="Tier">
          <span class="cust-tier-badge" style="background: transparent; color: var(--text-main); border: 1px solid var(--border-admin);">
            <span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${tierColor};margin-right:5px;"></span>${escapeHtml(c.tier)}
          </span>
        </td>
        <td data-label="Spent">
          <strong style="color: #10b981; font-weight: 700;">$${(Number(c.totalSpent) || 0).toFixed(2)}</strong>
        </td>
        <td data-label="Orders">
          <span style="font-weight: 600;">${c.totalOrders || 0}</span>
        </td>
        <td data-label="Points">
          <span style="color: #f59e0b; font-weight: 700;">${(Number(c.loyaltyPoints) || 0).toLocaleString()} pts</span>
        </td>
        <td data-label="Last Visit">
          <span style="color: ${rec.color}; font-size: 12px; font-weight: 500;">${escapeHtml(rec.label)}</span>
        </td>
        <td data-label="Actions" style="text-align: right;" onclick="event.stopPropagation();">
          <div style="display: flex; gap: 6px; justify-content: flex-end;">
            ${isCardProfile ? `
              <button type="button" class="btn-outline btn-small" onclick="convertCardToVip('${escapeHtml(c.id)}')">
                Link Phone
              </button>
            ` : `
              <button type="button" class="btn-outline btn-small" onclick="addBonusPointsPrompt('${escapeHtml(c.phone)}')">
                + Pts
              </button>
            `}
            <button type="button" class="btn-primary btn-small" onclick="openCustomerDetail('${escapeHtml(c.id)}')">
              Details
            </button>
          </div>
        </td>
      `;

      tr.addEventListener('click', () => openCustomerDetail(c.id));
      tbody.appendChild(tr);
    });
  }
}

/**
 * Render Walk-In Tap-In Stream (Anonymous Orders)
 */
function renderGuestTapStream(taps) {
  const cardsContainer = document.getElementById('customers-cards-list');
  const tbody = document.getElementById('customers-table-body');
  const emptyState = document.getElementById('customers-empty-state');

  const filtered = taps.filter(t => {
    if (!searchTerm) return true;
    const term = searchTerm.toLowerCase();
    const id = (t.orderId || '').toLowerCase();
    const card = (t.cardLabel || '').toLowerCase();
    const name = (t.customerName || '').toLowerCase();
    return id.includes(term) || card.includes(term) || name.includes(term);
  });

  if (filtered.length === 0) {
    if (cardsContainer) cardsContainer.innerHTML = '';
    if (tbody) tbody.innerHTML = '';
    if (emptyState) emptyState.style.display = 'block';
    return;
  }

  if (emptyState) emptyState.style.display = 'none';

  // Render Mobile Cards
  if (cardsContainer) {
    cardsContainer.innerHTML = '';
    filtered.slice(0, 100).forEach(t => {
      const cardEl = document.createElement('div');
      cardEl.className = 'customer-card-v2';
      const dateStr = t.date ? new Date(t.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Unknown';

      const itemsSummary = (t.items || []).map(i => `${i.qty || i.quantity || 1}x ${i.name}`).join(', ') || 'Walk-in Items';

      cardEl.innerHTML = `
        <div class="cust-card-header">
          <div class="cust-card-title-group">
            <h3 class="cust-card-name">${escapeHtml(t.customerName)}</h3>
            <span class="cust-card-contact">${escapeHtml(t.cardLabel)} · Order #${escapeHtml(String(t.orderId).slice(-6))}</span>
          </div>
          <span class="cust-tier-badge" style="background: transparent; color: var(--text-muted); border: 1px solid var(--border-admin);">
            TAP-IN
          </span>
        </div>

        <div style="font-size: 12px; color: var(--text-muted); line-height: 1.4;">
          ${escapeHtml(itemsSummary)}
        </div>

        <div class="cust-card-footer">
          <div style="font-size: 12px; color: var(--text-muted);">
            ${escapeHtml(dateStr)} · <strong style="color: #10b981; font-weight: 700;">$${t.netSpent.toFixed(2)}</strong>
          </div>
          <div class="cust-card-actions">
            <button type="button" class="btn-primary btn-small" onclick="convertTapInToVip('${escapeHtml(t.orderId)}')">
              Claim / Link VIP
            </button>
          </div>
        </div>
      `;
      cardsContainer.appendChild(cardEl);
    });
  }

  // Render Desktop Table
  if (tbody) {
    tbody.innerHTML = '';
    filtered.slice(0, 150).forEach(t => {
      const tr = document.createElement('tr');
      const dateStr = t.date ? new Date(t.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Unknown';
      const itemsSummary = (t.items || []).map(i => `${i.qty || i.quantity || 1}x ${i.name}`).join(', ') || 'Walk-in Items';

      tr.innerHTML = `
        <td data-label="Order">
          <div style="font-weight: 700; color: var(--text-main);">#${escapeHtml(String(t.orderId).slice(-8))}</div>
          <div style="font-size: 11px; color: var(--text-muted);">${escapeHtml(itemsSummary)}</div>
        </td>
        <td data-label="Tender / Card">
          <span style="font-family: monospace; font-size: 12px; color: var(--text-main);">
            ${escapeHtml(t.cardLabel)}
          </span>
        </td>
        <td data-label="Type">
          <span class="cust-tier-badge" style="background: transparent; color: var(--text-muted); border: 1px solid var(--border-admin);">
            TRAILER TAP
          </span>
        </td>
        <td data-label="Total">
          <strong style="color: #10b981; font-weight: 700;">$${t.netSpent.toFixed(2)}</strong>
        </td>
        <td data-label="Channel">
          <span style="text-transform: capitalize;">${escapeHtml(t.channel || 'cards')}</span>
        </td>
        <td data-label="Status">
          <span style="text-transform: capitalize; color: #10b981; font-weight: 600;">${escapeHtml(t.status)}</span>
        </td>
        <td data-label="Date">
          <span style="font-size: 12px; color: var(--text-muted);">${escapeHtml(dateStr)}</span>
        </td>
        <td data-label="Actions" style="text-align: right;">
          <button type="button" class="btn-primary btn-small" onclick="convertTapInToVip('${escapeHtml(t.orderId)}')">
            Link VIP
          </button>
        </td>
      `;
      tbody.appendChild(tr);
    });
  }
}

/**
 * Opens Slide-Over Customer Details Drawer
 * @param {string} customerId
 */
export function openCustomerDetail(customerId) {
  // Find in registered customers or card tap customers
  const vip = (state.registeredCustomers || []).find(c => c.id === customerId);
  const cardProfile = !vip ? (state.cardTapCustomers || []).find(c => c.id === customerId) : null;
  const customer = vip || cardProfile;

  if (!customer) {
    showToast('Customer record not found', 'error');
    return;
  }

  const slideOver = document.getElementById('customer-slide-over');
  const nameEl = document.getElementById('slide-cust-name');
  const contentEl = document.getElementById('slide-cust-content');

  if (!slideOver || !contentEl) return;

  const isCard = customer.type === 'card_tap';
  const tierColor = getTierColor(customer.tier);
  const rec = customer.recency || formatVisitRecency(customer.lastVisit);

  if (nameEl) {
    nameEl.textContent = customer.name || (isCard ? customer.cardLabel : 'Valued VIP Guest');
  }

  // Calculate order stats
  const completedOrders = (customer.orders || []).filter(o => o.status === 'completed' || o.status === 'partially_refunded');
  const avgOrderValue = completedOrders.length > 0 
    ? (completedOrders.reduce((sum, o) => sum + (o.netTotal || o.total || 0), 0) / completedOrders.length)
    : 0;

  // Favorite items
  const itemFreq = {};
  completedOrders.forEach(o => {
    (o.items || []).forEach(i => {
      const itemName = (i.name || 'Kabob Plate').trim();
      itemFreq[itemName] = (itemFreq[itemName] || 0) + (i.qty || i.quantity || 1);
    });
  });
  const topItems = Object.entries(itemFreq).sort((a, b) => b[1] - a[1]).slice(0, 3);

  // Render Drawer Content
  contentEl.innerHTML = `
    <!-- Top Action Buttons -->
    <div style="display: flex; gap: 8px; margin-bottom: 20px; flex-wrap: wrap;">
      ${customer.phone && customer.phone.length >= 10 ? `
        <a href="tel:${customer.phone.replace(/\D/g, '')}" class="btn-primary btn-small" style="text-decoration: none; display: inline-flex; align-items: center; gap: 6px;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
          Call Customer
        </a>
        <button type="button" class="btn-outline btn-small" onclick="addBonusPointsPrompt('${escapeHtml(customer.phone)}')">
          + Add Loyalty Points
        </button>
        <button type="button" class="btn-outline btn-small" onclick="openCustomerModal({ phone: '${escapeHtml(customer.phone)}', name: '${escapeHtml(customer.name)}', email: '${escapeHtml(customer.email || '')}', notes: '${escapeHtml(customer.notes || '')}' })">
          Edit Profile
        </button>
      ` : `
        <button type="button" class="btn-primary btn-small" onclick="convertCardToVip('${escapeHtml(customer.id)}')">
          Register Customer Phone
        </button>
      `}
    </div>

    <!-- Executive Overview Card -->
    <div class="cust-detail-card mb-m">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; border-bottom: 1px solid var(--border-admin); padding-bottom: 10px;">
        <span class="cust-tier-badge" style="background: transparent; color: var(--text-main); border: 1px solid var(--border-admin); font-size: 11px;">
          <span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${tierColor};margin-right:5px;"></span>${escapeHtml(customer.tier)} VIP
        </span>
        <span style="font-size: 12px; color: ${rec.color}; font-weight: 600;">
          ${escapeHtml(rec.label)}
        </span>
      </div>

      <div class="cust-card-stats-row" style="margin-bottom: 14px;">
        <div class="cust-card-stat">
          <div class="cust-stat-label">Lifetime Spend</div>
          <div class="cust-stat-val text-emerald">$${customer.totalSpent.toFixed(2)}</div>
        </div>
        <div class="cust-card-stat">
          <div class="cust-stat-label">Loyalty Points</div>
          <div class="cust-stat-val text-amber">${(customer.loyaltyPoints || 0).toLocaleString()}</div>
        </div>
        <div class="cust-card-stat">
          <div class="cust-stat-label">Orders</div>
          <div class="cust-stat-val">${customer.totalOrders}</div>
        </div>
        <div class="cust-card-stat">
          <div class="cust-stat-label">Avg Ticket</div>
          <div class="cust-stat-val">$${avgOrderValue.toFixed(2)}</div>
        </div>
      </div>

      <div style="display: flex; flex-direction: column; gap: 8px; font-size: 12.5px; border-top: 1px solid var(--border-admin); padding-top: 10px;">
        <div><strong>Phone:</strong> <span style="font-family: monospace;">${escapeHtml(customer.displayPhone || customer.phone || 'In-Person Card Tap')}</span></div>
        ${customer.email ? `<div><strong>Email:</strong> ${escapeHtml(customer.email)}</div>` : ''}
        ${topItems.length > 0 ? `
          <div><strong>Top Dishes:</strong> ${topItems.map(t => `${escapeHtml(t[0])} (${t[1]}x)`).join(', ')}</div>
        ` : ''}
        ${customer.notes ? `<div style="background: var(--hover-bg); padding: 8px 10px; border-radius: 4px; font-style: italic;">"${escapeHtml(customer.notes)}"</div>` : ''}
      </div>
    </div>

    <!-- Complete Order History Timeline -->
    <div class="cust-orders-timeline">
      <h4 style="font-size: 14px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; margin: 16px 0 10px; color: var(--text-main);">
        Order History (${customer.orders.length})
      </h4>
      <div style="display: flex; flex-direction: column; gap: 8px;">
        ${customer.orders.length === 0 ? `
          <div style="padding: 16px; text-align: center; color: var(--text-muted); font-size: 13px;">No past order items recorded.</div>
        ` : customer.orders.map(o => {
          const oDate = o.date ? new Date(o.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'Unknown Date';
          const oAmount = (o.netTotal || o.total || 0).toFixed(2);
          const itemsText = (o.items || []).map(i => `${i.qty || i.quantity || 1}x ${i.name}`).join(', ') || 'Trailer Menu Items';
          return `
            <div class="cust-timeline-item">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
                <span style="font-weight: 700; font-size: 13px; color: var(--text-main);">Order #${escapeHtml(String(o.id).slice(-8))}</span>
                <span style="font-weight: 700; color: #10b981;">$${oAmount}</span>
              </div>
              <div style="font-size: 11.5px; color: var(--text-muted); margin-bottom: 4px;">
                ${escapeHtml(itemsText)}
              </div>
              <div style="display: flex; justify-content: space-between; font-size: 11px; color: var(--text-dim);">
                <span>${escapeHtml(oDate)} · ${escapeHtml(o.channel || 'cards')}</span>
                <span style="text-transform: capitalize; color: #10b981; font-weight: 600;">${escapeHtml(o.status || 'completed')}</span>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;

  slideOver.classList.add('open');
}

/**
 * Close Customer Slide-Over Drawer
 */
export function closeCustomerSlideOver() {
  const slideOver = document.getElementById('customer-slide-over');
  if (slideOver) slideOver.classList.remove('open');
}

/**
 * Open Customer Entry / Link Modal
 */
export function openCustomerModal(prefill = {}) {
  const modal = document.getElementById('customer-entry-modal');
  if (!modal) return;

  const nameInput = document.getElementById('cust-input-name');
  const phoneInput = document.getElementById('cust-input-phone');
  const emailInput = document.getElementById('cust-input-email');
  const pointsInput = document.getElementById('cust-input-points');
  const notesInput = document.getElementById('cust-input-notes');

  if (nameInput) nameInput.value = prefill.name || '';
  if (phoneInput) phoneInput.value = prefill.phone ? formatPhoneNumber(prefill.phone) : '';
  if (emailInput) emailInput.value = prefill.email || '';
  if (pointsInput) pointsInput.value = prefill.points || 50;
  if (notesInput) notesInput.value = prefill.notes || '';

  modal.style.display = 'flex';
  modal.classList.add('open');
}

/**
 * Close Customer Entry Modal
 */
export function closeCustomerModal() {
  const modal = document.getElementById('customer-entry-modal');
  if (modal) {
    modal.classList.remove('open');
    modal.style.display = 'none';
  }
}

/**
 * Save Customer Profile to Firestore
 */
export async function saveCustomerModal(e) {
  if (e && e.preventDefault) e.preventDefault();

  const rawPhone = document.getElementById('cust-input-phone')?.value || '';
  const normPhone = normalizePhone(rawPhone);

  if (!normPhone || normPhone.length < 10) {
    alert('Please enter a valid 10-digit mobile phone number.');
    return;
  }

  const name = document.getElementById('cust-input-name')?.value.trim() || 'Valued VIP Guest';
  const email = document.getElementById('cust-input-email')?.value.trim().toLowerCase() || '';
  const points = parseInt(document.getElementById('cust-input-points')?.value || '50', 10);
  const notes = document.getElementById('cust-input-notes')?.value.trim() || '';

  try {
    const custRef = doc(db, 'customers', normPhone);
    await setDoc(custRef, {
      name,
      phone: normPhone,
      email,
      loyaltyPoints: points,
      notes,
      updatedAt: serverTimestamp()
    }, { merge: true });

    showToast(`VIP Customer ${name} saved successfully!`, 'success');
    closeCustomerModal();
  } catch (err) {
    console.error('Error saving customer profile to Firestore:', err);
    showToast('Failed to save customer profile: ' + err.message, 'error');
  }
}

/**
 * Convert Card Tap Profile to Registered VIP Customer
 */
export function convertCardToVip(cardId) {
  const cardProfile = (state.cardTapCustomers || []).find(c => c.id === cardId);
  openCustomerModal({
    name: cardProfile && !cardProfile.name.startsWith('Cardholder') ? cardProfile.name : '',
    notes: cardProfile ? `Converted from in-person card tap ${cardProfile.cardLabel} (${cardProfile.totalOrders} prior visits)` : ''
  });
}

/**
 * Convert Anonymous Tap-in Order to Registered VIP Customer
 */
export function convertTapInToVip(orderId) {
  const tap = (state.guestTapOrders || []).find(t => t.orderId === orderId);
  openCustomerModal({
    name: tap && tap.customerName !== 'Walk-in Guest' ? tap.customerName : '',
    notes: tap ? `Linked to Order #${String(orderId).slice(-6)} ($${tap.netSpent.toFixed(2)})` : ''
  });
}

/**
 * Add Bonus Loyalty Points to Customer
 */
export async function addBonusPointsPrompt(phone) {
  const normPhone = normalizePhone(phone);
  if (!normPhone) {
    showToast('Invalid customer phone', 'error');
    return;
  }

  const input = prompt('Enter bonus loyalty points to add to customer:', '50');
  if (!input) return;
  const pts = parseInt(input, 10);
  if (isNaN(pts) || pts <= 0) {
    alert('Please enter a valid positive points number.');
    return;
  }

  try {
    const custRef = doc(db, 'customers', normPhone);
    await updateDoc(custRef, {
      loyaltyPoints: increment(pts),
      updatedAt: serverTimestamp()
    });

    // Update local state if exists
    const local = (state.registeredCustomers || []).find(c => c.phone === normPhone);
    if (local) local.loyaltyPoints = (local.loyaltyPoints || 0) + pts;

    showToast(`+${pts} bonus points added to ${formatPhoneNumber(normPhone)}!`, 'success');
    renderCustomers();
    if (document.getElementById('customer-slide-over')?.classList.contains('open')) {
      openCustomerDetail(normPhone);
    }
  } catch (err) {
    console.error('Error updating loyalty points:', err);
    showToast('Failed to add points: ' + err.message, 'error');
  }
}

/**
 * Export Active Customer View to CSV
 */
export function exportCustomersCSV() {
  let list = [];
  let headers = [];
  let rows = [];

  if (activeStream === 'registered') {
    list = filterAndSortCustomers(state.registeredCustomers || [], {
      term: searchTerm,
      tier: selectedTier,
      sortBy: currentSort
    });
    headers = ['Name', 'Phone', 'Email', 'Tier', 'Total Spent', 'Orders', 'Loyalty Points', 'Last Visit'];
    rows = list.map(c => [
      `"${c.name || ''}"`,
      c.displayPhone || c.phone || '',
      c.email || '',
      c.tier || 'Bronze',
      c.totalSpent.toFixed(2),
      c.totalOrders,
      c.loyaltyPoints || 0,
      c.lastVisit ? new Date(c.lastVisit).toLocaleDateString() : 'Never'
    ]);
  } else if (activeStream === 'cards') {
    list = state.cardTapCustomers || [];
    headers = ['Card Label', 'Brand', 'Last 4', 'Total Spent', 'Orders', 'Last Visit'];
    rows = list.map(c => [
      `"${c.cardLabel || ''}"`,
      c.brand || '',
      c.last4 || '',
      c.totalSpent.toFixed(2),
      c.totalOrders,
      c.lastVisit ? new Date(c.lastVisit).toLocaleDateString() : 'Never'
    ]);
  } else {
    list = state.guestTapOrders || [];
    headers = ['Order ID', 'Date', 'Customer Name', 'Card / Tender', 'Total Amount', 'Status', 'Channel'];
    rows = list.map(t => [
      t.orderId || '',
      t.date ? new Date(t.date).toISOString() : '',
      `"${t.customerName || 'Walk-in Guest'}"`,
      t.cardLabel || '',
      t.netSpent.toFixed(2),
      t.status || 'completed',
      t.channel || 'cards'
    ]);
  }

  if (rows.length === 0) {
    alert('No customer records to export.');
    return;
  }

  const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `bigi_customers_${activeStream}_${new Date().toISOString().split('T')[0]}.csv`;
  a.click();
}
