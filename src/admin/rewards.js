import { getRewardItemIcon, iconUtensils } from '../icons.js';
import { showToast } from './orders.js';
import { state } from './shared.js';
import { db } from '../firebase.js';
import {
  collection,
  onSnapshot,
  doc,
  updateDoc,
  addDoc,
  deleteDoc,
  serverTimestamp,
  query,
  orderBy,
  limit
} from 'firebase/firestore';

// In-memory rewards state
let adminRewards = [];
let adminRedemptions = [];
let rewardsUnsub = null;
let redemptionsUnsub = null;

/**
 * Initialize real-time listeners for Rewards and Redemptions
 */
export function initRewardsListener() {
  if (rewardsUnsub) rewardsUnsub();
  if (redemptionsUnsub) redemptionsUnsub();

  // 1. Listen to Rewards Collection
  const rewardsQuery = query(collection(db, 'rewards'), orderBy('sortOrder', 'asc'));
  rewardsUnsub = onSnapshot(rewardsQuery, (snapshot) => {
    adminRewards = [];
    snapshot.forEach((d) => {
      adminRewards.push({ id: d.id, ...d.data() });
    });

    // Fallback sort if sortOrder is missing on some docs
    adminRewards.sort((a, b) => {
      const orderA = typeof a.sortOrder === 'number' ? a.sortOrder : 999;
      const orderB = typeof b.sortOrder === 'number' ? b.sortOrder : 999;
      if (orderA !== orderB) return orderA - orderB;
      return (a.pointsCost || 0) - (b.pointsCost || 0);
    });

    renderRewardsCatalog();
    updateRewardsStats();
  }, (err) => {
    console.error('Error listening to rewards:', err);
  });

  // 2. Listen to Redemptions Collection
  try {
    const redemptionsQuery = query(collection(db, 'redemptions'), orderBy('redeemedAt', 'desc'), limit(50));
    redemptionsUnsub = onSnapshot(redemptionsQuery, (snapshot) => {
      adminRedemptions = [];
      snapshot.forEach((d) => {
        adminRedemptions.push({ id: d.id, ...d.data() });
      });
      renderRedemptionsList();
      updateRewardsStats();
    }, (err) => {
      console.warn('Redemptions collection listener error (or empty):', err);
    });
  } catch (e) {
    console.warn('Could not initialize redemptions listener:', e);
  }

  // Bind form submission & type switch handlers
  bindRewardFormEvents();
}

/**
 * Update top stats cards
 */
function updateRewardsStats() {
  const activeCountEl = document.getElementById('rewards-active-count');
  const totalCountEl = document.getElementById('rewards-total-count');
  const minPointsEl = document.getElementById('rewards-min-points');
  const redemptionsCountEl = document.getElementById('rewards-redemptions-count');
  const countBadgeEl = document.getElementById('loyalty-rewards-count-badge');

  const activeRewards = adminRewards.filter((r) => r.active !== false);
  const totalCount = adminRewards.length;
  const lowestPts = activeRewards.length > 0
    ? Math.min(...activeRewards.map((r) => parseInt(r.pointsCost, 10) || 50))
    : 50;

  if (activeCountEl) activeCountEl.textContent = activeRewards.length;
  if (totalCountEl) totalCountEl.textContent = totalCount;
  if (minPointsEl) minPointsEl.textContent = `${lowestPts} pts`;
  if (redemptionsCountEl) redemptionsCountEl.textContent = adminRedemptions.length;
  if (countBadgeEl) countBadgeEl.textContent = activeRewards.length;
}

/**
 * Render the Admin Rewards Grid
 */
export function renderRewardsCatalog() {
  const container = document.getElementById('admin-rewards-list');
  if (!container) return;

  if (adminRewards.length === 0) {
    container.innerHTML = `
      <div style="grid-column: 1 / -1; padding: 32px 16px; text-align: center; color: var(--gray); background: rgba(255,255,255,0.02); border: 1px dashed var(--border); border-radius: 4px;">
        <p style="font-size: 15px; margin-bottom: 12px;">No reward items created yet.</p>
        <button type="button" class="btn-primary btn-small" onclick="window.openRewardModal()">+ Add Your First Reward Item</button>
      </div>
    `;
    return;
  }

  container.innerHTML = adminRewards.map((r) => {
    const isActive = r.active !== false;
    const pointsCost = parseInt(r.pointsCost, 10) || 50;
    const title = escapeHtml(r.title || 'Untitled Reward');
    const desc = escapeHtml(r.description || 'No description provided.');
    const rewardType = r.rewardType || 'free_menu_item';

    let typeBadge = '<span style="font-size: 10px; padding: 2px 7px; border-radius: 2px; background: transparent; color: var(--text-muted); border: 1px solid var(--border-admin); font-weight: 700; text-transform: uppercase; letter-spacing: 0.3px;">FREE MENU ITEM</span>';
    if (rewardType === 'discount_fixed') {
      typeBadge = `<span style="font-size: 10px; padding: 2px 7px; border-radius: 2px; background: transparent; color: var(--text-muted); border: 1px solid var(--border-admin); font-weight: 700; text-transform: uppercase; letter-spacing: 0.3px;">$${Number(r.discountAmount || 0).toFixed(2)} OFF</span>`;
    } else if (rewardType === 'discount_percent') {
      typeBadge = `<span style="font-size: 10px; padding: 2px 7px; border-radius: 2px; background: transparent; color: var(--text-muted); border: 1px solid var(--border-admin); font-weight: 700; text-transform: uppercase; letter-spacing: 0.3px;">${r.discountAmount || 0}% OFF</span>`;
    }

    const cardOpacity = isActive ? '1' : '0.55';
    const activeStatusColor = isActive ? '#4caf50' : '#888';
    const activeStatusText = isActive ? 'ACTIVE' : 'INACTIVE';

    return `
      <div class="crm-panel" style="display: flex; flex-direction: column; justify-content: space-between; position: relative; opacity: ${cardOpacity}; border: 1px solid ${isActive ? 'var(--border)' : 'rgba(255,255,255,0.06)'}; transition: transform 0.15s, border-color 0.15s;">
        <!-- Card Header -->
        <div>
          <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px; gap: 8px;">
            <div style="display: flex; align-items: center; gap: 10px;">
              <div style="width: 36px; height: 36px; border-radius: 2px; background: var(--surface-admin); border: 1px solid var(--border-admin); color: var(--text-main); display: flex; align-items: center; justify-content: center; flex-shrink: 0;">${getRewardItemIcon(r, 20)}</div>
              <div>
                <h3 style="font-size: 16px; margin: 0; color: var(--text-main); font-weight: 700; line-height: 1.3;">${title}</h3>
                <div style="margin-top: 4px; display: flex; align-items: center; gap: 6px;">
                  ${typeBadge}
                  <span style="font-size: 11px; color: var(--gray);">#${r.sortOrder || 1}</span>
                </div>
              </div>
            </div>
            <div style="text-align: right; flex-shrink: 0;">
              <div style="font-size: 18px; font-weight: 900; color: var(--accent); font-family: 'Bricolage Grotesque', sans-serif;">${pointsCost} PTS</div>
            </div>
          </div>

          <p style="font-size: 13px; color: var(--gray); line-height: 1.4; margin: 0 0 14px 0;">${desc}</p>
          
          ${r.menuItemName ? `
            <div style="font-size: 12px; color: #aaa; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.08); border-radius: 4px; padding: 6px 10px; margin-bottom: 14px;">
              <span style="display: inline-flex; align-items: center; gap: 5px;">${iconUtensils(13)} Linked Item:</span> <strong style="color: #fff;">${escapeHtml(r.menuItemName)}</strong>
            </div>
          ` : ''}
        </div>

        <!-- Card Footer Actions -->
        <div style="border-top: 1px solid var(--border); padding-top: 12px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
          <!-- Active Toggle Switch -->
          <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; user-select: none; font-size: 12px; font-weight: 700; color: ${activeStatusColor};">
            <input type="checkbox" ${isActive ? 'checked' : ''} onchange="window.toggleRewardActive('${r.id}', this.checked)" style="width: 16px; height: 16px; accent-color: #4caf50; cursor: pointer;">
            <span>${activeStatusText}</span>
          </label>

          <!-- Edit & Delete Buttons -->
          <div style="display: flex; gap: 6px;">
            <button type="button" class="btn-outline btn-small" onclick="window.editReward('${r.id}')" style="padding: 4px 10px; font-size: 12px;">Edit</button>
            <button type="button" class="btn-outline btn-small" onclick="window.deleteReward('${r.id}')" style="padding: 4px 10px; font-size: 12px; color: #ef4444; border-color: rgba(239, 68, 68, 0.4);">Delete</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

/**
 * Render Customer Redemptions Audit Log Table
 */
export function renderRedemptionsList() {
  const tbody = document.getElementById('loyalty-redemptions-table-body');
  if (!tbody) return;

  if (adminRedemptions.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--gray); padding: 20px;">No redemptions logged yet.</td></tr>`;
    return;
  }

  tbody.innerHTML = adminRedemptions.map((red) => {
    const voucher = escapeHtml(red.voucherCode || 'N/A');
    const customer = escapeHtml(red.customerPhone || red.customerId || 'Customer');
    const title = escapeHtml(red.rewardTitle || 'Reward');
    const points = red.pointsSpent || 0;
    const date = red.redeemedAt?.toDate ? red.redeemedAt.toDate().toLocaleString() : 'Recent';
    const status = red.status || 'active';

    const statusBadge = status === 'active'
      ? '<span style="font-size: 10px; padding: 2px 7px; border-radius: 2px; background: transparent; color: var(--text-main); border: 1px solid var(--border-admin); font-weight: 700; text-transform: uppercase; letter-spacing: 0.3px;"><span style="display:inline-block;width:5px;height:5px;border-radius:50%;background:#10b981;margin-right:4px;"></span>ACTIVE</span>'
      : '<span style="font-size: 10px; padding: 2px 7px; border-radius: 2px; background: transparent; color: var(--text-muted); border: 1px solid var(--border-admin); font-weight: 700; text-transform: uppercase; letter-spacing: 0.3px;">USED</span>';

    return `
      <tr>
        <td style="font-family: monospace; font-weight: 700; color: var(--accent);">${voucher}</td>
        <td><strong>${customer}</strong></td>
        <td>${title}</td>
        <td style="font-weight: 700; color: #ff9800;">${points} pts</td>
        <td style="color: var(--gray); font-size: 13px;">${date}</td>
        <td>${statusBadge}</td>
      </tr>
    `;
  }).join('');
}

/**
 * Toggle Reward Active State (Direct Firestore update)
 */
window.toggleRewardActive = async (id, isChecked) => {
  try {
    await updateDoc(doc(db, 'rewards', id), {
      active: isChecked,
      updatedAt: serverTimestamp()
    });
    showToast(`Reward ${isChecked ? 'activated' : 'deactivated'}.`);
  } catch (err) {
    console.error('Error toggling reward active state:', err);
    alert('Failed to update reward status: ' + err.message);
  }
};

/**
 * Open Create / Edit Reward Modal
 */
window.openRewardModal = (rewardId = null) => {
  const modal = document.getElementById('reward-modal');
  const form = document.getElementById('reward-form');
  const modalTitle = document.getElementById('reward-modal-title');
  if (!modal || !form) return;

  form.reset();
  document.getElementById('reward-id').value = '';
  document.getElementById('reward-active').checked = true;
  document.getElementById('reward-sort').value = (adminRewards.length + 1).toString();

  // Populate menu items dropdown
  populateRewardMenuSelect();

  if (rewardId) {
    const reward = adminRewards.find((r) => r.id === rewardId);
    if (reward) {
      modalTitle.textContent = 'Edit Reward Item';
      document.getElementById('reward-id').value = reward.id;
      document.getElementById('reward-title').value = reward.title || '';
      document.getElementById('reward-points').value = reward.pointsCost || 50;
      document.getElementById('reward-icon').value = reward.icon || 'gift';
      document.getElementById('reward-type').value = reward.rewardType || 'free_menu_item';
      document.getElementById('reward-menu-item').value = reward.menuItemId || '';
      document.getElementById('reward-discount-amount').value = reward.discountAmount || '';
      document.getElementById('reward-desc').value = reward.description || '';
      document.getElementById('reward-sort').value = reward.sortOrder || 1;
      document.getElementById('reward-active').checked = reward.active !== false;

      handleRewardTypeChange(reward.rewardType || 'free_menu_item');
    }
  } else {
    modalTitle.textContent = 'Create New Reward Item';
    handleRewardTypeChange('free_menu_item');
  }

  modal.classList.add('open');
  modal.style.display = 'flex';
};

/**
 * Edit reward helper
 */
window.editReward = (id) => {
  window.openRewardModal(id);
};

/**
 * Close modal
 */
window.closeRewardModal = () => {
  const modal = document.getElementById('reward-modal');
  if (modal) {
    modal.classList.remove('open');
    modal.style.display = 'none';
  }
};

/**
 * Delete reward
 */
window.deleteReward = async (id) => {
  const reward = adminRewards.find((r) => r.id === id);
  const title = reward ? reward.title : 'this reward item';
  if (!confirm(`Are you sure you want to permanently delete "${title}"?`)) return;

  try {
    await deleteDoc(doc(db, 'rewards', id));
    showToast('Reward item deleted.');
  } catch (err) {
    console.error('Error deleting reward:', err);
    alert('Failed to delete reward: ' + err.message);
  }
};

/**
 * Switch Loyalty Subnav Tabs
 */
window.switchLoyaltyTab = (tab) => {
  const tabRewards = document.getElementById('loyalty-tab-rewards');
  const tabTiers = document.getElementById('loyalty-tab-tiers');
  const tabRedemptions = document.getElementById('loyalty-tab-redemptions');
  const tabPromo = document.getElementById('loyalty-tab-promo');

  const btnRewards = document.getElementById('btn-loyalty-rewards-tab');
  const btnTiers = document.getElementById('btn-loyalty-tiers-tab');
  const btnRedemptions = document.getElementById('btn-loyalty-redemptions-tab');
  const btnPromo = document.getElementById('btn-loyalty-promo-tab');

  if (tabRewards) tabRewards.style.display = tab === 'rewards' ? 'block' : 'none';
  if (tabTiers) tabTiers.style.display = tab === 'tiers' ? 'block' : 'none';
  if (tabRedemptions) tabRedemptions.style.display = tab === 'redemptions' ? 'block' : 'none';
  if (tabPromo) tabPromo.style.display = tab === 'promo' ? 'block' : 'none';

  if (btnRewards) btnRewards.className = tab === 'rewards' ? 'btn-outline active' : 'btn-outline';
  if (btnTiers) btnTiers.className = tab === 'tiers' ? 'btn-outline active' : 'btn-outline';
  if (btnRedemptions) btnRedemptions.className = tab === 'redemptions' ? 'btn-outline active' : 'btn-outline';
  if (btnPromo) btnPromo.className = tab === 'promo' ? 'btn-outline active' : 'btn-outline';

  if (tab === 'promo') {
    window.loadPromotionConfig();
    window.loadPromotionAudits();
  }
};

/**
 * Populate Target Menu Items Select Box
 */
function populateRewardMenuSelect() {
  const select = document.getElementById('reward-menu-item');
  if (!select) return;

  let menuItems = [];
  if (window.adminMenuData) {
    menuItems = Object.entries(window.adminMenuData).map(([id, item]) => ({
      id,
      name: item.name || 'Unnamed Dish',
      price: item.price || 0
    }));
  } else if (state.menu && state.menu.length > 0) {
    menuItems = state.menu.map((m) => ({
      id: m.id,
      name: m.name,
      price: m.price
    }));
  }

  // Deduplicate and sort alphabetically
  menuItems.sort((a, b) => a.name.localeCompare(b.name));

  const optionsHtml = ['<option value="">-- Select Dish From Menu --</option>'];
  menuItems.forEach((item) => {
    optionsHtml.push(`<option value="${item.id}">${escapeHtml(item.name)} ($${Number(item.price).toFixed(2)})</option>`);
  });

  select.innerHTML = optionsHtml.join('');
}

/**
 * Handle Reward Type visibility toggle
 */
function handleRewardTypeChange(type) {
  const itemGroup = document.getElementById('reward-item-selector-group');
  const discountGroup = document.getElementById('reward-discount-group');
  const discountLabel = document.getElementById('reward-discount-label');

  if (type === 'free_menu_item') {
    if (itemGroup) itemGroup.style.display = 'block';
    if (discountGroup) discountGroup.style.display = 'none';
  } else if (type === 'discount_fixed') {
    if (itemGroup) itemGroup.style.display = 'none';
    if (discountGroup) discountGroup.style.display = 'block';
    if (discountLabel) discountLabel.textContent = 'Discount Amount ($)';
  } else if (type === 'discount_percent') {
    if (itemGroup) itemGroup.style.display = 'none';
    if (discountGroup) discountGroup.style.display = 'block';
    if (discountLabel) discountLabel.textContent = 'Discount Percentage (%)';
  }
}

/**
 * Bind form submit and type change events
 */
function bindRewardFormEvents() {
  const typeSelect = document.getElementById('reward-type');
  if (typeSelect && !typeSelect.dataset.bound) {
    typeSelect.dataset.bound = 'true';
    typeSelect.addEventListener('change', (e) => {
      handleRewardTypeChange(e.target.value);
    });
  }

  const form = document.getElementById('reward-form');
  if (form && !form.dataset.bound) {
    form.dataset.bound = 'true';
    form.addEventListener('submit', async (e) => {
      e.preventDefault();

      const rewardId = document.getElementById('reward-id').value;
      const title = document.getElementById('reward-title').value.trim();
      const pointsCost = Math.max(1, parseInt(document.getElementById('reward-points').value, 10) || 50);
      const icon = document.getElementById('reward-icon').value.trim() || 'gift';
      const rewardType = document.getElementById('reward-type').value;
      const menuItemId = document.getElementById('reward-menu-item').value || null;
      const discountAmount = parseFloat(document.getElementById('reward-discount-amount').value) || 0;
      const description = document.getElementById('reward-desc').value.trim();
      const sortOrder = parseInt(document.getElementById('reward-sort').value, 10) || 1;
      const active = document.getElementById('reward-active').checked;

      // Extract menu item name if selected
      let menuItemName = null;
      if (menuItemId) {
        const select = document.getElementById('reward-menu-item');
        const selectedOption = select.options[select.selectedIndex];
        if (selectedOption) {
          menuItemName = selectedOption.textContent.split(' ($')[0];
        }
      }

      const rewardData = {
        title,
        pointsCost,
        icon,
        rewardType,
        menuItemId,
        menuItemName,
        discountAmount,
        description,
        sortOrder,
        active,
        updatedAt: serverTimestamp()
      };

      try {
        if (rewardId) {
          await updateDoc(doc(db, 'rewards', rewardId), rewardData);
          showToast('Reward item updated successfully!');
        } else {
          rewardData.createdAt = serverTimestamp();
          await addDoc(collection(db, 'rewards'), rewardData);
          showToast('New reward item created successfully!');
        }
        window.closeRewardModal();
      } catch (err) {
        console.error('Error saving reward:', err);
        alert('Failed to save reward: ' + err.message);
      }
    });
  }
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ─── PHASE 5: POS PROMOTION MANAGER & REVIEW QR LOGS ───────────────

function getPromotionApiBase() {
  if (typeof window !== 'undefined' && window.POS_DEVICE_API_BASE) {
    return window.POS_DEVICE_API_BASE;
  }
  return 'https://us-central1-bigi-awasaana-staging.cloudfunctions.net/posApi';
}

let promoAuditsUnsub = null;

window.loadPromotionConfig = async () => {
  try {
    const apiBase = getPromotionApiBase();
    const res = await fetch(`${apiBase}/promotion/config`);
    if (!res.ok) return;
    const data = await res.json();
    if (data && data.config) {
      const c = data.config;
      const elEnabled = document.getElementById('promo-enabled');
      const elDiscount = document.getElementById('promo-discount-amount');
      const elReqPin = document.getElementById('promo-require-pin');
      const elPin = document.getElementById('promo-manager-pin');
      const elShowQr = document.getElementById('promo-show-qr');
      const elQrUrl = document.getElementById('promo-qr-url');

      if (elEnabled) elEnabled.checked = c.enabled !== false;
      if (elDiscount && typeof c.discountAmount === 'number') elDiscount.value = c.discountAmount.toFixed(2);
      if (elReqPin) elReqPin.checked = !!c.requireManagerPin;
      if (elPin && c.managerPin) elPin.value = c.managerPin;
      if (elShowQr) elShowQr.checked = c.showGoogleReviewQr !== false;
      if (elQrUrl && c.googleReviewUrl) elQrUrl.value = c.googleReviewUrl;

      const drinkBoxes = document.querySelectorAll('.promo-drink-checkbox');
      const eligibleIds = Array.isArray(c.eligibleDrinkIds) ? c.eligibleDrinkIds : [];
      drinkBoxes.forEach((cb) => {
        cb.checked = eligibleIds.length === 0 || eligibleIds.includes(cb.value);
      });
    }
  } catch (err) {
    console.warn('[PromoManager] Error loading config:', err);
  }
};

window.savePromotionConfig = async () => {
  try {
    const elEnabled = document.getElementById('promo-enabled');
    const elDiscount = document.getElementById('promo-discount-amount');
    const elReqPin = document.getElementById('promo-require-pin');
    const elPin = document.getElementById('promo-manager-pin');
    const elShowQr = document.getElementById('promo-show-qr');
    const elQrUrl = document.getElementById('promo-qr-url');

    const drinkBoxes = document.querySelectorAll('.promo-drink-checkbox:checked');
    const eligibleDrinkIds = Array.from(drinkBoxes).map((cb) => cb.value);

    const payload = {
      enabled: elEnabled ? elEnabled.checked : true,
      discountAmount: elDiscount ? parseFloat(elDiscount.value) || 2.00 : 2.00,
      eligibleDrinkIds,
      requireManagerPin: elReqPin ? elReqPin.checked : false,
      managerPin: elPin ? elPin.value.trim() : '1234',
      showGoogleReviewQr: elShowQr ? elShowQr.checked : true,
      googleReviewUrl: elQrUrl ? elQrUrl.value.trim() : 'https://g.page/r/CXEcJzTgaJCvEBE/review',
      updatedAt: Date.now()
    };

    const apiBase = getPromotionApiBase();
    const res = await fetch(`${apiBase}/promotion/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (res.ok) {
      showToast('POS Promotion settings saved successfully!');
    } else {
      const err = await res.json().catch(() => ({}));
      alert('Failed to save settings: ' + (err.error || res.statusText));
    }
  } catch (err) {
    console.error('[PromoManager] Error saving config:', err);
    alert('Error saving promotion settings: ' + err.message);
  }
};

window.loadPromotionAudits = () => {
  if (promoAuditsUnsub) promoAuditsUnsub();

  const tbody = document.getElementById('promo-audits-table-body');
  if (!tbody) return;

  try {
    const auditsQuery = query(collection(db, 'pos_promotion_audits'), orderBy('timestamp', 'desc'), limit(50));
    promoAuditsUnsub = onSnapshot(auditsQuery, (snapshot) => {
      if (snapshot.empty) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; color: var(--gray); padding: 16px;">No promotion actions recorded yet.</td></tr>';
        return;
      }

      let html = '';
      snapshot.forEach((d) => {
        const item = d.data();
        const dateStr = item.timestamp ? new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', month: 'short', day: 'numeric' }) : '—';
        const isApproved = item.action === 'APPROVE';
        const badgeColor = isApproved ? '#10B981' : '#EF4444';
        const badgeBg = isApproved ? '#ECFDF5' : '#FEF2F2';
        const actionLabel = isApproved ? 'APPROVED' : 'REJECTED';
        const rewardLabel = item.type === 'DISCOUNT' ? '$2.00 Discount' : (item.drinkName ? `Free ${item.drinkName}` : 'Free Drink');
        const approvedBy = item.approvedBy || item.rejectedBy || 'Cashier';
        const managerFlag = item.managerOverride ? '<span style="color: #F59E0B; font-weight: 600;">Yes (PIN)</span>' : '<span style="color: #6B7280;">No</span>';

        html += `
          <tr style="border-bottom: 1px solid #F3F4F6;">
            <td style="font-size: 12px; color: #6B7280; white-space: nowrap;">${escapeHtml(dateStr)}</td>
            <td style="font-family: monospace; font-size: 11px; color: #374151;">${escapeHtml((item.sessionId || '—').slice(-8))}</td>
            <td style="font-size: 12px; color: #374151;">${escapeHtml(item.deviceId || 'pixel8a_terminal_01')}</td>
            <td style="font-size: 13px; font-weight: 600; color: #111827;">${escapeHtml(rewardLabel)}</td>
            <td>
              <span style="display: inline-block; padding: 2px 8px; font-size: 11px; font-weight: 700; border-radius: 99px; background: ${badgeBg}; color: ${badgeColor}; border: 1px solid ${badgeColor}33;">
                ${actionLabel}
              </span>
            </td>
            <td style="font-size: 13px; color: #374151;">${escapeHtml(approvedBy)}</td>
            <td style="font-size: 12px;">${managerFlag}</td>
          </tr>
        `;
      });
      tbody.innerHTML = html;
    }, (err) => {
      console.warn('[PromoManager] Audits listener error:', err);
      tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; color: var(--gray); padding: 16px;">Failed to load logs.</td></tr>';
    });
  } catch (err) {
    console.warn('[PromoManager] Audits init error:', err);
  }
};

window.previewPromotionScreenModal = () => {
  const existingModal = document.getElementById('promo-preview-modal');
  if (existingModal) existingModal.remove();

  const qrUrl = (document.getElementById('promo-qr-url')?.value || 'https://g.page/r/CXEcJzTgaJCvEBE/review').trim();
  const discountVal = (document.getElementById('promo-discount-amount')?.value || '2.00').trim();

  const modal = document.createElement('div');
  modal.id = 'promo-preview-modal';
  modal.style.cssText = 'position: fixed; inset: 0; background: rgba(0, 0, 0, 0.7); display: flex; align-items: center; justify-content: center; z-index: 10000; padding: 16px;';
  
  modal.innerHTML = `
    <div style="background: #FFFFFF; border-radius: 8px; max-width: 900px; width: 100%; max-height: 90vh; overflow-y: auto; border: 1px solid #E5E7EB;">
      <div style="display: flex; justify-content: space-between; align-items: center; padding: 14px 20px; border-bottom: 1px solid #E5E7EB; background: #F9FAFB;">
        <div style="display: flex; align-items: center; gap: 8px;">
          <span style="font-weight: 700; font-size: 15px; color: #111827;">Pixel 8a Landscape Customer Display Preview</span>
          <span style="background: #FFF7ED; color: #F97316; font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 99px; border: 1px solid #FFEDD5;">Dedicated Promotion State</span>
        </div>
        <button type="button" onclick="window.closePromotionPreviewModal()" style="border: none; background: transparent; font-size: 20px; font-weight: 700; color: #6B7280; cursor: pointer;">&times;</button>
      </div>

      <!-- Simulated Pixel 8a 2424x1080 display container (Landscape) -->
      <div style="padding: 24px; background: #111827; display: flex; justify-content: center;">
        <div style="background: #FFFFFF; border-radius: 8px; width: 100%; max-width: 800px; aspect-ratio: 2424 / 1080; display: flex; flex-direction: column; padding: 20px 24px; box-sizing: border-box; overflow: hidden; border: 2px solid #374151;">
          <!-- Top Bar -->
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; border-bottom: 1px solid #F3F4F6; padding-bottom: 8px;">
            <div style="display: flex; align-items: center; gap: 8px;">
              <div style="width: 24px; height: 24px; background: #F97316; border-radius: 4px; display: flex; align-items: center; justify-content: center; color: #FFF; font-weight: 900; font-size: 13px;">B</div>
              <span style="font-weight: 800; font-size: 14px; letter-spacing: 0.5px; color: #111827;">BIGI AWASAANA</span>
            </div>
            <span style="font-size: 12px; font-weight: 700; color: #F97316; letter-spacing: 1px;">A SPECIAL OFFER FOR YOU</span>
          </div>

          <!-- 2-Column Content -->
          <div style="flex: 1; display: grid; grid-template-columns: 1.2fr 0.8fr; gap: 16px; align-items: center;">
            <!-- Left: Reward Options -->
            <div style="display: flex; flex-direction: column; gap: 8px;">
              <div style="border: 2px solid #F97316; background: #FFF7ED; border-radius: 6px; padding: 10px 14px; display: flex; justify-content: space-between; align-items: center;">
                <div>
                  <div style="font-weight: 800; font-size: 14px; color: #111827;">$${discountVal} OFF YOUR ORDER</div>
                  <div style="font-size: 11px; color: #4B5563;">Pre-tax discount applied instantly</div>
                </div>
                <span style="background: #F97316; color: #FFF; font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 4px;">SELECTED</span>
              </div>

              <div style="border: 1px solid #E5E7EB; background: #FFFFFF; border-radius: 6px; padding: 10px 14px; display: flex; justify-content: space-between; align-items: center;">
                <div>
                  <div style="font-weight: 700; font-size: 14px; color: #111827;">FREE DRINK</div>
                  <div style="font-size: 11px; color: #6B7280;">Choose Doogh, Chai, Soft Drink, Water</div>
                </div>
                <span style="border: 1px solid #D1D5DB; color: #374151; font-size: 11px; font-weight: 600; padding: 4px 10px; border-radius: 4px;">CHOOSE</span>
              </div>

              <div style="border: 1px solid #E5E7EB; background: #F9FAFB; border-radius: 6px; padding: 8px 14px; text-align: center; color: #6B7280; font-weight: 600; font-size: 12px;">
                NO THANKS (SKIP TO CHECKOUT)
              </div>
            </div>

            <!-- Right: Google Maps QR Code Card -->
            <div style="background: #F9FAFB; border: 1px solid #E5E7EB; border-radius: 6px; padding: 12px; display: flex; flex-direction: column; align-items: center; text-align: center;">
              <span style="font-size: 11px; font-weight: 800; color: #111827; margin-bottom: 6px; letter-spacing: 0.5px;">SHARE YOUR EXPERIENCE</span>
              <img src="https://api.qrserver.com/v1/create-qr-code/?size=120x120&data=${encodeURIComponent(qrUrl)}" alt="Google Maps QR" style="width: 100px; height: 100px; background: #FFF; border: 1px solid #D1D5DB; padding: 4px; border-radius: 4px; margin-bottom: 6px;">
              <span style="font-size: 10px; color: #6B7280; line-height: 1.2;">Scan with your phone to view Bigi Awasaana on Google Maps</span>
              <span style="font-size: 9px; color: #9CA3AF; margin-top: 4px; font-style: italic;">Reviews are strictly optional &amp; not required for rewards.</span>
            </div>
          </div>
        </div>
      </div>

      <div style="padding: 12px 20px; border-top: 1px solid #E5E7EB; display: flex; justify-content: flex-end;">
        <button type="button" class="btn-primary" onclick="window.closePromotionPreviewModal()" style="padding: 8px 18px; font-size: 13px; font-weight: 600; background: #111827; color: #FFF; border: none; border-radius: 4px; cursor: pointer;">Close Preview</button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);
};

window.closePromotionPreviewModal = () => {
  const m = document.getElementById('promo-preview-modal');
  if (m) m.remove();
};
