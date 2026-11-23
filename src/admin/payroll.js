/**
 * Bigi Awasaana — Admin Payroll, Pay Stubs, Square Sync & 2026 Tax Filings Module
 * Uses pure integer-cents engine from functions/payroll-engine.mjs.
 * Calls Cloud Functions when deployed, with transactional Firestore fallbacks
 * so local/serverless admin workflows execute reliably.
 */
import { db, app } from '../firebase.js';
import { auth } from '../auth.js';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  addDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  where,
  runTransaction,
  serverTimestamp,
  increment,
  Timestamp
} from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { escapeHtml } from './shared.js';
import { showToast } from './orders.js';
import {
  EMPLOYER_DEFAULTS,
  PAY_PERIODS_PER_YEAR,
  toCents,
  fromCents,
  formatMoney,
  splitCaliforniaShiftHours,
  calculateGrossToNet,
  buildCaPayStub,
  renderPayStubPrintableHtml,
  renderOfficialW2Html,
  renderOfficial1099NecHtml,
  renderOfficialForm941Html,
  renderOfficialCaDe9Html,
  renderOfficialForm940Html,
  aggregateQuarterlyFilings,
  buildPayrollCsv,
  isValidAbaRouting,
  buildNachaAchFile,
  normalizeSsn,
  formatSsnInput,
  maskSsn,
  getComplianceRules,
  inferDefaultTtoc,
  validateEmployeeWageCompliance,
  renderWageTheftNoticeHtml,
  renderSb294KnowYourRightsHtml
} from '../../functions/payroll-engine.mjs';

const payrollState = {
  initialized: false,
  listenersAttached: false,
  domBound: false,
  unsubs: [],
  activeTab: 'run',
  employees: [],
  runs: [],
  paystubs: [],
  timecards: [],
  modalSsnDigits: '',
  modalSsnLegacyOnly: false,
  modalSsnRevealed: false,
  liabilities: {},
  filings: [],
  config: { ...EMPLOYER_DEFAULTS },
  draftEntries: {},
  cardTipPoolCents: 0,
  lastSyncWarnings: [],
  squareTeamCache: [],
  taxYear: 2026,
  taxQuarter: Math.ceil((new Date().getMonth() + 1) / 3),
  editingEmployeeId: null,
  activeStubId: null,
  activeShiftEmpId: null,
  activeTimecardEditId: null,
  shiftSplitterRows: [],
  activeAchRunId: null,
  taxFormOverrides: {},
  editingFormOverride: null
};
window.payrollState = payrollState;

function toLocalYmd(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getQuarterFromDateStr(dateStr) {
  const m = Number(String(dateStr || '').slice(5, 7)) || 1;
  return Math.ceil(m / 3);
}

function getDefaultBiweeklyDates(offsetPeriods = 0) {
  const anchor = new Date(2026, 0, 5); // Monday anchor
  const today = new Date();
  const diffDays = Math.floor((today - anchor) / 86400000);
  let periodIdx = Math.floor(diffDays / 14) + offsetPeriods;
  let start = new Date(anchor.getTime() + periodIdx * 14 * 86400000);
  let end = new Date(start.getTime() + 13 * 86400000);

  // If current offset period extends into the future, roll back 1 cycle so drafted run reflects completed work
  if (offsetPeriods === 0 && end > today) {
    periodIdx -= 1;
    start = new Date(anchor.getTime() + periodIdx * 14 * 86400000);
    end = new Date(start.getTime() + 13 * 86400000);
  }

  // Pay date defaults to today or 5 days after period end, capped at today for past/current runs
  let payDate = new Date(end.getTime() + 5 * 86400000);
  if (payDate > today) {
    payDate = today;
  }

  return {
    periodStart: toLocalYmd(start),
    periodEnd: toLocalYmd(end),
    payDate: toLocalYmd(payDate)
  };
}

function isFunctionUnavailableError(err) {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  if ([
    'functions/permission-denied',
    'functions/unauthenticated',
    'functions/invalid-argument',
    'functions/failed-precondition'
  ].includes(code)) {
    return false;
  }
  return (
    code === 'functions/not-found' ||
    code === 'functions/unimplemented' ||
    code === 'functions/unavailable' ||
    code === 'functions/internal' ||
    msg.includes('not found') ||
    msg.includes('cors') ||
    msg.includes('failed to fetch') ||
    msg.includes('network')
  );
}

async function callCloudFn(fnName, payload) {
  const callable = httpsCallable(getFunctions(app), fnName);
  const res = await callable(payload);
  return res.data;
}

function downloadTextFile(filename, content, mimeType = 'text/csv;charset=utf-8;') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function getEmployerConfigForYear(year) {
  return {
    ...EMPLOYER_DEFAULTS,
    ...payrollState.config,
    taxYear: Number(year) || payrollState.config.taxYear || 2026
  };
}

function getPayFrequency() {
  const el = document.getElementById('payroll-pay-frequency');
  return (el && el.value) || payrollState.config.payFrequency || 'biweekly';
}

function ensureDraftEntry(emp) {
  if (!payrollState.draftEntries[emp.id]) {
    payrollState.draftEntries[emp.id] = {
      included: emp.status !== 'inactive',
      regularHours: emp.payType === 'salary' || emp.workerType === '1099' ? 0 : 0,
      overtimeHours: 0,
      doubleTimeHours: 0,
      mealPenaltyHours: 0,
      sickHoursUsed: 0,
      cardTips: 0,
      cashTips: 0,
      bonus: 0,
      reimbursement: 0,
      grossOverride: '',
      fitOverride: '',
      caPitOverride: '',
      paymentMethod: emp.paymentMethod || 'Direct Deposit',
      paymentStatus: 'confirmed_disbursed',
      paymentReference: '',
      shiftLogs: []
    };
  }
  return payrollState.draftEntries[emp.id];
}

function bindDomEventsOnce() {
  if (payrollState.domBound) return;
  payrollState.domBound = true;

  const freqEl = document.getElementById('payroll-pay-frequency');
  if (freqEl) {
    freqEl.addEventListener('change', () => {
      renderRunPayrollCards();
    });
  }

  const tipInput = document.getElementById('payroll-tip-pool-input');
  if (tipInput) {
    tipInput.addEventListener('input', () => {
      payrollState.cardTipPoolCents = toCents(tipInput.value || 0);
    });
  }

  const empFilter = document.getElementById('payroll-stubs-emp-filter');
  const yrFilter = document.getElementById('payroll-stubs-year-filter');
  if (empFilter) empFilter.addEventListener('change', renderPayStubsTab);
  if (yrFilter) yrFilter.addEventListener('change', renderPayStubsTab);

  const taxYearEl = document.getElementById('payroll-tax-year');
  const taxQuarterEl = document.getElementById('payroll-tax-quarter');
  if (taxYearEl) {
    taxYearEl.addEventListener('change', () => {
      payrollState.taxYear = Number(taxYearEl.value) || 2026;
      renderTaxesTab();
    });
  }
  if (taxQuarterEl) {
    taxQuarterEl.addEventListener('change', () => {
      payrollState.taxQuarter = Number(taxQuarterEl.value) || 1;
      renderTaxesTab();
    });
  }

  const empForm = document.getElementById('payroll-employee-form');
  if (empForm) empForm.addEventListener('submit', savePayrollEmployee);

  const workerTypeSel = document.getElementById('pe-worker-type');
  const payTypeSel = document.getElementById('pe-pay-type');
  const syncWorkerFieldVisibility = () => {
    const wt = workerTypeSel?.value || 'w2';
    const pt = payTypeSel?.value || 'hourly';
    const w4Block = document.getElementById('pe-w4-de4-block');
    const dedBlock = document.getElementById('pe-deductions-block');
    const hourlyWrap = document.getElementById('pe-hourly-wrap');
    const salaryWrap = document.getElementById('pe-salary-wrap');
    if (w4Block) w4Block.style.display = wt === '1099' ? 'none' : 'block';
    if (dedBlock) dedBlock.style.display = wt === '1099' ? 'none' : 'block';
    if (wt === '1099' && payTypeSel && payTypeSel.value !== 'contractor') {
      payTypeSel.value = 'contractor';
    }
    const effPayType = payTypeSel?.value || pt;
    if (hourlyWrap) hourlyWrap.style.display = effPayType === 'salary' ? 'none' : 'block';
    if (salaryWrap) salaryWrap.style.display = effPayType === 'salary' ? 'block' : 'none';
  };
  if (workerTypeSel) workerTypeSel.addEventListener('change', syncWorkerFieldVisibility);
  if (payTypeSel) payTypeSel.addEventListener('change', syncWorkerFieldVisibility);

  const filingForm = document.getElementById('payroll-filing-form');
  if (filingForm) filingForm.addEventListener('submit', saveTaxFilingRecord);

  const achForm = document.getElementById('payroll-ach-form');
  if (achForm) achForm.addEventListener('submit', submitNachaAchExport);

  const formEditorForm = document.getElementById('payroll-form-editor-form');
  if (formEditorForm) formEditorForm.addEventListener('submit', saveFormOverride);

  const settingsForm = document.getElementById('payroll-settings-form');
  if (settingsForm) settingsForm.addEventListener('submit', savePayrollSettings);

  const officialModal = document.getElementById('payroll-official-form-modal');
  if (officialModal) {
    officialModal.addEventListener('click', (e) => {
      if (e.target === officialModal) closeOfficialFormModal();
    });
  }

  const formEditorModal = document.getElementById('payroll-form-editor-modal');
  if (formEditorModal) {
    formEditorModal.addEventListener('click', (e) => {
      if (e.target === formEditorModal) closeFormEditorModal();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (officialModal && (officialModal.classList.contains('open') || officialModal.style.display !== 'none')) {
        closeOfficialFormModal();
      }
      if (formEditorModal && (formEditorModal.classList.contains('open') || formEditorModal.style.display !== 'none')) {
        closeFormEditorModal();
      }
    }
  });
}

function attachFirestoreListenersOnce() {
  if (payrollState.listenersAttached) return;
  payrollState.listenersAttached = true;

  try {
    const unsubConfig = onSnapshot(doc(db, 'settings', 'payrollConfig'), (snap) => {
      if (snap.exists()) {
        payrollState.config = { ...EMPLOYER_DEFAULTS, ...snap.data() };
      } else {
        payrollState.config = { ...EMPLOYER_DEFAULTS };
      }
      renderSettingsTab();
      renderRunPayrollCards();
    }, (err) => console.warn('payrollConfig listener notice:', err.message));
    payrollState.unsubs.push(unsubConfig);

    const empQ = query(collection(db, 'payroll_employees'), orderBy('fullName', 'asc'));
    const unsubEmp = onSnapshot(empQ, (snap) => {
      const list = [];
      snap.forEach(d => list.push({ id: d.id, ...d.data() }));
      payrollState.employees = list;
      renderRunPayrollCards();
      renderTeamTab();
      renderPayStubsTab();
      renderTaxesTab();
    }, (err) => console.warn('payroll_employees listener notice:', err.message));
    payrollState.unsubs.push(unsubEmp);

    const runQ = query(collection(db, 'payroll_runs'), orderBy('createdAt', 'desc'));
    const unsubRuns = onSnapshot(runQ, (snap) => {
      const list = [];
      snap.forEach(d => list.push({ id: d.id, ...d.data() }));
      payrollState.runs = list;
      renderPastRunsTable();
      renderTaxesTab();
    }, (err) => console.warn('payroll_runs listener notice:', err.message));
    payrollState.unsubs.push(unsubRuns);

    const stubQ = query(collection(db, 'payroll_paystubs'), orderBy('payDate', 'desc'));
    const unsubStubs = onSnapshot(stubQ, (snap) => {
      const list = [];
      snap.forEach(d => list.push({ id: d.id, ...d.data() }));
      payrollState.paystubs = list;
      renderPayStubsTab();
    }, (err) => console.warn('payroll_paystubs listener notice:', err.message));
    payrollState.unsubs.push(unsubStubs);

    const tcQ = query(collection(db, 'payroll_timecards'), orderBy('date', 'desc'));
    const unsubTimecards = onSnapshot(tcQ, (snap) => {
      const list = [];
      snap.forEach(d => list.push({ id: d.id, ...d.data() }));
      payrollState.timecards = list;
      if (payrollState.activeTab === 'timecards') {
        renderTimecardsTab();
      }
    }, (err) => console.warn('payroll_timecards listener notice:', err.message));
    payrollState.unsubs.push(unsubTimecards);

    const unsubLiab = onSnapshot(collection(db, 'payroll_tax_liabilities'), (snap) => {
      const map = {};
      snap.forEach(d => { map[d.id] = { id: d.id, ...d.data() }; });
      payrollState.liabilities = map;
      renderTaxesTab();
    }, (err) => console.warn('payroll_tax_liabilities listener notice:', err.message));
    payrollState.unsubs.push(unsubLiab);

    const unsubFilings = onSnapshot(collection(db, 'payroll_tax_filings'), (snap) => {
      const list = [];
      snap.forEach(d => list.push({ id: d.id, ...d.data() }));
      list.sort((a, b) => String(b.paymentDate || '').localeCompare(String(a.paymentDate || '')));
      payrollState.filings = list;
      renderTaxesTab();
    }, (err) => console.warn('payroll_tax_filings listener notice:', err.message));
    payrollState.unsubs.push(unsubFilings);

    const unsubOverrides = onSnapshot(collection(db, 'payroll_tax_form_overrides'), (snap) => {
      const map = {};
      snap.forEach(d => { map[d.id] = { id: d.id, ...d.data() }; });
      payrollState.taxFormOverrides = map;
      renderTaxesTab();
    }, (err) => console.warn('payroll_tax_form_overrides listener notice:', err.message));
    payrollState.unsubs.push(unsubOverrides);
  } catch (err) {
    console.warn('Payroll Firestore listener init notice:', err.message);
  }
}

export function hydratePayrollState(snapshot = {}) {
  if (snapshot.config) payrollState.config = { ...EMPLOYER_DEFAULTS, ...snapshot.config };
  if (Array.isArray(snapshot.employees)) payrollState.employees = snapshot.employees;
  if (Array.isArray(snapshot.runs)) payrollState.runs = snapshot.runs;
  if (Array.isArray(snapshot.paystubs)) payrollState.paystubs = snapshot.paystubs;
  if (snapshot.liabilities) payrollState.liabilities = snapshot.liabilities;
  if (Array.isArray(snapshot.filings)) payrollState.filings = snapshot.filings;
  if (typeof snapshot.cardTipPoolCents === 'number') payrollState.cardTipPoolCents = snapshot.cardTipPoolCents;
  if (snapshot.taxFormOverrides) payrollState.taxFormOverrides = snapshot.taxFormOverrides;
  if (snapshot.taxYear) payrollState.taxYear = Number(snapshot.taxYear);
  if (snapshot.taxQuarter) payrollState.taxQuarter = Number(snapshot.taxQuarter);

  renderSettingsTab();
  renderRunPayrollCards();
  renderPastRunsTable();
  renderTeamTab();
  renderPayStubsTab();
  renderTaxesTab();
}
window.hydratePayrollState = hydratePayrollState;

export function initPayrollModule() {
  bindDomEventsOnce();
  attachFirestoreListenersOnce();

  if (!payrollState.initialized) {
    payrollState.initialized = true;
    setPayrollPeriodPreset('current', true);
    const yrEl = document.getElementById('payroll-tax-year');
    const qEl = document.getElementById('payroll-tax-quarter');
    if (yrEl) yrEl.value = String(payrollState.taxYear);
    if (qEl) qEl.value = String(payrollState.taxQuarter);
    renderSettingsTab();
  }

  switchPayrollTab(payrollState.activeTab || 'run');
}
window.initPayrollModule = initPayrollModule;

export function setPayrollPeriodPreset(preset = 'current', silent = false) {
  const offset = preset === 'previous' ? -1 : 0;
  const dates = getDefaultBiweeklyDates(offset);
  const startEl = document.getElementById('payroll-period-start');
  const endEl = document.getElementById('payroll-period-end');
  const payEl = document.getElementById('payroll-pay-date');
  if (startEl) startEl.value = dates.periodStart;
  if (endEl) endEl.value = dates.periodEnd;
  if (payEl) payEl.value = dates.payDate;
  updatePeriodStripDisplay();
  if (!silent) {
    showToast(`Period set to ${dates.periodStart} through ${dates.periodEnd}`);
  }
}
window.setPayrollPeriodPreset = setPayrollPeriodPreset;

function formatShortDate(iso) {
  if (!iso) return '';
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const m = months[parseInt(parts[1], 10) - 1] || parts[1];
  const d = parseInt(parts[2], 10);
  return `${m} ${d}`;
}

export function updatePeriodStripDisplay() {
  const startEl = document.getElementById('payroll-period-start');
  const endEl = document.getElementById('payroll-period-end');
  const payEl = document.getElementById('payroll-pay-date');
  const freqEl = document.getElementById('payroll-pay-frequency');
  const display = document.getElementById('pr-strip-dates-display');
  const badge = document.getElementById('pr-strip-cycle-badge');

  if (freqEl && badge) {
    const txt = freqEl.options[freqEl.selectedIndex]?.text || 'Biweekly';
    badge.textContent = txt.split(' ')[0];
  }
  if (display && startEl && endEl) {
    const s = startEl.value ? formatShortDate(startEl.value) : '---';
    const e = endEl.value ? formatShortDate(endEl.value) : '---';
    const yr = startEl.value ? startEl.value.split('-')[0] : '2026';
    const p = payEl && payEl.value ? ` · Payday: ${formatShortDate(payEl.value)}, ${yr}` : `, ${yr}`;
    display.textContent = `${s} – ${e}${p}`;
  }
}
window.updatePeriodStripDisplay = updatePeriodStripDisplay;

export function togglePayrollDateControls(force = null) {
  const drawer = document.getElementById('payroll-date-controls-drawer');
  const btn = document.getElementById('pr-btn-toggle-dates');
  if (!drawer) return;
  const isHidden = drawer.style.display === 'none' || drawer.classList.contains('hidden');
  const shouldOpen = force !== null ? force : isHidden;
  if (shouldOpen) {
    drawer.style.display = 'block';
    drawer.classList.remove('hidden');
    if (btn) btn.classList.add('active');
  } else {
    drawer.style.display = 'none';
    drawer.classList.add('hidden');
    if (btn) btn.classList.remove('active');
  }
}
window.togglePayrollDateControls = togglePayrollDateControls;

export function switchPayrollTab(tabName) {
  const validTabs = ['run', 'timecards', 'stubs', 'team', 'taxes', 'settings'];
  const target = validTabs.includes(tabName) ? tabName : 'run';
  payrollState.activeTab = target;

  validTabs.forEach((t) => {
    const panel = document.getElementById(`payroll-tab-${t}`);
    const btn = document.getElementById(`btn-payroll-tab-${t}`);
    if (panel) panel.style.display = t === target ? 'block' : 'none';
    if (btn) btn.classList.toggle('active', t === target);
  });

  if (target === 'run') {
    renderRunPayrollCards();
    renderPastRunsTable();
  } else if (target === 'timecards') {
    renderTimecardsTab();
  } else if (target === 'stubs') {
    renderPayStubsTab();
  } else if (target === 'team') {
    renderTeamTab();
  } else if (target === 'taxes') {
    renderTaxesTab();
  } else if (target === 'settings') {
    renderSettingsTab();
  }
}
window.switchPayrollTab = switchPayrollTab;

/* ============================================================================
 * 1. RUN PAYROLL TAB + SQUARE SYNC + LIVE GROSS-TO-NET ENGINE
 * ========================================================================== */

function computePreviewLineItems() {
  const payDate = document.getElementById('payroll-pay-date')?.value || toLocalYmd(new Date());
  const taxYear = Number(String(payDate).slice(0, 4)) || 2026;
  const employerConfig = getEmployerConfigForYear(taxYear);
  const payFrequency = getPayFrequency();

  const activeWorkers = payrollState.employees.filter(e => e.status !== 'inactive');
  const items = [];
  for (const emp of activeWorkers) {
    const entry = ensureDraftEntry(emp);
    if (!entry.included) continue;
    const calcEntry = {
      regularHours: Number(entry.regularHours) || 0,
      overtimeHours: Number(entry.overtimeHours) || 0,
      doubleTimeHours: Number(entry.doubleTimeHours) || 0,
      mealPenaltyHours: Number(entry.mealPenaltyHours) || 0,
      sickHoursUsed: Number(entry.sickHoursUsed) || 0,
      cardTips: Number(entry.cardTips) || 0,
      cashTips: Number(entry.cashTips) || 0,
      bonus: Number(entry.bonus) || 0,
      reimbursement: Number(entry.reimbursement) || 0,
      paymentMethod: entry.paymentMethod || emp.paymentMethod || 'Direct Deposit',
      paymentStatus: entry.paymentStatus || 'confirmed_disbursed',
      paymentReference: entry.paymentReference || ''
    };
    if (entry.grossOverride !== '' && entry.grossOverride !== null && entry.grossOverride !== undefined) {
      calcEntry.grossOverride = Number(entry.grossOverride) || 0;
    }
    if (entry.fitOverride !== '' && entry.fitOverride !== null && entry.fitOverride !== undefined) {
      calcEntry.fitOverride = Number(entry.fitOverride) || 0;
    }
    if (entry.caPitOverride !== '' && entry.caPitOverride !== null && entry.caPitOverride !== undefined) {
      calcEntry.caPitOverride = Number(entry.caPitOverride) || 0;
    }
    const priorYtd = (emp.ytd && emp.ytd[String(taxYear)]) || {};
    const li = calculateGrossToNet({
      employee: emp,
      entry: calcEntry,
      employerConfig,
      taxYear: Number(taxYear || employerConfig.taxYear || 2026),
      payFrequency,
      priorYtd
    });
    items.push({ emp, entry, calcEntry, lineItem: li });
  }
  return { items, payDate, taxYear, payFrequency, employerConfig };
}

function renderCardMetricsHtml(li) {
  const cashTipsTaken = li.postTaxDeductions?.cashTipsTakenCents || 0;
  const sickAvail = li.sickLeave?.availableBalanceHours ?? 0;
  return `
    <div class="pr-metric"><span>Gross</span><strong>${formatMoney(li.grossCents)}</strong></div>
    <div class="pr-metric"><span>EE Taxes</span><strong>-${formatMoney(li.employeeTaxes.totalCents)}</strong></div>
    <div class="pr-metric"><span>Pre/Post Ded</span><strong>-${formatMoney(li.preTaxDeductions.totalCents + Math.max(0, li.postTaxDeductions.totalCents - cashTipsTaken))}</strong></div>
    <div class="pr-metric"><span>ER Taxes</span><strong>${formatMoney(li.employerTaxes.totalCents)}</strong></div>
    <div class="pr-metric"><span>Sick Bal</span><strong>${sickAvail}h</strong></div>
    <div class="pr-metric pr-metric-net"><span>Check / ACH</span><strong>${formatMoney(li.cashDisbursementCents)}</strong></div>
  `;
}

function updateRunSummaryBar(previewItems) {
  const summaryEl = document.getElementById('payroll-run-summary');
  if (!summaryEl) return;

  let grossCents = 0;
  let eeTaxCents = 0;
  let erTaxCents = 0;
  let netCents = 0;
  let cashDisbCents = 0;

  for (const { lineItem } of previewItems) {
    grossCents += lineItem.grossCents;
    eeTaxCents += lineItem.employeeTaxes.totalCents;
    erTaxCents += lineItem.employerTaxes.totalCents;
    netCents += lineItem.netPayCents;
    cashDisbCents += lineItem.cashDisbursementCents;
  }

  const totalCostCents = grossCents + erTaxCents;
  updateExecutivePaydayCockpit(previewItems);
  summaryEl.innerHTML = `
    <div class="pr-sum-item"><span class="pr-sum-label">Included Workers</span><strong class="pr-sum-val">${previewItems.length}</strong></div>
    <div class="pr-sum-item"><span class="pr-sum-label">Total Gross</span><strong class="pr-sum-val">${formatMoney(grossCents)}</strong></div>
    <div class="pr-sum-item"><span class="pr-sum-label">Employee Taxes</span><strong class="pr-sum-val">${formatMoney(eeTaxCents)}</strong></div>
    <div class="pr-sum-item"><span class="pr-sum-label">Employer Taxes</span><strong class="pr-sum-val">${formatMoney(erTaxCents)}</strong></div>
    <div class="pr-sum-item"><span class="pr-sum-label">Net Check/ACH Out</span><strong class="pr-sum-val pr-accent">${formatMoney(cashDisbCents)}</strong></div>
    <div class="pr-sum-item"><span class="pr-sum-label">Total Labor Cost</span><strong class="pr-sum-val">${formatMoney(totalCostCents)}</strong></div>
  `;
}

export function renderRunPayrollCards() {
  const container = document.getElementById('payroll-run-cards');
  if (!container) return;

  const activeWorkers = payrollState.employees.filter(e => e.status !== 'inactive');
  const tipBadge = document.getElementById('payroll-tip-pool-input');
  if (tipBadge && document.activeElement !== tipBadge) {
    tipBadge.value = fromCents(payrollState.cardTipPoolCents).toFixed(2);
  }

  if (activeWorkers.length === 0) {
    container.innerHTML = `
      <div class="crm-panel" style="text-align: center; padding: 32px 20px;">
        <h3 style="margin: 0 0 8px 0; font-size: 16px;">No Active Team Members Yet</h3>
        <p style="margin: 0 0 18px 0; color: var(--text-muted); font-size: 13.5px;">
          Add W-2 employees or 1099 contractors manually, or import active staff directly from your Square Team directory.
        </p>
        <div style="display: flex; gap: 10px; justify-content: center; flex-wrap: wrap;">
          <button type="button" class="btn-primary" onclick="window.openEmployeeModal()">Add Team Member</button>
          <button type="button" class="btn-outline" onclick="window.importSquareTeamToPayroll()">Import from Square Team</button>
        </div>
      </div>
    `;
    updateRunSummaryBar([]);
    return;
  }

  const payDate = document.getElementById('payroll-pay-date')?.value || toLocalYmd(new Date());
  const taxYear = Number(String(payDate).slice(0, 4)) || 2026;
  const employerConfig = getEmployerConfigForYear(taxYear);
  const payFrequency = getPayFrequency();

  const htmlParts = [];
  for (const emp of activeWorkers) {
    const entry = ensureDraftEntry(emp);
    const calcEntry = {
      regularHours: Number(entry.regularHours) || 0,
      overtimeHours: Number(entry.overtimeHours) || 0,
      doubleTimeHours: Number(entry.doubleTimeHours) || 0,
      mealPenaltyHours: Number(entry.mealPenaltyHours) || 0,
      sickHoursUsed: Number(entry.sickHoursUsed) || 0,
      cardTips: Number(entry.cardTips) || 0,
      cashTips: Number(entry.cashTips) || 0,
      bonus: Number(entry.bonus) || 0,
      reimbursement: Number(entry.reimbursement) || 0,
      paymentMethod: entry.paymentMethod || emp.paymentMethod || 'Direct Deposit',
      paymentStatus: entry.paymentStatus || 'confirmed_disbursed',
      paymentReference: entry.paymentReference || ''
    };
    if (entry.grossOverride !== '' && entry.grossOverride !== null && entry.grossOverride !== undefined) {
      calcEntry.grossOverride = Number(entry.grossOverride) || 0;
    }
    if (entry.fitOverride !== '' && entry.fitOverride !== null && entry.fitOverride !== undefined) {
      calcEntry.fitOverride = Number(entry.fitOverride) || 0;
    }
    if (entry.caPitOverride !== '' && entry.caPitOverride !== null && entry.caPitOverride !== undefined) {
      calcEntry.caPitOverride = Number(entry.caPitOverride) || 0;
    }

    const priorYtd = (emp.ytd && emp.ytd[String(taxYear)]) || {};
    const li = calculateGrossToNet({
      employee: emp,
      entry: calcEntry,
      employerConfig,
      taxYear: Number(taxYear || employerConfig.taxYear || 2026),
      payFrequency,
      priorYtd
    });

    const is1099 = emp.workerType === '1099';
    const isSalary = emp.payType === 'salary' && !is1099;
    const rateLabel = isSalary
      ? `$${Number(emp.annualSalary || 0).toLocaleString()}/yr`
      : `$${Number(emp.hourlyRate || 0).toFixed(2)}/hr`;
    const typeLabel = is1099 ? '1099 Contractor' : isSalary ? 'W-2 Salary' : 'W-2 Hourly';
    const sickAvail = emp.sickLeaveAvailableHours ?? emp.sickLeaveBalanceHours ?? (emp.sickLeavePolicy === 'frontload_40' ? 40 : 0);

    htmlParts.push(`
      <div class="payroll-worker-card ${entry.included ? '' : 'is-excluded'}" data-emp-id="${escapeHtml(emp.id)}">
        <div class="pr-card-head">
          <label class="pr-worker-toggle">
            <input type="checkbox" ${entry.included ? 'checked' : ''} onchange="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'included', this.checked, true)">
            <div>
              <div class="pr-worker-name">${escapeHtml(emp.fullName)}</div>
              <div class="pr-worker-sub">${escapeHtml(emp.role || 'Staff')} &middot; ${escapeHtml(typeLabel)} &middot; ${escapeHtml(rateLabel)}</div>
            </div>
          </label>
          <div class="pr-card-actions">
            ${!isSalary && !is1099 ? `<button type="button" class="btn-outline btn-sm" onclick="window.openShiftSplitterModal('${escapeHtml(emp.id)}')">Split Shifts (CA OT)</button>` : ''}
            <button type="button" class="btn-outline btn-sm" onclick="window.openEmployeeModal('${escapeHtml(emp.id)}')">Edit W-4/Ded</button>
            <button type="button" class="btn-outline btn-sm pr-btn-toggle-drawer" onclick="window.toggleWorkerDrawer('${escapeHtml(emp.id)}')">
              <span>Payout &amp; Overrides</span>
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
            </button>
          </div>
        </div>

        <!-- Sleek High-Density Numeric Cockpit Row -->
        <div class="pr-hours-matrix">
          ${!isSalary && !is1099 ? `
            <div class="pr-num-col">
              <span class="pr-num-label">REG HRS</span>
              <input type="number" step="0.25" min="0" class="pr-num-input" value="${Number(entry.regularHours) || 0}" oninput="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'regularHours', this.value)">
            </div>
            <div class="pr-num-col">
              <span class="pr-num-label">OT (1.5x)</span>
              <input type="number" step="0.25" min="0" class="pr-num-input" value="${Number(entry.overtimeHours) || 0}" oninput="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'overtimeHours', this.value)">
            </div>
            <div class="pr-num-col">
              <span class="pr-num-label">DT (2.0x)</span>
              <input type="number" step="0.25" min="0" class="pr-num-input" value="${Number(entry.doubleTimeHours) || 0}" oninput="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'doubleTimeHours', this.value)">
            </div>
            <div class="pr-num-col">
              <span class="pr-num-label">MEAL PEN</span>
              <input type="number" step="1" min="0" class="pr-num-input" value="${Number(entry.mealPenaltyHours) || 0}" oninput="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'mealPenaltyHours', this.value)">
            </div>
            <div class="pr-num-col">
              <span class="pr-num-label">SICK (${sickAvail}h)</span>
              <input type="number" step="0.25" min="0" class="pr-num-input" value="${Number(entry.sickHoursUsed) || 0}" oninput="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'sickHoursUsed', this.value)">
            </div>
            <div class="pr-num-col">
              <span class="pr-num-label">CARD TIPS ($)</span>
              <input type="number" step="0.01" min="0" class="pr-num-input" value="${Number(entry.cardTips) || 0}" oninput="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'cardTips', this.value)">
            </div>
            <div class="pr-num-col">
              <span class="pr-num-label">CASH TIPS ($)</span>
              <input type="number" step="0.01" min="0" class="pr-num-input" value="${Number(entry.cashTips) || 0}" oninput="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'cashTips', this.value)">
            </div>
            <div class="pr-num-col">
              <span class="pr-num-label">BONUS ($)</span>
              <input type="number" step="0.01" min="0" class="pr-num-input" value="${Number(entry.bonus) || 0}" oninput="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'bonus', this.value)">
            </div>
          ` : ''}

          ${isSalary ? `
            <div class="pr-num-col" style="grid-column: span 2;">
              <span class="pr-num-label">SALARY OVERRIDE ($)</span>
              <input type="number" step="0.01" min="0" class="pr-num-input" placeholder="${fromCents(Math.round((Number(emp.annualSalary || 0) * 100) / (PAY_PERIODS_PER_YEAR[payFrequency] || 26))).toFixed(2)}" value="${escapeHtml(entry.grossOverride)}" oninput="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'grossOverride', this.value)">
            </div>
            <div class="pr-num-col">
              <span class="pr-num-label">SICK (${sickAvail}h)</span>
              <input type="number" step="0.25" min="0" class="pr-num-input" value="${Number(entry.sickHoursUsed) || 0}" oninput="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'sickHoursUsed', this.value)">
            </div>
            <div class="pr-num-col">
              <span class="pr-num-label">BONUS ($)</span>
              <input type="number" step="0.01" min="0" class="pr-num-input" value="${Number(entry.bonus) || 0}" oninput="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'bonus', this.value)">
            </div>
          ` : ''}

          ${is1099 ? `
            <div class="pr-num-col">
              <span class="pr-num-label">HOURS WORKED</span>
              <input type="number" step="0.25" min="0" class="pr-num-input" value="${Number(entry.regularHours) || 0}" oninput="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'regularHours', this.value)">
            </div>
            <div class="pr-num-col" style="grid-column: span 2;">
              <span class="pr-num-label">FIXED FEE OVERRIDE ($)</span>
              <input type="number" step="0.01" min="0" class="pr-num-input" placeholder="Optional flat fee" value="${escapeHtml(entry.grossOverride)}" oninput="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'grossOverride', this.value)">
            </div>
            <div class="pr-num-col">
              <span class="pr-num-label">BONUS ($)</span>
              <input type="number" step="0.01" min="0" class="pr-num-input" value="${Number(entry.bonus) || 0}" oninput="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'bonus', this.value)">
            </div>
          ` : ''}
        </div>

        <!-- Collapsible Drawer for Disbursement & Advanced Tax Overrides -->
        <div id="pr-drawer-${escapeHtml(emp.id)}" class="pr-worker-drawer" style="display: none;">
          <div class="pr-drawer-grid">
            <label class="pr-field">
              <span>Payout Method</span>
              <select class="crm-select" onchange="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'paymentMethod', this.value)">
                <option value="Direct Deposit" ${(entry.paymentMethod || emp.paymentMethod) === 'Direct Deposit' ? 'selected' : ''}>Direct Deposit (ACH)</option>
                <option value="Business Check" ${(entry.paymentMethod || emp.paymentMethod) === 'Business Check' ? 'selected' : ''}>Business Check</option>
                <option value="Cash / Zelle" ${(entry.paymentMethod || emp.paymentMethod) === 'Cash / Zelle' ? 'selected' : ''}>Cash / Zelle</option>
              </select>
            </label>
            <label class="pr-field">
              <span>Disbursement Status</span>
              <select class="crm-select" onchange="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'paymentStatus', this.value)">
                <option value="confirmed_disbursed" ${entry.paymentStatus === 'confirmed_disbursed' ? 'selected' : ''}>Confirmed &amp; Disbursed</option>
                <option value="transfer_initiated" ${entry.paymentStatus === 'transfer_initiated' ? 'selected' : ''}>Transfer Initiated / Pending</option>
                <option value="ready_for_pickup" ${entry.paymentStatus === 'ready_for_pickup' ? 'selected' : ''}>Ready for Pickup</option>
              </select>
            </label>
            <label class="pr-field">
              <span>Payment Ref / Check #</span>
              <input type="text" class="crm-input" placeholder="e.g. Check #1042" value="${escapeHtml(entry.paymentReference || '')}" oninput="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'paymentReference', this.value)">
            </label>
            ${!is1099 ? `
              <label class="pr-field">
                <span>FIT Override ($)</span>
                <input type="number" step="0.01" min="0" class="crm-input" placeholder="Auto: ${formatMoney(li.employeeTaxes.federalIncomeCents)}" value="${escapeHtml(entry.fitOverride)}" oninput="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'fitOverride', this.value)">
              </label>
              <label class="pr-field">
                <span>CA PIT Override ($)</span>
                <input type="number" step="0.01" min="0" class="crm-input" placeholder="Auto: ${formatMoney(li.employeeTaxes.caPitCents)}" value="${escapeHtml(entry.caPitOverride)}" oninput="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'caPitOverride', this.value)">
              </label>
            ` : ''}
            <label class="pr-field">
              <span>Reimb Non-Tax ($)</span>
              <input type="number" step="0.01" min="0" class="crm-input" value="${Number(entry.reimbursement) || 0}" oninput="window.onPayrollEntryChange('${escapeHtml(emp.id)}', 'reimbursement', this.value)">
            </label>
          </div>
        </div>

        <div class="pr-card-metrics" id="pr-metrics-${escapeHtml(emp.id)}">
          ${renderCardMetricsHtml(li)}
        </div>
      </div>
    `);
  }

  container.innerHTML = htmlParts.join('');
  const preview = computePreviewLineItems();
  updateRunSummaryBar(preview.items);
}
window.renderRunPayrollCards = renderRunPayrollCards;

export function toggleWorkerDrawer(empId) {
  const drawer = document.getElementById(`pr-drawer-${empId}`);
  if (!drawer) return;
  const isHidden = drawer.style.display === 'none';
  drawer.style.display = isHidden ? 'block' : 'none';
}
window.toggleWorkerDrawer = toggleWorkerDrawer;

export function onPayrollEntryChange(empId, field, rawVal, fullRedraw = false) {
  const emp = payrollState.employees.find(e => e.id === empId);
  if (!emp) return;
  const entry = ensureDraftEntry(emp);

  if (field === 'included') {
    entry.included = Boolean(rawVal);
  } else if (field === 'grossOverride' || field === 'fitOverride' || field === 'caPitOverride') {
    entry[field] = rawVal === '' ? '' : Number(rawVal);
  } else if (field === 'paymentMethod' || field === 'paymentStatus' || field === 'paymentReference') {
    entry[field] = String(rawVal || '');
  } else {
    entry[field] = Math.max(0, Number(rawVal) || 0);
  }

  if (fullRedraw) {
    renderRunPayrollCards();
    return;
  }

  const card = document.querySelector(`.payroll-worker-card[data-emp-id="${CSS.escape(empId)}"]`);
  const metricsEl = card ? card.querySelector(`#pr-metrics-${CSS.escape(empId)}`) : null;
  const payDate = document.getElementById('payroll-pay-date')?.value || toLocalYmd(new Date());
  const taxYear = Number(String(payDate).slice(0, 4)) || 2026;
  const employerConfig = getEmployerConfigForYear(taxYear);
  const payFrequency = getPayFrequency();
  const priorYtd = (emp.ytd && emp.ytd[String(taxYear)]) || {};

  const calcEntry = {
    regularHours: Number(entry.regularHours) || 0,
    overtimeHours: Number(entry.overtimeHours) || 0,
    doubleTimeHours: Number(entry.doubleTimeHours) || 0,
    mealPenaltyHours: Number(entry.mealPenaltyHours) || 0,
    sickHoursUsed: Number(entry.sickHoursUsed) || 0,
    cardTips: Number(entry.cardTips) || 0,
    cashTips: Number(entry.cashTips) || 0,
    bonus: Number(entry.bonus) || 0,
    reimbursement: Number(entry.reimbursement) || 0,
    paymentMethod: entry.paymentMethod || emp.paymentMethod || 'Direct Deposit',
    paymentStatus: entry.paymentStatus || 'confirmed_disbursed',
    paymentReference: entry.paymentReference || ''
  };
  if (entry.grossOverride !== '' && entry.grossOverride !== null && entry.grossOverride !== undefined) {
    calcEntry.grossOverride = Number(entry.grossOverride) || 0;
  }
  if (entry.fitOverride !== '' && entry.fitOverride !== null && entry.fitOverride !== undefined) {
    calcEntry.fitOverride = Number(entry.fitOverride) || 0;
  }
  if (entry.caPitOverride !== '' && entry.caPitOverride !== null && entry.caPitOverride !== undefined) {
    calcEntry.caPitOverride = Number(entry.caPitOverride) || 0;
  }

  const li = calculateGrossToNet({
    employee: emp,
    entry: calcEntry,
    employerConfig,
    payFrequency,
    priorYtd
  });

  if (metricsEl) metricsEl.innerHTML = renderCardMetricsHtml(li);
  const preview = computePreviewLineItems();
  updateRunSummaryBar(preview.items);
}
window.onPayrollEntryChange = onPayrollEntryChange;

export async function syncPayrollSquareData() {
  const periodStart = document.getElementById('payroll-period-start')?.value;
  const periodEnd = document.getElementById('payroll-period-end')?.value;
  if (!periodStart || !periodEnd) {
    showToast('Select Period Start and Period End dates first.', true);
    return;
  }

  const btn = document.getElementById('btn-payroll-sync-square');
  const noticeEl = document.getElementById('payroll-sync-notice');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Syncing...';
  }

  try {
    let data;
    try {
      data = await callCloudFn('syncSquarePayrollData', { periodStart, periodEnd });
    } catch (err) {
      if (!isFunctionUnavailableError(err)) throw err;
      // Direct Firestore order tip aggregation fallback
      const startTs = Timestamp.fromDate(new Date(`${periodStart}T00:00:00-08:00`));
      const endTs = Timestamp.fromDate(new Date(`${periodEnd}T23:59:59-08:00`));
      const ordSnap = await getDocs(
        query(collection(db, 'orders'), where('createdAt', '>=', startTs), where('createdAt', '<=', endTs))
      );
      let firestoreCardTipsCents = 0;
      ordSnap.forEach((d) => {
        const o = d.data();
        if (o.status === 'canceled') return;
        const t = typeof o.tipCents === 'number' ? o.tipCents : Math.round((Number(o.tip) || 0) * 100);
        firestoreCardTipsCents += Math.max(0, t);
      });
      data = {
        periodStart,
        periodEnd,
        teamMembers: [],
        timecards: [],
        memberSummaries: [],
        cardTipPoolCents: firestoreCardTipsCents,
        firestoreCardTipsCents,
        squarePosTipsCents: 0,
        warnings: ['Cloud Functions not deployed yet — pulled website card tips from Firestore orders. Deploy Functions to sync Square timecards.']
      };
    }

    payrollState.cardTipPoolCents = Number(data.cardTipPoolCents) || 0;
    payrollState.lastSyncWarnings = data.warnings || [];
    if (Array.isArray(data.teamMembers) && data.teamMembers.length) {
      payrollState.squareTeamCache = data.teamMembers;
    }

    // Populate Square timecards into matching workers (matched by squareTeamMemberId or exact name)
    let matchedCount = 0;
    for (const ms of (data.memberSummaries || [])) {
      const sqMember = (data.teamMembers || []).find(tm => tm.id === ms.teamMemberId);
      const emp = payrollState.employees.find(e =>
        (e.squareTeamMemberId && e.squareTeamMemberId === ms.teamMemberId) ||
        (sqMember && e.fullName && e.fullName.trim().toLowerCase() === sqMember.fullName.trim().toLowerCase())
      );
      if (emp) {
        const entry = ensureDraftEntry(emp);
        entry.regularHours = ms.regularHours || 0;
        entry.overtimeHours = ms.overtimeHours || 0;
        entry.doubleTimeHours = ms.doubleTimeHours || 0;
        entry.mealPenaltyHours = ms.mealPenaltyHours || 0;
        entry.cashTips = ms.cashTips || 0;
        matchedCount++;
      }
    }

    const tipInput = document.getElementById('payroll-tip-pool-input');
    if (tipInput) tipInput.value = fromCents(payrollState.cardTipPoolCents).toFixed(2);

    if (noticeEl) {
      const msg = `Synced ${matchedCount} timecard summaries · Card Tip Pool: ${formatMoney(payrollState.cardTipPoolCents)} (Site: ${formatMoney(data.firestoreCardTipsCents || 0)} + POS: ${formatMoney(data.squarePosTipsCents || 0)})`;
      const warn = payrollState.lastSyncWarnings.length ? ` | Notice: ${payrollState.lastSyncWarnings[0]}` : '';
      noticeEl.textContent = msg + warn;
    }

    renderRunPayrollCards();
    showToast(`Synced tips (${formatMoney(payrollState.cardTipPoolCents)}) and ${matchedCount} timecards.`);
  } catch (err) {
    console.error('Square sync error:', err);
    showToast(err.message || 'Failed to sync Square payroll data.', true);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Sync Square Timecards & Tips';
    }
  }
}
window.syncPayrollSquareData = syncPayrollSquareData;

export function distributeCardTips(mode = 'hours') {
  const tipInput = document.getElementById('payroll-tip-pool-input');
  const poolCents = tipInput ? toCents(tipInput.value || 0) : payrollState.cardTipPoolCents;
  payrollState.cardTipPoolCents = poolCents;

  if (poolCents <= 0) {
    showToast('Card Tip Pool is $0.00. Enter an amount or sync Square first.', true);
    return;
  }

  const eligible = payrollState.employees.filter(e => {
    const entry = ensureDraftEntry(e);
    return e.status !== 'inactive' && e.workerType !== '1099' && entry.included;
  });

  if (eligible.length === 0) {
    showToast('No included W-2 employees to distribute tips to.', true);
    return;
  }

  const weights = eligible.map(e => {
    const entry = ensureDraftEntry(e);
    if (mode === 'even') return 1;
    return Math.max(0, (Number(entry.regularHours) || 0) + (Number(entry.overtimeHours) || 0) + (Number(entry.doubleTimeHours) || 0));
  });
  const totalWeight = weights.reduce((s, w) => s + w, 0);
  if (totalWeight <= 0) {
    if (mode === 'hours') {
      showToast('No hours entered yet — distributing tips evenly instead.');
      return distributeCardTips('even');
    }
    return;
  }

  let allocatedCents = 0;
  eligible.forEach((emp, idx) => {
    const entry = ensureDraftEntry(emp);
    let shareCents;
    if (idx === eligible.length - 1) {
      shareCents = Math.max(0, poolCents - allocatedCents);
    } else {
      shareCents = Math.round((poolCents * weights[idx]) / totalWeight);
      allocatedCents += shareCents;
    }
    entry.cardTips = fromCents(shareCents);
  });

  renderRunPayrollCards();
  showToast(`Distributed ${formatMoney(poolCents)} across ${eligible.length} W-2 workers.`);
}
window.distributeCardTips = distributeCardTips;

async function approvePayrollRunClientFallback({ periodStart, periodEnd, payDate, payFrequency, entries, syncToExpenses }) {
  const taxYear = Number(String(payDate).slice(0, 4)) || 2026;
  const quarter = getQuarterFromDateStr(payDate);
  const randHex = Math.random().toString(16).slice(2, 8);
  const runId = `run_${payDate}_${randHex}`;

  const employerConfig = getEmployerConfigForYear(taxYear);

  return runTransaction(db, async (tx) => {
    const empSnaps = [];
    for (const item of entries) {
      if (!item.employeeId) continue;
      const empRef = doc(db, 'payroll_employees', item.employeeId);
      const snap = await tx.get(empRef);
      if (snap.exists()) {
        empSnaps.push({ ref: empRef, id: snap.id, data: snap.data(), entry: item.entry || item });
      }
    }
    if (empSnaps.length === 0) {
      throw new Error('No matching workers found in payroll_employees.');
    }

    const lineItems = [];
    const stubs = [];
    let totalGrossCents = 0;
    let totalPreTaxCents = 0;
    let totalEmployeeTaxesCents = 0;
    let totalPostTaxCents = 0;
    let totalNetPayCents = 0;
    let totalCashDisbursementCents = 0;
    let totalEmployerTaxesCents = 0;
    let fed941DepositCents = 0;
    let futaCents = 0;
    let caPitSdiCents = 0;
    let caUiEttCents = 0;

    for (const { ref, id, data: empData, entry } of empSnaps) {
      const priorYtd = (empData.ytd && empData.ytd[String(taxYear)]) || {};
      const lineItem = calculateGrossToNet({
        employee: { id, ...empData },
        entry,
        employerConfig,
        taxYear: Number(taxYear || employerConfig.taxYear || 2026),
        payFrequency: payFrequency || employerConfig.payFrequency,
        priorYtd
      });

      lineItems.push(lineItem);
      totalGrossCents += lineItem.grossCents;
      totalPreTaxCents += lineItem.preTaxDeductions.totalCents;
      totalEmployeeTaxesCents += lineItem.employeeTaxes.totalCents;
      totalPostTaxCents += lineItem.postTaxDeductions.totalCents;
      totalNetPayCents += lineItem.netPayCents;
      totalCashDisbursementCents += lineItem.cashDisbursementCents;
      totalEmployerTaxesCents += lineItem.employerTaxes.totalCents;

      fed941DepositCents +=
        lineItem.employeeTaxes.federalIncomeCents +
        lineItem.employeeTaxes.socialSecurityCents +
        lineItem.employerTaxes.socialSecurityCents +
        lineItem.employeeTaxes.medicareCents +
        lineItem.employerTaxes.medicareCents +
        lineItem.employeeTaxes.additionalMedicareCents;
      futaCents += lineItem.employerTaxes.futaCents;
      caPitSdiCents += lineItem.employeeTaxes.caPitCents + lineItem.employeeTaxes.caSdiCents;
      caUiEttCents += lineItem.employerTaxes.caSuiCents + lineItem.employerTaxes.caEttCents;

      const stub = buildCaPayStub({
        run: { id: runId, status: 'approved', periodStart, payPeriodStart: periodStart, periodEnd, payDate, payFrequency },
        employee: { id, ...empData },
        lineItem,
        employerConfig,
        priorYtd
      });
      stubs.push({ stub, empRef: ref, lineItem, priorYtd });
    }

    const runDoc = {
      id: runId,
      periodStart,
      periodEnd,
      payDate,
      taxYear,
      quarter,
      payFrequency: payFrequency || employerConfig.payFrequency,
      status: 'approved',
      workerCount: lineItems.length,
      totals: {
        grossCents: totalGrossCents,
        preTaxDeductionsCents: totalPreTaxCents,
        employeeTaxesCents: totalEmployeeTaxesCents,
        postTaxDeductionsCents: totalPostTaxCents,
        netPayCents: totalNetPayCents,
        cashDisbursementCents: totalCashDisbursementCents,
        employerTaxesCents: totalEmployerTaxesCents,
        totalLaborCostCents: totalGrossCents + totalEmployerTaxesCents,
        fed941DepositCents,
        futaCents,
        caPitSdiCents,
        caUiEttCents
      },
      lineItems,
      approvedBy: 'admin_web',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };

    const shouldSyncExpense = syncToExpenses !== undefined ? Boolean(syncToExpenses) : Boolean(employerConfig.autoSyncExpenses);
    let expenseDocId = null;
    if (shouldSyncExpense) {
      const expRef = doc(db, 'expenses', `payroll_${runId}`);
      expenseDocId = expRef.id;
      runDoc.linkedExpenseId = expenseDocId;
      tx.set(expRef, {
        vendor: 'Bigi Awasaana Payroll',
        category: 'payroll',
        date: payDate,
        total: (totalGrossCents + totalEmployerTaxesCents) / 100,
        status: 'confirmed',
        payrollRunId: runId,
        items: [
          {
            name: `Gross Wages (${periodStart} to ${periodEnd})`,
            quantity: 1,
            unitPrice: totalGrossCents / 100,
            lineTotal: totalGrossCents / 100,
            category: 'payroll'
          },
          {
            name: `Employer Payroll Taxes (${periodStart} to ${periodEnd})`,
            quantity: 1,
            unitPrice: totalEmployerTaxesCents / 100,
            lineTotal: totalEmployerTaxesCents / 100,
            category: 'payroll'
          }
        ],
        confirmedAt: Timestamp.fromDate(new Date(`${payDate}T12:00:00-08:00`)),
        createdAt: serverTimestamp()
      });
    }

    tx.set(doc(db, 'payroll_runs', runId), runDoc);

    for (const s of stubs) {
      const stubRef = doc(db, 'payroll_paystubs', s.stub.stubNumber);
      tx.set(stubRef, {
        ...s.stub,
        employeeId: s.stub.employee.id,
        taxYear,
        quarter,
        emailedAt: null,
        createdAt: serverTimestamp()
      });

      const li = s.lineItem;
      const py = s.priorYtd;
      const nextYtd = {
        gross: fromCents(toCents(py.gross || 0) + li.grossCents),
        ficaWages: fromCents(toCents(py.ficaWages || 0) + (li.taxableWages.ficaCents || 0)),
        futaWages: fromCents(toCents(py.futaWages || 0) + (li.taxableWages.ficaCents || 0)),
        caUiWages: fromCents(toCents(py.caUiWages || 0) + (li.taxableWages.ficaCents || 0)),
        federalIncome: fromCents(toCents(py.federalIncome || 0) + li.employeeTaxes.federalIncomeCents),
        socialSecurity: fromCents(toCents(py.socialSecurity || 0) + li.employeeTaxes.socialSecurityCents),
        medicare: fromCents(toCents(py.medicare || 0) + li.employeeTaxes.medicareCents + li.employeeTaxes.additionalMedicareCents),
        caPit: fromCents(toCents(py.caPit || 0) + li.employeeTaxes.caPitCents),
        caSdi: fromCents(toCents(py.caSdi || 0) + li.employeeTaxes.caSdiCents),
        netPay: fromCents(toCents(py.netPay || 0) + li.netPayCents)
      };

      const empUpdate = {
        [`ytd.${taxYear}`]: nextYtd,
        updatedAt: serverTimestamp()
      };
      if (li.sickLeave && typeof li.sickLeave.availableBalanceHours === 'number') {
        empUpdate.sickLeaveAvailableHours = li.sickLeave.availableBalanceHours;
      }

      tx.update(s.empRef, empUpdate);
    }

    const liabRef = doc(db, 'payroll_tax_liabilities', `${taxYear}-Q${quarter}`);
    tx.set(liabRef, {
      taxYear,
      quarter,
      fed941AccruedCents: increment(fed941DepositCents),
      futaAccruedCents: increment(futaCents),
      caPitSdiAccruedCents: increment(caPitSdiCents),
      caUiEttAccruedCents: increment(caUiEttCents),
      updatedAt: serverTimestamp()
    }, { merge: true });

    return { runId, workerCount: lineItems.length, expenseDocId, totals: runDoc.totals };
  });
}

export async function handleApprovePayrollRun() {
  const periodStart = document.getElementById('payroll-period-start')?.value;
  const periodEnd = document.getElementById('payroll-period-end')?.value;
  const payDate = document.getElementById('payroll-pay-date')?.value;
  const payFrequency = getPayFrequency();
  const syncToExpenses = document.getElementById('payroll-sync-expenses-chk')?.checked ?? true;

  if (!periodStart || !periodEnd || !payDate) {
    showToast('Period Start, Period End, and Pay Date are required.', true);
    return;
  }

  const preview = computePreviewLineItems();
  if (preview.items.length === 0) {
    showToast('Include at least one worker before approving payroll.', true);
    return;
  }

  const positiveWorkers = preview.items.filter(x => x.lineItem.grossCents > 0);
  if (positiveWorkers.length === 0) {
    showToast('Enter hours, salary, or compensation > $0.00 for at least one worker.', true);
    return;
  }

  const payload = {
    periodStart,
    periodEnd,
    payDate,
    payFrequency,
    syncToExpenses,
    entries: preview.items.map(x => ({ employeeId: x.emp.id, entry: x.calcEntry }))
  };

  const btn = document.getElementById('btn-approve-payroll-run');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Processing...';
  }

  try {
    let result;
    try {
      result = await callCloudFn('approvePayrollRun', payload);
    } catch (err) {
      if (!isFunctionUnavailableError(err)) throw err;
      result = await approvePayrollRunClientFallback(payload);
    }
    showToast(`Approved payroll run ${result.runId} (${result.workerCount} CA § 226 stubs issued).`);
    payrollState.draftEntries = {};
    renderRunPayrollCards();
    switchPayrollTab('stubs');
  } catch (err) {
    console.error('Approve payroll error:', err);
    showToast(err.message || 'Failed to approve payroll run.', true);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Approve Payroll & Issue Pay Stubs';
    }
  }
}
window.handleApprovePayrollRun = handleApprovePayrollRun;

export function renderPastRunsTable() {
  const tbody = document.getElementById('payroll-runs-tbody');
  if (!tbody) return;

  if (payrollState.runs.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:20px;">No payroll runs recorded yet.</td></tr>';
    return;
  }

  tbody.innerHTML = payrollState.runs.map((run) => {
    const t = run.totals || {};
    const status = run.status || 'approved';
    const badgeClass = status === 'paid' ? 'status-completed' : status === 'void' ? 'status-canceled' : 'status-pending';
    return `
      <tr>
        <td data-label="Pay Date"><strong>${escapeHtml(run.payDate || '')}</strong></td>
        <td data-label="Period">${escapeHtml(run.periodStart || '')} to ${escapeHtml(run.periodEnd || '')}</td>
        <td data-label="Workers">${Number(run.workerCount || 0)}</td>
        <td data-label="Gross Pay">${formatMoney(t.grossCents)}</td>
        <td data-label="Net Check/ACH">${formatMoney(t.cashDisbursementCents)}</td>
        <td data-label="Status"><span class="status-badge ${badgeClass}">${escapeHtml(status.toUpperCase())}</span></td>
        <td data-label="Actions">
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn-outline btn-sm" onclick="window.downloadRunCsv('${escapeHtml(run.id)}')">CSV</button>
            ${status !== 'void' ? `<button type="button" class="btn-outline btn-sm" onclick="window.openNachaAchModal('${escapeHtml(run.id)}')">NACHA</button>` : ''}
            ${status === 'approved' ? `<button type="button" class="btn-outline btn-sm" onclick="window.markRunPaid('${escapeHtml(run.id)}')">Mark Paid</button>` : ''}
            ${status !== 'void' ? `<button type="button" class="btn-outline btn-sm" onclick="window.emailPayStubs('${escapeHtml(run.id)}')">Email Stubs</button>` : ''}
            ${status === 'approved' ? `<button type="button" class="btn-outline btn-sm" style="color:#ef4444;border-color:rgba(239,68,68,0.4);" onclick="window.voidPayrollRunAction('${escapeHtml(run.id)}')">Void</button>` : ''}
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

export async function markRunPaid(runId) {
  try {
    await updateDoc(doc(db, 'payroll_runs', runId), {
      status: 'paid',
      paidAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    showToast(`Marked run ${runId} as Paid.`);
  } catch (err) {
    showToast(err.message || 'Failed to mark run paid.', true);
  }
}
window.markRunPaid = markRunPaid;

async function voidPayrollRunClientFallback(runId) {
  const runRef = doc(db, 'payroll_runs', runId);
  await runTransaction(db, async (tx) => {
    const runSnap = await tx.get(runRef);
    if (!runSnap.exists()) throw new Error('Payroll run not found.');
    const run = runSnap.data();
    if (run.status === 'void') throw new Error('Payroll run is already voided.');

    const taxYear = run.taxYear || Number(String(run.payDate || '').slice(0, 4)) || 2026;
    const quarter = run.quarter || getQuarterFromDateStr(run.payDate);

    const empReads = [];
    for (const li of (run.lineItems || [])) {
      if (!li.employeeId) continue;
      const eRef = doc(db, 'payroll_employees', li.employeeId);
      const eSnap = await tx.get(eRef);
      empReads.push({ eRef, eSnap, li });
    }

    const clampZero = (c) => Math.max(0, c);
    for (const { eRef, eSnap, li } of empReads) {
      if (!eSnap.exists()) continue;
      const py = (eSnap.data().ytd && eSnap.data().ytd[String(taxYear)]) || {};
      tx.update(eRef, {
        [`ytd.${taxYear}`]: {
          gross: fromCents(clampZero(toCents(py.gross || 0) - li.grossCents)),
          ficaWages: fromCents(clampZero(toCents(py.ficaWages || 0) - (li.taxableWages?.ficaCents || 0))),
          futaWages: fromCents(clampZero(toCents(py.futaWages || 0) - (li.taxableWages?.ficaCents || 0))),
          caUiWages: fromCents(clampZero(toCents(py.caUiWages || 0) - (li.taxableWages?.ficaCents || 0))),
          federalIncome: fromCents(clampZero(toCents(py.federalIncome || 0) - (li.employeeTaxes?.federalIncomeCents || 0))),
          socialSecurity: fromCents(clampZero(toCents(py.socialSecurity || 0) - (li.employeeTaxes?.socialSecurityCents || 0))),
          medicare: fromCents(clampZero(toCents(py.medicare || 0) - (li.employeeTaxes?.medicareCents || 0) - (li.employeeTaxes?.additionalMedicareCents || 0))),
          caPit: fromCents(clampZero(toCents(py.caPit || 0) - (li.employeeTaxes?.caPitCents || 0))),
          caSdi: fromCents(clampZero(toCents(py.caSdi || 0) - (li.employeeTaxes?.caSdiCents || 0))),
          netPay: fromCents(clampZero(toCents(py.netPay || 0) - li.netPayCents))
        },
        updatedAt: serverTimestamp()
      });
    }

    const totals = run.totals || {};
    tx.set(doc(db, 'payroll_tax_liabilities', `${taxYear}-Q${quarter}`), {
      fed941AccruedCents: increment(-(totals.fed941DepositCents || 0)),
      futaAccruedCents: increment(-(totals.futaCents || 0)),
      caPitSdiAccruedCents: increment(-(totals.caPitSdiCents || 0)),
      caUiEttAccruedCents: increment(-(totals.caUiEttCents || 0)),
      updatedAt: serverTimestamp()
    }, { merge: true });

    if (run.linkedExpenseId) {
      tx.delete(doc(db, 'expenses', run.linkedExpenseId));
    }

    tx.update(runRef, {
      status: 'void',
      voidedAt: serverTimestamp(),
      voidedBy: 'admin_web'
    });
  });

  const stubSnaps = await getDocs(query(collection(db, 'payroll_paystubs'), where('runId', '==', runId)));
  for (const sDoc of stubSnaps.docs) {
    await updateDoc(sDoc.ref, { status: 'void' });
  }
}

export async function voidPayrollRunAction(runId) {
  if (!window.confirm(`Void payroll run ${runId}? This will reverse YTD wages, tax liabilities, pay stubs, and any synced expense record.`)) {
    return;
  }
  try {
    try {
      await callCloudFn('voidPayrollRun', { runId });
    } catch (err) {
      if (!isFunctionUnavailableError(err)) throw err;
      await voidPayrollRunClientFallback(runId);
    }
    showToast(`Payroll run ${runId} voided and YTD reversed.`);
  } catch (err) {
    console.error('Void run error:', err);
    showToast(err.message || 'Failed to void payroll run.', true);
  }
}
window.voidPayrollRunAction = voidPayrollRunAction;

export function downloadRunCsv(runId) {
  const run = payrollState.runs.find(r => r.id === runId);
  if (!run) {
    showToast('Payroll run not found.', true);
    return;
  }
  const csv = buildPayrollCsv('run', run);
  downloadTextFile(`bigi-payroll-${run.payDate || runId}.csv`, csv);
  showToast('Downloaded Payroll Run CSV.');
}
window.downloadRunCsv = downloadRunCsv;

/* ============================================================================
 * NACHA ACH DIRECT DEPOSIT FILE GENERATOR MODAL
 * ========================================================================== */

export function openNachaAchModal(runId) {
  const run = payrollState.runs.find(r => r.id === runId);
  if (!run) return;
  payrollState.activeAchRunId = runId;

  const modal = document.getElementById('payroll-ach-modal');
  const workersWrap = document.getElementById('payroll-ach-workers');
  if (!modal || !workersWrap) return;

  const positiveItems = (run.lineItems || []).filter(li => (li.cashDisbursementCents || 0) > 0);
  workersWrap.innerHTML = positiveItems.length
    ? positiveItems.map(li => `
      <div class="pr-ach-row">
        <div>
          <strong>${escapeHtml(li.employeeName)}</strong>
          <div style="font-size:12px;color:var(--text-muted);">Net Payout: ${formatMoney(li.cashDisbursementCents)}</div>
        </div>
        <div class="pr-ach-inputs">
          <input type="text" class="crm-input ach-w-routing" data-emp-id="${escapeHtml(li.employeeId)}" maxlength="9" placeholder="9-digit Routing #" inputmode="numeric">
          <input type="text" class="crm-input ach-w-account" data-emp-id="${escapeHtml(li.employeeId)}" maxlength="17" placeholder="Account #" inputmode="numeric">
          <select class="crm-select ach-w-type" data-emp-id="${escapeHtml(li.employeeId)}">
            <option value="checking">Checking</option>
            <option value="savings">Savings</option>
          </select>
        </div>
      </div>
    `).join('')
    : '<p style="color:var(--text-muted);">No workers with positive net payout in this run.</p>';

  modal.style.display = 'flex';
  modal.classList.add('open');
}
window.openNachaAchModal = openNachaAchModal;

export function closeNachaAchModal() {
  const modal = document.getElementById('payroll-ach-modal');
  if (!modal) return;
  modal.classList.remove('open');
  modal.style.display = 'none';
}
window.closeNachaAchModal = closeNachaAchModal;

function submitNachaAchExport(e) {
  e.preventDefault();
  const run = payrollState.runs.find(r => r.id === payrollState.activeAchRunId);
  if (!run) return;

  const origRouting = document.getElementById('ach-company-routing')?.value.trim();
  const bankName = document.getElementById('ach-bank-name')?.value.trim() || 'Originating Bank';
  const companyEin = document.getElementById('ach-company-ein')?.value.trim() || '000000000';

  if (!isValidAbaRouting(origRouting)) {
    showToast('Company bank routing number must be a valid 9-digit ABA routing number.', true);
    return;
  }

  const workerBankMap = {};
  document.querySelectorAll('.ach-w-routing').forEach((inp) => {
    const empId = inp.getAttribute('data-emp-id');
    const routing = inp.value.trim();
    const accEl = document.querySelector(`.ach-w-account[data-emp-id="${CSS.escape(empId)}"]`);
    const typeEl = document.querySelector(`.ach-w-type[data-emp-id="${CSS.escape(empId)}"]`);
    const account = accEl ? accEl.value.trim() : '';
    if (routing && account) {
      workerBankMap[empId] = {
        routingNumber: routing,
        accountNumber: account,
        accountType: typeEl ? typeEl.value : 'checking'
      };
    }
  });

  try {
    const ach = buildNachaAchFile(run, {
      routingNumber: origRouting,
      companyName: payrollState.config.legalName || 'Bigi Awasaana',
      bankName,
      ein: companyEin
    }, workerBankMap);
    downloadTextFile(`bigi-ach-ppd-${run.payDate || run.id}.ach`, ach.content, 'text/plain;charset=utf-8;');
    closeNachaAchModal();
    showToast(`Generated NACHA PPD file (${ach.entryCount} deposits, total ${formatMoney(ach.totalCreditCents)}).`);
  } catch (err) {
    showToast(err.message || 'Failed to build NACHA ACH file.', true);
  }
}

/* ============================================================================
 * CALIFORNIA SHIFT OVERTIME SPLITTER MODAL
 * ========================================================================== */

function renderShiftSplitterRows() {
  const wrap = document.getElementById('payroll-shift-rows');
  const summaryEl = document.getElementById('payroll-shift-preview');
  if (!wrap) return;

  wrap.innerHTML = payrollState.shiftSplitterRows.map((row, idx) => `
    <div class="pr-shift-row">
      <label class="pr-field"><span>Work Date</span><input type="date" value="${escapeHtml(row.date)}" onchange="window.updateShiftRow(${idx}, 'date', this.value)"></label>
      <label class="pr-field"><span>Hours Worked</span><input type="number" step="0.25" min="0" max="24" value="${Number(row.hours) || 0}" onchange="window.updateShiftRow(${idx}, 'hours', this.value)"></label>
      <label class="pr-field"><span>Cash Tips ($)</span><input type="number" step="0.01" min="0" value="${Number(row.cashTips) || 0}" onchange="window.updateShiftRow(${idx}, 'cashTips', this.value)"></label>
      <label class="pr-field" style="justify-content:center;">
        <span>Meal Pen</span>
        <input type="checkbox" ${row.mealPenalty ? 'checked' : ''} onchange="window.updateShiftRow(${idx}, 'mealPenalty', this.checked)">
      </label>
      <button type="button" class="btn-outline btn-sm" onclick="window.removeShiftRow(${idx})">Remove</button>
    </div>
  `).join('');

  if (summaryEl) {
    const split = splitCaliforniaShiftHours(payrollState.shiftSplitterRows);
    summaryEl.innerHTML = `
      <strong>CA Split Preview:</strong>
      Reg: ${split.regularHours.toFixed(2)}h &middot;
      OT (1.5x): ${split.overtimeHours.toFixed(2)}h &middot;
      DT (2.0x): ${split.doubleTimeHours.toFixed(2)}h &middot;
      Meal Pen: ${split.mealPenaltyHours.toFixed(2)}h
    `;
  }
}

export function openShiftSplitterModal(empId) {
  const emp = payrollState.employees.find(e => e.id === empId);
  if (!emp) return;
  payrollState.activeShiftEmpId = empId;

  const entry = ensureDraftEntry(emp);
  const periodStart = document.getElementById('payroll-period-start')?.value || toLocalYmd(new Date());
  payrollState.shiftSplitterRows = (entry.shiftLogs && entry.shiftLogs.length)
    ? entry.shiftLogs.map(r => ({ ...r }))
    : [
        { date: periodStart, hours: 8, cashTips: 0, mealPenalty: false }
      ];

  const titleEl = document.getElementById('payroll-shift-worker-name');
  if (titleEl) titleEl.textContent = emp.fullName;

  renderShiftSplitterRows();
  const modal = document.getElementById('payroll-shift-modal');
  if (modal) {
    modal.style.display = 'flex';
    modal.classList.add('open');
  }
}
window.openShiftSplitterModal = openShiftSplitterModal;

export function closeShiftSplitterModal() {
  const modal = document.getElementById('payroll-shift-modal');
  if (!modal) return;
  modal.classList.remove('open');
  modal.style.display = 'none';
}
window.closeShiftSplitterModal = closeShiftSplitterModal;

export function addShiftSplitterRow() {
  const last = payrollState.shiftSplitterRows[payrollState.shiftSplitterRows.length - 1];
  let nextDateStr = toLocalYmd(new Date());
  if (last?.date) {
    const d = new Date(`${last.date}T12:00:00`);
    d.setDate(d.getDate() + 1);
    nextDateStr = toLocalYmd(d);
  }
  payrollState.shiftSplitterRows.push({ date: nextDateStr, hours: 8, cashTips: 0, mealPenalty: false });
  renderShiftSplitterRows();
}
window.addShiftSplitterRow = addShiftSplitterRow;

export function updateShiftRow(idx, field, val) {
  const row = payrollState.shiftSplitterRows[idx];
  if (!row) return;
  if (field === 'mealPenalty') row.mealPenalty = Boolean(val);
  else if (field === 'date') row.date = val;
  else row[field] = Math.max(0, Number(val) || 0);
  renderShiftSplitterRows();
}
window.updateShiftRow = updateShiftRow;

export function removeShiftRow(idx) {
  payrollState.shiftSplitterRows.splice(idx, 1);
  if (payrollState.shiftSplitterRows.length === 0) {
    const start = document.getElementById('payroll-period-start')?.value || toLocalYmd(new Date());
    payrollState.shiftSplitterRows.push({ date: start, hours: 0, cashTips: 0, mealPenalty: false });
  }
  renderShiftSplitterRows();
}
window.removeShiftRow = removeShiftRow;

export function applyShiftSplitter() {
  const emp = payrollState.employees.find(e => e.id === payrollState.activeShiftEmpId);
  if (!emp) return;
  const entry = ensureDraftEntry(emp);
  const split = splitCaliforniaShiftHours(payrollState.shiftSplitterRows);
  const cashTips = payrollState.shiftSplitterRows.reduce((s, r) => s + (Number(r.cashTips) || 0), 0);

  entry.shiftLogs = payrollState.shiftSplitterRows.map(r => ({ ...r }));
  entry.regularHours = split.regularHours;
  entry.overtimeHours = split.overtimeHours;
  entry.doubleTimeHours = split.doubleTimeHours;
  entry.mealPenaltyHours = split.mealPenaltyHours;
  entry.cashTips = Math.round(cashTips * 100) / 100;

  closeShiftSplitterModal();
  renderRunPayrollCards();
  showToast(`Applied CA overtime split for ${emp.fullName}.`);
}
window.applyShiftSplitter = applyShiftSplitter;

/* ============================================================================
 * 2. PAY STUBS TAB (CA LABOR CODE § 226)
 * ========================================================================== */

export function renderPayStubsTab() {
  const tbody = document.getElementById('payroll-stubs-tbody');
  const empFilter = document.getElementById('payroll-stubs-emp-filter');
  const yrFilter = document.getElementById('payroll-stubs-year-filter');
  if (!tbody) return;

  if (empFilter) {
    const prev = empFilter.value || 'all';
    empFilter.innerHTML = '<option value="all">All Team Members</option>' +
      payrollState.employees.map(e => `<option value="${escapeHtml(e.id)}">${escapeHtml(e.fullName)}</option>`).join('');
    empFilter.value = prev;
  }

  const selEmp = empFilter?.value || 'all';
  const selYear = yrFilter?.value || 'all';

  const filtered = payrollState.paystubs.filter((s) => {
    if (s.status === 'void') return false;
    if (selEmp !== 'all' && (s.employee?.id || s.employeeId) !== selEmp) return false;
    if (selYear !== 'all' && String(s.taxYear || String(s.payDate || '').slice(0, 4)) !== selYear) return false;
    return true;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:24px;">No active pay stubs match the current filter.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered.map((stub) => {
    const stubId = stub.id || stub.stubNumber;
    const emailedText = stub.emailedAt ? 'Emailed' : 'Not Emailed';
    return `
      <tr>
        <td data-label="Stub #"><strong>${escapeHtml(stub.stubNumber)}</strong></td>
        <td data-label="Pay Date">${escapeHtml(stub.payDate || '')}</td>
        <td data-label="Period">${escapeHtml(stub.payPeriodStart || '')} to ${escapeHtml(stub.payPeriodEnd || '')}</td>
        <td data-label="Employee">${escapeHtml(stub.employee?.fullName || '')}</td>
        <td data-label="Gross Pay">${formatMoney(stub.grossCents)}</td>
        <td data-label="Check / ACH">${formatMoney(stub.cashDisbursementCents)}<div style="font-size:11px;color:var(--text-muted);">${emailedText}</div></td>
        <td data-label="Actions">
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn-outline btn-sm" onclick="window.openPayStubModal('${escapeHtml(stubId)}')">View / PDF</button>
            <button type="button" class="btn-outline btn-sm" onclick="window.emailPayStubs(null, '${escapeHtml(stubId)}')">Email</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

export function openPayStubModal(stubId) {
  const stub = payrollState.paystubs.find(s => (s.id || s.stubNumber) === stubId);
  if (!stub) return;
  payrollState.activeStubId = stubId;

  const bodyEl = document.getElementById('payroll-stub-printable');
  const modal = document.getElementById('payroll-stub-modal');
  if (bodyEl) bodyEl.innerHTML = renderPayStubPrintableHtml(stub);
  if (modal) {
    modal.style.display = 'flex';
    modal.classList.add('open');
  }
}
window.openPayStubModal = openPayStubModal;
window.buildCaPayStub = buildCaPayStub;
window.renderPayStubPrintableHtml = renderPayStubPrintableHtml;

export function closePayStubModal() {
  const modal = document.getElementById('payroll-stub-modal');
  if (!modal) return;
  modal.classList.remove('open');
  modal.style.display = 'none';
}
window.closePayStubModal = closePayStubModal;

export function printActivePayStub() {
  window.print();
}
window.printActivePayStub = printActivePayStub;

export async function emailPayStubs(runId = null, stubId = null) {
  const targetRun = runId || null;
  const targetStub = stubId || payrollState.activeStubId || null;
  if (!targetRun && !targetStub) {
    showToast('Select a payroll run or pay stub to email.', true);
    return;
  }

  try {
    const res = await callCloudFn('sendPayStubEmails', { runId: targetRun, stubId: targetStub });
    const skipMsg = (res.skipped && res.skipped.length) ? ` Skipped (missing email): ${res.skipped.join(', ')}` : '';
    showToast(`Emailed ${res.sentCount || 0} pay stub(s).${skipMsg}`);
  } catch (err) {
    if (isFunctionUnavailableError(err)) {
      showToast('Email delivery requires Firebase Cloud Functions to be deployed (`firebase deploy --only functions`). Use View / PDF to print or save as PDF right now.', true);
      return;
    }
    showToast(err.message || 'Failed to email pay stub(s).', true);
  }
}
window.emailPayStubs = emailPayStubs;

/* ============================================================================
 * 3. TEAM & DEDUCTIONS TAB (W-2, 1099, W-4 2026, CA DE 4)
 * ========================================================================== */

export function renderTeamTab() {
  renderMobileTeamCards();
  const tbody = document.getElementById('payroll-team-tbody');
  const statsEl = document.getElementById('payroll-team-stats');
  if (!tbody) return;

  const activeW2 = payrollState.employees.filter(e => e.status !== 'inactive' && e.workerType !== '1099');
  const active1099 = payrollState.employees.filter(e => e.status !== 'inactive' && e.workerType === '1099');
  const hourlyWorkers = activeW2.filter(e => e.payType !== 'salary' && Number(e.hourlyRate) > 0);
  const avgRate = hourlyWorkers.length
    ? hourlyWorkers.reduce((s, e) => s + Number(e.hourlyRate || 0), 0) / hourlyWorkers.length
    : 0;

  if (statsEl) {
    statsEl.innerHTML = `
      <div class="crm-stat-card" style="padding:14px;"><div class="stat-title">Active W-2 Staff</div><div class="stat-value">${activeW2.length}</div></div>
      <div class="crm-stat-card" style="padding:14px;"><div class="stat-title">Active 1099 Contractors</div><div class="stat-value">${active1099.length}</div></div>
      <div class="crm-stat-card" style="padding:14px;"><div class="stat-title">Avg Hourly Base</div><div class="stat-value">$${avgRate.toFixed(2)}</div></div>
    `;
  }

  if (payrollState.employees.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:24px;">No team members configured yet. Click "Add Worker" above.</td></tr>';
    return;
  }

  const yr = String(payrollState.taxYear || 2026);
  tbody.innerHTML = payrollState.employees.map((emp) => {
    const is1099 = emp.workerType === '1099';
    const rateDisplay = is1099
      ? (Number(emp.hourlyRate) > 0 ? `$${Number(emp.hourlyRate).toFixed(2)}/hr` : 'Flat Fee')
      : emp.payType === 'salary'
        ? `$${Number(emp.annualSalary || 0).toLocaleString()}/yr`
        : `$${Number(emp.hourlyRate || 0).toFixed(2)}/hr`;
    const ytdGross = Number(emp.ytd?.[yr]?.gross || 0);
    const active = emp.status !== 'inactive';
    const taxSetup = is1099
      ? 'W-9 / 1099-NEC'
      : `W-4: ${emp.w4?.filingStatus || 'single'} | DE 4: ${emp.de4?.regularAllowances ?? 0} allow`;
    const hasFullSsn = normalizeSsn(emp.ssn).isFull;
    const maskedSsn = maskSsn(emp.ssnLast4 || emp.ssn);
    const compCheck = validateEmployeeWageCompliance(emp, {
      year: payrollState.config?.taxYear || payrollState.taxYear || 2026,
      jurisdiction: payrollState.config?.jurisdiction || 'la_city'
    });
    const criticalAlert = compCheck.errors[0]?.label || '';
    const pendingCount = compCheck.warnings.length;

    return `
      <tr>
        <td data-label="Worker"><strong>${escapeHtml(emp.fullName)}</strong><div style="font-size:11px;color:var(--text-muted);">${escapeHtml(emp.role || '')}${!is1099 && emp.ttoc ? ` &middot; TTOC ${escapeHtml(emp.ttoc)}` : ''}</div></td>
        <td data-label="Classification">${is1099 ? '1099' : emp.payType === 'salary' ? 'W-2 Salary' : 'W-2 Hourly'}</td>
        <td data-label="Pay Rate">
          <div>${escapeHtml(rateDisplay)}</div>
          ${criticalAlert ? `<div style="font-size:10.5px;color:#ef4444;font-weight:700;margin-top:2px;">${escapeHtml(criticalAlert)}</div>` : ''}
        </td>
        <td data-label="Tax Setup">
          <div>${escapeHtml(taxSetup)}</div>
          <div style="font-size:11px;font-family:monospace;color:${hasFullSsn ? 'var(--text-muted)' : '#d97706'};margin-top:2px;">
            SSN: ${escapeHtml(maskedSsn)}${hasFullSsn ? '' : ' (Needs full 9-digit SSN)'}
          </div>
          ${pendingCount > 0 ? `<div style="font-size:10.5px;color:#d97706;margin-top:2px;">${pendingCount} compliance item${pendingCount > 1 ? 's' : ''} pending (Edit to complete)</div>` : '<div style="font-size:10.5px;color:#10b981;margin-top:2px;">2026 CA / IRS Compliant</div>'}
        </td>
        <td data-label="${yr} YTD Gross">$${ytdGross.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
        <td data-label="Status"><span class="status-badge ${active ? 'status-completed' : 'status-canceled'}">${active ? 'ACTIVE' : 'INACTIVE'}</span></td>
        <td data-label="Actions">
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn-primary btn-sm" onclick="window.openOfficialFormModal('${is1099 ? '1099' : 'w2'}', '${escapeHtml(emp.id)}', { employeeId: '${escapeHtml(emp.id)}', fullName: '${escapeHtml(emp.fullName)}' })">Official ${is1099 ? '1099' : 'W-2'}</button>
            <button type="button" class="btn-outline btn-sm" onclick="window.openEmployeeModal('${escapeHtml(emp.id)}')">Edit</button>
            <button type="button" class="btn-outline btn-sm" onclick="window.toggleEmployeeActive('${escapeHtml(emp.id)}')">${active ? 'Deactivate' : 'Activate'}</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

// ─────────────────────────────────────────────────────────────────
// GUIDED ONBOARDING WIZARD CONTROLLER
// ─────────────────────────────────────────────────────────────────
let currentEmployeeModalStep = 1;
let employeeModalMode = 'wizard'; // 'wizard' | 'all'

export function switchEmployeeModalStep(stepNum) {
  currentEmployeeModalStep = stepNum;
  const s1 = document.getElementById('pe-step-1');
  const s2 = document.getElementById('pe-step-2');
  const s3 = document.getElementById('pe-step-3');
  const t1 = document.getElementById('pe-tab-step-1');
  const t2 = document.getElementById('pe-tab-step-2');
  const t3 = document.getElementById('pe-tab-step-3');
  const backBtn = document.getElementById('pe-btn-back');
  const nextBtn = document.getElementById('pe-btn-next');
  const submitBtn = document.getElementById('pe-btn-submit');
  const cancelBtn = document.getElementById('pe-btn-cancel');

  const setBtnVis = (el, show) => {
    if (!el) return;
    if (show) {
      el.style.setProperty('display', 'inline-flex', 'important');
      el.removeAttribute('hidden');
    } else {
      el.style.setProperty('display', 'none', 'important');
      el.setAttribute('hidden', 'hidden');
    }
  };

  if (employeeModalMode === 'all') {
    if (s1) s1.style.display = 'block';
    if (s2) s2.style.display = 'block';
    if (s3) s3.style.display = 'block';
    setBtnVis(cancelBtn, true);
    setBtnVis(backBtn, false);
    setBtnVis(nextBtn, false);
    setBtnVis(submitBtn, true);
    return;
  }

  // Wizard mode
  [t1, t2, t3].forEach((t, idx) => {
    if (t) {
      if (idx + 1 === stepNum) t.classList.add('active');
      else t.classList.remove('active');
    }
  });

  if (s1) s1.style.display = stepNum === 1 ? 'block' : 'none';
  if (s2) s2.style.display = stepNum === 2 ? 'block' : 'none';
  if (s3) s3.style.display = stepNum === 3 ? 'block' : 'none';

  setBtnVis(cancelBtn, stepNum === 1);
  setBtnVis(backBtn, stepNum > 1);
  setBtnVis(nextBtn, stepNum < 3);
  if (nextBtn) {
    if (stepNum === 1) nextBtn.textContent = 'Next: W-4 & Taxes';
    else if (stepNum === 2) nextBtn.textContent = 'Next: Payout & Sick Leave';
  }
  setBtnVis(submitBtn, stepNum === 3);

  // Scroll modal body to top on step switch
  const formEl = document.getElementById('payroll-employee-form');
  if (formEl) formEl.scrollTop = 0;
}
window.switchEmployeeModalStep = switchEmployeeModalStep;

export function advanceEmployeeModalStep(delta) {
  if (delta > 0) {
    if (currentEmployeeModalStep === 1) {
      const name = document.getElementById('pe-full-name')?.value.trim();
      if (!name) {
        showToast('Please enter the worker legal name before continuing.', true);
        document.getElementById('pe-full-name')?.focus();
        return;
      }
      const ssnCheck = validateModalSsn();
      if (!ssnCheck.ok) {
        showToast(ssnCheck.error, true);
        document.getElementById('pe-ssn')?.focus();
        return;
      }
    }
  }
  const next = Math.max(1, Math.min(3, currentEmployeeModalStep + delta));
  switchEmployeeModalStep(next);
}
window.advanceEmployeeModalStep = advanceEmployeeModalStep;

export function handleWorkerTypeChange(workerType) {
  const is1099 = workerType === '1099';
  const payTypeSelect = document.getElementById('pe-pay-type');
  const w4Block = document.getElementById('pe-w4-de4-block');
  const banner1099 = document.getElementById('pe-1099-banner');

  if (payTypeSelect) {
    if (is1099) {
      payTypeSelect.value = 'contractor';
    } else if (payTypeSelect.value === 'contractor') {
      payTypeSelect.value = 'hourly';
    }
    handlePayTypeChange(payTypeSelect.value);
  }

  if (w4Block) w4Block.style.display = is1099 ? 'none' : 'block';
  if (banner1099) banner1099.style.display = is1099 ? 'block' : 'none';
}
window.handleWorkerTypeChange = handleWorkerTypeChange;

export function handlePayTypeChange(payType) {
  const isSalary = payType === 'salary';
  const hourlyWrap = document.getElementById('pe-hourly-wrap');
  const salaryWrap = document.getElementById('pe-salary-wrap');
  if (hourlyWrap) hourlyWrap.style.display = isSalary ? 'none' : 'block';
  if (salaryWrap) salaryWrap.style.display = isSalary ? 'block' : 'none';
}
window.handlePayTypeChange = handlePayTypeChange;

export function generateRandomClockPin() {
  const pin = Math.floor(1000 + Math.random() * 9000).toString();
  const pinInput = document.getElementById('pe-clock-pin');
  if (pinInput) {
    pinInput.value = pin;
    showToast(`Generated PIN: ${pin}. Give this 4-digit code to the employee!`);
  }
}
window.generateRandomClockPin = generateRandomClockPin;

export function setRoleQuickPick(roleName) {
  const roleInput = document.getElementById('pe-role');
  if (roleInput) {
    roleInput.value = roleName;
  }
}
window.setRoleQuickPick = setRoleQuickPick;

export function updateW4Step3FromKids() {
  const kids = Math.max(0, parseInt(document.getElementById('pe-helper-kids')?.value, 10) || 0);
  const other = Math.max(0, parseInt(document.getElementById('pe-helper-other-deps')?.value, 10) || 0);
  const total = (kids * 2000) + (other * 500);
  const w4Step3 = document.getElementById('pe-w4-step3');
  if (w4Step3) w4Step3.value = total;
  const label = document.getElementById('pe-kids-calc-result');
  if (label) {
    label.textContent = total > 0 
      ? `Calculated W-4 Credit: $${total.toLocaleString()}/yr (${kids} qualifying kids @ $2,000 + ${other} other @ $500)`
      : '$0.00 / year (No dependents)';
  }
}
window.updateW4Step3FromKids = updateW4Step3FromKids;

export function setCaStandardTax() {
  const de4Status = document.getElementById('pe-de4-status');
  const regAllow = document.getElementById('pe-de4-reg-allow');
  const addAllow = document.getElementById('pe-de4-add-allow');
  const extraPit = document.getElementById('pe-de4-extra');
  const exempt = document.getElementById('pe-de4-exempt');
  if (de4Status) de4Status.value = 'single';
  if (regAllow) regAllow.value = 1;
  if (addAllow) addAllow.value = 0;
  if (extraPit) extraPit.value = 0;
  if (exempt) exempt.checked = false;
  showToast('Set California Standard Tax Defaults (Single, 1 Allowance).');
}
window.setCaStandardTax = setCaStandardTax;

export function togglePeAdvancedAccordion() {
  const content = document.getElementById('pe-adv-accordion-content');
  const icon = document.getElementById('pe-adv-accordion-icon');
  if (!content) return;
  const isHidden = content.style.display === 'none' || !content.style.display;
  content.style.display = isHidden ? 'block' : 'none';
  if (icon) icon.textContent = isHidden ? '− Collapse' : '+ Expand';
}
window.togglePeAdvancedAccordion = togglePeAdvancedAccordion;

export function toggleEmployeeModalMode() {
  employeeModalMode = employeeModalMode === 'wizard' ? 'all' : 'wizard';
  const modeBtn = document.getElementById('pe-btn-mode-toggle');
  const tabsWrap = document.getElementById('pe-stepper-wrap');
  if (modeBtn) {
    modeBtn.textContent = employeeModalMode === 'wizard' ? 'Switch to All Fields View' : 'Switch to Guided Step-by-Step View';
  }
  if (tabsWrap) {
    tabsWrap.style.display = employeeModalMode === 'wizard' ? 'flex' : 'none';
  }
  switchEmployeeModalStep(currentEmployeeModalStep);
}
window.toggleEmployeeModalMode = toggleEmployeeModalMode;

/* ─────────────────────────────────────────────────────────────────
   FULL 9-DIGIT SSN / TIN INPUT & AUTOMATIC MASKING CONTROLLER
   ───────────────────────────────────────────────────────────────── */
function syncSsnFieldUI(focusedInputId = null) {
  const digits = payrollState.modalSsnDigits || '';
  const isLegacy = Boolean(payrollState.modalSsnLegacyOnly);
  const revealed = Boolean(payrollState.modalSsnRevealed);
  const norm = normalizeSsn(digits);

  const getDisplayVal = (id) => {
    if (isLegacy && digits.length === 4) {
      return `***-**-${digits}`;
    }
    if (norm.isFull) {
      return (revealed || focusedInputId === id) ? norm.formatted : norm.masked;
    }
    return formatSsnInput(digits);
  };

  ['pe-ssn', 'pe-qa-ssn'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.value = getDisplayVal(id);
  });

  ['pe-ssn-toggle', 'pe-qa-ssn-toggle'].forEach((btnId) => {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    if (isLegacy && !norm.isFull) {
      btn.textContent = 'Update';
    } else {
      btn.textContent = revealed ? 'Mask' : 'Show';
    }
  });

  ['pe-ssn-helper', 'pe-qa-ssn-helper'].forEach((helperId) => {
    const helper = document.getElementById(helperId);
    if (!helper) return;
    if (isLegacy && digits.length === 4) {
      helper.textContent = `Only last 4 digits (***-**-${digits}) are saved. Enter full 9-digit SSN before filing IRS W-2 / 1099-NEC or CA EDD DE 9C.`;
      helper.style.color = '#d97706';
    } else if (norm.isFull) {
      helper.textContent = `Full 9-digit SSN ready for IRS filings. Masked to ${norm.masked} on pay stubs and dashboards.`;
      helper.style.color = '';
    } else {
      helper.textContent = helperId === 'pe-qa-ssn-helper'
        ? 'Required by IRS for W-2 / 1099-NEC filings. Masked to ***-**-XXXX on pay stubs.'
        : 'Required by IRS for Form W-2 / 1099-NEC & CA EDD filings. Automatically masked to ***-**-XXXX on pay stubs (CA LC § 226) and employee copies.';
      helper.style.color = '';
    }
  });
}

export function handleSsnFieldInput(inputId) {
  const el = document.getElementById(inputId);
  if (!el) return;
  let raw = String(el.value || '');

  // If user typed directly into a masked display string (e.g. ***-**-6789 -> ***-**-67891)
  if (raw.includes('*')) {
    const afterMask = raw.replace(/\*/g, '').replace(/-/g, '').replace(/\D/g, '');
    const prevLast4 = (payrollState.modalSsnDigits || '').slice(-4);
    if (prevLast4 && afterMask.startsWith(prevLast4) && afterMask.length > prevLast4.length) {
      raw = afterMask.slice(prevLast4.length);
    } else if (prevLast4 && afterMask.length < prevLast4.length) {
      raw = '';
    } else {
      raw = afterMask;
    }
  }

  const digits = raw.replace(/\D/g, '').slice(0, 9);
  payrollState.modalSsnDigits = digits;
  payrollState.modalSsnLegacyOnly = false;
  syncSsnFieldUI(inputId);
}
window.handleSsnFieldInput = handleSsnFieldInput;

export function handleSsnFieldFocus(inputId) {
  const el = document.getElementById(inputId);
  if (!el) return;
  if (el.value && el.value.includes('*')) {
    try { el.select(); } catch (_) {}
  }
}
window.handleSsnFieldFocus = handleSsnFieldFocus;

export function handleSsnFieldBlur(inputId) {
  const el = document.getElementById(inputId);
  if (!el) return;
  const existing = payrollState.editingEmployeeId
    ? payrollState.employees.find(x => x.id === payrollState.editingEmployeeId)
    : null;

  // If editing a worker and user cleared/left empty accidentally without typing new digits, keep empty or restore only if untouched
  if (!payrollState.modalSsnDigits && existing && !el.value) {
    // Allow intentional clearing during replacement; validation will catch incomplete SSN on save
  }
  syncSsnFieldUI(null);
}
window.handleSsnFieldBlur = handleSsnFieldBlur;

export function toggleSsnFieldMask() {
  const norm = normalizeSsn(payrollState.modalSsnDigits);
  if (payrollState.modalSsnLegacyOnly && !norm.isFull) {
    payrollState.modalSsnLegacyOnly = false;
    payrollState.modalSsnDigits = '';
    payrollState.modalSsnRevealed = true;
    syncSsnFieldUI();
    const qaVisible = document.getElementById('pe-qa-view')?.style.display !== 'none';
    document.getElementById(qaVisible ? 'pe-qa-ssn' : 'pe-ssn')?.focus();
    showToast('Enter the full 9-digit SSN / TIN (XXX-XX-XXXX) for IRS compliance.');
    return;
  }

  payrollState.modalSsnRevealed = !payrollState.modalSsnRevealed;
  syncSsnFieldUI();

  if (payrollState.modalSsnRevealed && payrollState.editingEmployeeId && norm.isFull) {
    logPayrollAuditEvent('unmask_employee_ssn_modal', { employeeId: payrollState.editingEmployeeId });
  }
}
window.toggleSsnFieldMask = toggleSsnFieldMask;

function validateModalSsn() {
  const norm = normalizeSsn(payrollState.modalSsnDigits);
  if (norm.isFull) {
    return { ok: true, ssn: norm.formatted, ssnLast4: norm.last4, isLegacyOnly: false };
  }
  if (payrollState.editingEmployeeId && payrollState.modalSsnLegacyOnly && norm.last4.length === 4) {
    return { ok: true, ssn: '', ssnLast4: norm.last4, isLegacyOnly: true };
  }
  return {
    ok: false,
    error: 'Please enter the full 9-digit SSN / TIN (XXX-XX-XXXX). Required by the IRS for W-2 / 1099-NEC filings and automatically masked to the last 4 digits on pay stubs.'
  };
}

export function openEmployeeModal(empId = null) {
  payrollState.editingEmployeeId = empId;
  const emp = empId ? payrollState.employees.find(e => e.id === empId) : null;
  const modal = document.getElementById('payroll-employee-modal');
  const title = document.getElementById('payroll-emp-modal-title');
  if (!modal) return;

  if (title) title.textContent = emp ? `Edit Team Member: ${emp.fullName}` : 'Add Team Member (W-2 / 1099)';

  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = v ?? '';
  };
  const setChk = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.checked = Boolean(v);
  };

  setVal('pe-full-name', emp?.fullName || '');
  setVal('pe-role', emp?.role || '');
  setVal('pe-email', emp?.email || '');
  setVal('pe-phone', emp?.phone || '');
  setVal('pe-address', emp?.address || '');
  setVal('pe-city-state-zip', emp?.cityStateZip || '');
  setVal('pe-worker-type', emp?.workerType || 'w2');
  setVal('pe-status', emp?.status || 'active');
  setVal('pe-pay-type', emp?.payType || 'hourly');
  setVal('pe-hourly-rate', emp?.hourlyRate ?? '20.00');
  setVal('pe-annual-salary', emp?.annualSalary ?? '');
  setVal('pe-hire-date', emp?.hireDate || '');
  setVal('pe-ttoc', emp?.ttoc || inferDefaultTtoc(emp?.role || ''));
  const loadedFullSsn = normalizeSsn(emp?.ssn);
  const loadedLast4 = normalizeSsn(emp?.ssnLast4).last4;
  payrollState.modalSsnRevealed = false;
  if (loadedFullSsn.isFull) {
    payrollState.modalSsnDigits = loadedFullSsn.digits;
    payrollState.modalSsnLegacyOnly = false;
  } else if (loadedLast4.length === 4) {
    payrollState.modalSsnDigits = loadedLast4;
    payrollState.modalSsnLegacyOnly = true;
  } else {
    payrollState.modalSsnDigits = '';
    payrollState.modalSsnLegacyOnly = false;
  }
  syncSsnFieldUI();
  setVal('pe-payment-method', emp?.paymentMethod || 'Direct Deposit');
  setVal('pe-bank-last4', emp?.bankLast4 || '');
  setVal('pe-square-id', emp?.squareTeamMemberId || '');
  setVal('pe-clock-pin', emp?.clockPin || '');

  // City of LA (48h LAMC § 187.04) & California Paid Sick Leave (SB 616 / LC § 246)
  const defaultSickPolicy = emp?.sickLeavePolicy || ((payrollState.config?.jurisdiction || 'la_city') === 'la_city' ? 'frontload_48_la' : 'accrual_30_to_1');
  setVal('pe-sick-policy', defaultSickPolicy);
  const defaultSickBal = defaultSickPolicy === 'frontload_48_la' ? 48 : (defaultSickPolicy === 'frontload_40' ? 40 : 0);
  setVal('pe-sick-balance', emp?.sickLeaveAvailableHours ?? emp?.sickLeaveBalanceHours ?? defaultSickBal);

  // 2026 CA SB 294 Emergency Contact & Onboarding Compliance Records
  setVal('pe-ec-name', emp?.emergencyContact?.name || '');
  setVal('pe-ec-phone', emp?.emergencyContact?.phone || '');
  setChk('pe-ec-detention-notify', emp?.emergencyContact?.notifyOnDetention !== false);
  setVal('pe-de34-date', emp?.compliance?.de34FiledDate || emp?.compliance?.de542FiledDate || '');
  setVal('pe-i9-date', emp?.compliance?.i9VerifiedDate || '');
  setVal('pe-lc2810-date', emp?.compliance?.lc2810NoticeDate || '');
  setVal('pe-sb294-date', emp?.compliance?.sb294NoticeDate || '');

  // W-4 (2026)
  setVal('pe-w4-status', emp?.w4?.filingStatus || 'single');
  setChk('pe-w4-multi', emp?.w4?.multipleJobs);
  const depAmt = emp?.w4?.dependentsAmount ?? 0;
  setVal('pe-w4-step3', depAmt);
  setVal('pe-w4-other-inc', emp?.w4?.otherIncome ?? 0);
  setVal('pe-w4-ded', emp?.w4?.deductions ?? 0);
  setVal('pe-w4-extra', emp?.w4?.extraWithholding ?? 0);
  setChk('pe-w4-exempt', emp?.w4?.exempt);

  // Dependent helpers calculation
  const kidsCount = Math.floor(depAmt / 2000);
  const otherCount = Math.floor((depAmt % 2000) / 500);
  setVal('pe-helper-kids', kidsCount);
  setVal('pe-helper-other-deps', otherCount);
  updateW4Step3FromKids();

  // CA DE 4
  setVal('pe-de4-status', emp?.de4?.filingStatus || 'single');
  setVal('pe-de4-reg-allow', emp?.de4?.regularAllowances ?? 1);
  setVal('pe-de4-add-allow', emp?.de4?.additionalAllowances ?? 0);
  setVal('pe-de4-extra', emp?.de4?.extraWithholding ?? 0);
  setChk('pe-de4-exempt', emp?.de4?.exempt);

  // Deductions
  setVal('pe-ded-health', emp?.deductions?.healthPreTax ?? 0);
  setVal('pe-ded-401k-pct', emp?.deductions?.retirement401kPct ?? 0);
  setVal('pe-ded-calsavers-pct', emp?.deductions?.calSaversPct ?? 0);
  setVal('pe-ded-garnish', emp?.deductions?.garnishment ?? 0);

  // Prior YTD for active tax year
  const yr = String(payrollState.taxYear || 2026);
  const ytd = emp?.ytd?.[yr] || {};
  setVal('pe-ytd-gross', ytd.gross ?? 0);
  setVal('pe-ytd-fica', ytd.ficaWages ?? 0);
  setVal('pe-ytd-fit', ytd.federalIncome ?? 0);
  setVal('pe-ytd-ss', ytd.socialSecurity ?? 0);
  setVal('pe-ytd-med', ytd.medicare ?? 0);
  setVal('pe-ytd-cap-it', ytd.caPit ?? 0);
  setVal('pe-ytd-casdi', ytd.caSdi ?? 0);

  // Sync conditional visibility
  handleWorkerTypeChange(emp?.workerType || 'w2');
  handlePayTypeChange(emp?.payType || 'hourly');
  updateEmployeeWageComplianceBanner();

  // Default to Guided Q&A mode for new team members, expert for editing
  setEmployeeModalMode(empId ? 'expert' : 'qa');

  modal.style.display = 'flex';
  modal.classList.add('open');
}
window.openEmployeeModal = openEmployeeModal;

export function updateEmployeeWageComplianceBanner() {
  const banner = document.getElementById('pe-wage-compliance-banner');
  if (!banner) return;
  const workerType = document.getElementById('pe-worker-type')?.value || 'w2';
  if (workerType === '1099') {
    banner.style.display = 'none';
    banner.textContent = '';
    return;
  }
  const payType = document.getElementById('pe-pay-type')?.value || 'hourly';
  const hourlyRate = Number(document.getElementById('pe-hourly-rate')?.value) || 0;
  const annualSalary = Number(document.getElementById('pe-annual-salary')?.value) || 0;
  const sickLeavePolicy = document.getElementById('pe-sick-policy')?.value || 'frontload_48_la';
  const year = Number(payrollState.config?.taxYear || payrollState.taxYear || 2026);
  const jurisdiction = payrollState.config?.jurisdiction || 'la_city';

  const check = validateEmployeeWageCompliance(
    { workerType, payType, hourlyRate, annualSalary, sickLeavePolicy, ssn: '123-45-6789' },
    { year, jurisdiction }
  );
  const messages = [
    ...check.errors.map(e => ({ level: 'error', text: e.label })),
    ...check.warnings.filter(w => w.code === 'LA_SICK_LEAVE_48H').map(w => ({ level: 'warn', text: w.label }))
  ];

  if (messages.length === 0) {
    banner.style.display = 'none';
    banner.innerHTML = '';
    return;
  }
  const hasError = messages.some(m => m.level === 'error');
  banner.style.display = 'block';
  banner.style.borderColor = hasError ? '#ef4444' : '#d97706';
  banner.style.background = hasError ? 'rgba(239, 68, 68, 0.08)' : 'rgba(217, 119, 6, 0.08)';
  banner.innerHTML = `<strong>${hasError ? 'Wage Compliance Alert:' : 'Compliance Notice:'}</strong> ${messages.map(m => escapeHtml(m.text)).join(' &middot; ')}`;
}
window.updateEmployeeWageComplianceBanner = updateEmployeeWageComplianceBanner;

export function printEmployeeComplianceNotice(noticeType) {
  const str = (id) => (document.getElementById(id)?.value || '').trim();
  const num = (id) => Math.max(0, Number(document.getElementById(id)?.value) || 0);
  const chk = (id) => Boolean(document.getElementById(id)?.checked);
  const today = toLocalYmd(new Date());

  const empPreview = {
    fullName: str('pe-full-name') || 'Employee',
    role: str('pe-role'),
    hireDate: str('pe-hire-date') || today,
    payType: str('pe-pay-type') || 'hourly',
    hourlyRate: num('pe-hourly-rate'),
    annualSalary: num('pe-annual-salary'),
    paymentMethod: str('pe-payment-method') || 'Direct Deposit',
    sickLeavePolicy: str('pe-sick-policy') || 'frontload_48_la',
    emergencyContact: {
      name: str('pe-ec-name'),
      phone: str('pe-ec-phone'),
      notifyOnDetention: chk('pe-ec-detention-notify')
    },
    compliance: {
      lc2810NoticeDate: str('pe-lc2810-date') || today,
      sb294NoticeDate: str('pe-sb294-date') || today
    }
  };

  // Auto-stamp notice date if currently blank
  if (noticeType === 'lc2810' && !str('pe-lc2810-date')) {
    const el = document.getElementById('pe-lc2810-date');
    if (el) el.value = today;
  }
  if (noticeType === 'sb294' && !str('pe-sb294-date')) {
    const el = document.getElementById('pe-sb294-date');
    if (el) el.value = today;
  }

  const html = noticeType === 'sb294'
    ? renderSb294KnowYourRightsHtml(empPreview, payrollState.config || EMPLOYER_DEFAULTS)
    : renderWageTheftNoticeHtml(empPreview, payrollState.config || EMPLOYER_DEFAULTS);
  const title = noticeType === 'sb294'
    ? `CA SB 294 Workplace Know Your Rights — ${empPreview.fullName}`
    : `CA LC 2810.5 Wage Theft Notice — ${empPreview.fullName}`;

  const w = window.open('', '_blank', 'width=900,height=960');
  if (!w) {
    showToast('Popup blocked — allow popups to print compliance notices.', true);
    return;
  }
  w.document.open();
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{margin:20px;background:#fff;}@media print{body{margin:0;}}</style></head><body>${html}<script>window.onload=function(){setTimeout(function(){window.print();},250);};</script></body></html>`);
  w.document.close();
}
window.printEmployeeComplianceNotice = printEmployeeComplianceNotice;

export function closeEmployeeModal() {
  const modal = document.getElementById('payroll-employee-modal');
  if (!modal) return;
  payrollState.modalSsnDigits = '';
  payrollState.modalSsnLegacyOnly = false;
  payrollState.modalSsnRevealed = false;
  modal.classList.remove('open');
  modal.style.display = 'none';
}
window.closeEmployeeModal = closeEmployeeModal;

async function savePayrollEmployee(e) {
  e.preventDefault();
  const fullName = document.getElementById('pe-full-name')?.value.trim();
  if (!fullName) {
    showToast('Worker full name is required.', true);
    return;
  }

  const ssnCheck = validateModalSsn();
  if (!ssnCheck.ok) {
    showToast(ssnCheck.error, true);
    const qaVisible = document.getElementById('pe-qa-view')?.style.display !== 'none';
    document.getElementById(qaVisible ? 'pe-qa-ssn' : 'pe-ssn')?.focus();
    return;
  }
  const ssnLast4 = ssnCheck.ssnLast4;
  const ssnFull = ssnCheck.ssn;

  const yr = String(payrollState.taxYear || 2026);
  const existing = payrollState.editingEmployeeId
    ? payrollState.employees.find(x => x.id === payrollState.editingEmployeeId)
    : null;
  const existingYtdAll = existing?.ytd || {};
  const priorYrObj = existingYtdAll[yr] || {};

  const num = (id) => Math.max(0, Number(document.getElementById(id)?.value) || 0);
  const str = (id) => (document.getElementById(id)?.value || '').trim();
  const chk = (id) => Boolean(document.getElementById(id)?.checked);

  const workerType = str('pe-worker-type') || 'w2';
  const payType = workerType === '1099' ? 'contractor' : (str('pe-pay-type') || 'hourly');
  const roleStr = str('pe-role');
  const hourlyRateVal = num('pe-hourly-rate');
  const annualSalaryVal = num('pe-annual-salary');
  const sickPolicyVal = str('pe-sick-policy') || 'frontload_48_la';

  // Surface immediate compliance toast warning if below LA minimum wage or CA exempt floor
  const wageGuard = validateEmployeeWageCompliance(
    { workerType, payType, hourlyRate: hourlyRateVal, annualSalary: annualSalaryVal, sickLeavePolicy: sickPolicyVal, ssn: ssnFull || existing?.ssn || '' },
    { year: Number(payrollState.config?.taxYear || payrollState.taxYear || 2026), jurisdiction: payrollState.config?.jurisdiction || 'la_city' }
  );
  if (wageGuard.errors.length > 0) {
    showToast(`Compliance warning: ${wageGuard.errors[0].label}`, true);
  }

  const docData = {
    fullName,
    role: roleStr,
    email: str('pe-email'),
    phone: str('pe-phone'),
    address: str('pe-address'),
    cityStateZip: str('pe-city-state-zip'),
    workerType,
    payType,
    hourlyRate: hourlyRateVal,
    annualSalary: annualSalaryVal,
    hireDate: str('pe-hire-date') || existing?.hireDate || '',
    ttoc: str('pe-ttoc') || existing?.ttoc || inferDefaultTtoc(roleStr),
    ssn: ssnFull || existing?.ssn || '',
    ssnLast4,
    paymentMethod: str('pe-payment-method') || 'Direct Deposit',
    bankLast4: String(str('pe-bank-last4')).replace(/\D/g, '').slice(-4),
    squareTeamMemberId: str('pe-square-id'),
    clockPin: String(str('pe-clock-pin')).replace(/\D/g, '').slice(0, 4) || existing?.clockPin || String(Math.floor(1000 + Math.random() * 9000)),
    status: str('pe-status') || existing?.status || 'active',
    sickLeavePolicy: sickPolicyVal,
    sickLeaveAvailableHours: num('pe-sick-balance'),
    sickLeaveBalanceHours: num('pe-sick-balance'),
    emergencyContact: {
      name: str('pe-ec-name'),
      phone: str('pe-ec-phone'),
      notifyOnDetention: chk('pe-ec-detention-notify')
    },
    compliance: {
      ...(existing?.compliance || {}),
      de34FiledDate: workerType !== '1099' ? str('pe-de34-date') : (existing?.compliance?.de34FiledDate || ''),
      de542FiledDate: workerType === '1099' ? str('pe-de34-date') : (existing?.compliance?.de542FiledDate || ''),
      i9VerifiedDate: str('pe-i9-date'),
      lc2810NoticeDate: str('pe-lc2810-date'),
      sb294NoticeDate: str('pe-sb294-date')
    },
    w4: {
      filingStatus: str('pe-w4-status') || 'single',
      multipleJobs: chk('pe-w4-multi'),
      dependentsAmount: num('pe-w4-step3'),
      otherIncome: num('pe-w4-other-inc'),
      deductions: num('pe-w4-ded'),
      extraWithholding: num('pe-w4-extra'),
      exempt: chk('pe-w4-exempt')
    },
    de4: {
      filingStatus: str('pe-de4-status') || 'single',
      regularAllowances: Math.floor(num('pe-de4-reg-allow')),
      additionalAllowances: Math.floor(num('pe-de4-add-allow')),
      extraWithholding: num('pe-de4-extra'),
      exempt: chk('pe-de4-exempt')
    },
    deductions: {
      healthPreTax: num('pe-ded-health'),
      retirement401kPct: num('pe-ded-401k-pct'),
      calSaversPct: num('pe-ded-calsavers-pct'),
      garnishment: num('pe-ded-garnish')
    },
    ytd: {
      ...existingYtdAll,
      [yr]: {
        ...priorYrObj,
        gross: num('pe-ytd-gross'),
        ficaWages: num('pe-ytd-fica') || num('pe-ytd-gross'),
        futaWages: priorYrObj.futaWages ?? (num('pe-ytd-fica') || num('pe-ytd-gross')),
        caUiWages: priorYrObj.caUiWages ?? (num('pe-ytd-fica') || num('pe-ytd-gross')),
        federalIncome: num('pe-ytd-fit'),
        socialSecurity: num('pe-ytd-ss'),
        medicare: num('pe-ytd-med'),
        caPit: num('pe-ytd-cap-it'),
        caSdi: num('pe-ytd-casdi'),
        netPay: priorYrObj.netPay ?? 0
      }
    },
    updatedAt: serverTimestamp()
  };

  try {
    const docId = payrollState.editingEmployeeId || `emp_${Date.now()}`;
    if (!payrollState.editingEmployeeId) {
      docData.createdAt = serverTimestamp();
    }
    await setDoc(doc(db, 'payroll_employees', docId), docData, { merge: true });
    closeEmployeeModal();
    showToast(`Saved ${fullName}.`);
  } catch (err) {
    console.error('Save worker error:', err);
    showToast(err.message || 'Failed to save team member.', true);
  }
}

export async function toggleEmployeeActive(empId) {
  const emp = payrollState.employees.find(e => e.id === empId);
  if (!emp) return;
  const nextStatus = emp.status === 'inactive' ? 'active' : 'inactive';
  try {
    await updateDoc(doc(db, 'payroll_employees', empId), {
      status: nextStatus,
      updatedAt: serverTimestamp()
    });
    showToast(`${emp.fullName} marked ${nextStatus}.`);
  } catch (err) {
    showToast(err.message || 'Failed to update status.', true);
  }
}
window.toggleEmployeeActive = toggleEmployeeActive;

export async function importSquareTeamToPayroll() {
  const start = document.getElementById('payroll-period-start')?.value || toLocalYmd(new Date());
  const end = document.getElementById('payroll-period-end')?.value || toLocalYmd(new Date());
  try {
    const data = await callCloudFn('syncSquarePayrollData', { periodStart: start, periodEnd: end });
    const members = data.teamMembers || [];
    if (members.length === 0) {
      showToast('No active Square Team Members returned (check Square Labor/Employees API permissions or add staff manually).', true);
      return;
    }

    let created = 0;
    for (const tm of members) {
      const exists = payrollState.employees.some(e =>
        e.squareTeamMemberId === tm.id ||
        (e.fullName && e.fullName.trim().toLowerCase() === tm.fullName.trim().toLowerCase())
      );
      if (exists) continue;
      const docId = `emp_sq_${tm.id.slice(-10)}`;
      await setDoc(doc(db, 'payroll_employees', docId), {
        fullName: tm.fullName,
        role: 'Team Member',
        email: tm.email || '',
        phone: tm.phone || '',
        workerType: 'w2',
        payType: 'hourly',
        hourlyRate: 20,
        ssnLast4: '0000',
        paymentMethod: 'Business Check',
        squareTeamMemberId: tm.id,
        status: 'active',
        w4: { filingStatus: 'single', multipleJobs: false, dependentsAmount: 0, otherIncome: 0, deductions: 0, extraWithholding: 0, exempt: false },
        de4: { filingStatus: 'single', regularAllowances: 0, additionalAllowances: 0, extraWithholding: 0, exempt: false },
        deductions: { healthPreTax: 0, retirement401kPct: 0, calSaversPct: 0, garnishment: 0 },
        ytd: {},
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      created++;
    }
    showToast(`Imported ${created} new team members from Square (enter full 9-digit SSN and W-4 before payroll).`);
  } catch (err) {
    if (isFunctionUnavailableError(err)) {
      showToast('Square Team import requires Cloud Functions deployed. You can add workers directly using Add Team Member.', true);
      return;
    }
    showToast(err.message || 'Square Team import failed.', true);
  }
}
window.importSquareTeamToPayroll = importSquareTeamToPayroll;

/* ============================================================================
 * 4. TAXES & FILINGS TAB (941, 940, CA DE 9 / DE 9C, W-2, 1099-NEC)
 * ========================================================================== */

export function renderTaxesTab() {
  const cardsEl = document.getElementById('payroll-tax-cards');
  const worksheetEl = document.getElementById('payroll-tax-worksheets');
  const de9cBody = document.getElementById('payroll-de9c-tbody');
  const annualBody = document.getElementById('payroll-annual-tbody');
  const filingsBody = document.getElementById('payroll-filings-tbody');
  if (!cardsEl) return;

  const year = Number(payrollState.taxYear || 2026);
  const quarter = Number(payrollState.taxQuarter || 1);
  const liabDoc = payrollState.liabilities[`${year}-Q${quarter}`] || {};
  const agg = aggregateQuarterlyFilings(payrollState.runs, payrollState.employees, year, quarter, payrollState.taxFormOverrides);

  const buckets = [
    {
      title: 'Federal 941 Deposit (FIT + SS + Med)',
      accrued: Math.max(0, liabDoc.fed941AccruedCents ?? agg.form941.totalTaxDepositDueCents ?? 0),
      paid: Math.max(0, liabDoc.fed941PaidCents || 0),
      filingType: 'IRS_941_DEPOSIT',
      portal: 'IRS EFTPS (Free)',
      portalUrl: 'https://www.eftps.gov'
    },
    {
      title: 'CA EDD DE 88 (CA PIT + SDI 1.3%)',
      accrued: Math.max(0, liabDoc.caPitSdiAccruedCents ?? (agg.caDe9.pitWithheldCents + agg.caDe9.sdiTaxCents)),
      paid: Math.max(0, liabDoc.caPitSdiPaidCents || 0),
      filingType: 'CA_DE88_PIT_SDI',
      portal: 'CA EDD e-Services (Free)',
      portalUrl: 'https://eddservices.edd.ca.gov'
    },
    {
      title: 'CA EDD DE 9 (UI 3.4% + ETT 0.1%)',
      accrued: Math.max(0, liabDoc.caUiEttAccruedCents ?? (agg.caDe9.uiTaxCents + agg.caDe9.ettTaxCents)),
      paid: Math.max(0, liabDoc.caUiEttPaidCents || 0),
      filingType: 'CA_DE9_UI_ETT',
      portal: 'CA EDD e-Services (Free)',
      portalUrl: 'https://eddservices.edd.ca.gov'
    },
    {
      title: 'Federal 940 (FUTA 0.6%)',
      accrued: Math.max(0, liabDoc.futaAccruedCents ?? 0),
      paid: Math.max(0, liabDoc.futaPaidCents || 0),
      filingType: 'IRS_940',
      portal: 'IRS EFTPS / Form 940',
      portalUrl: 'https://www.eftps.gov'
    }
  ];

  cardsEl.innerHTML = buckets.map((b) => {
    const due = Math.max(0, b.accrued - b.paid);
    return `
      <div class="crm-panel pr-tax-card">
        <div class="pr-tax-title">${escapeHtml(b.title)}</div>
        <div class="pr-tax-amt ${due > 0 ? 'pr-due' : ''}">${formatMoney(due)}</div>
        <div class="pr-tax-sub">Accrued Q${quarter}: ${formatMoney(b.accrued)} &middot; Paid: ${formatMoney(b.paid)}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
          <a href="${b.portalUrl}" target="_blank" rel="noopener noreferrer" class="btn-outline btn-sm" style="text-decoration:none;">Open Portal</a>
          <button type="button" class="btn-outline btn-sm" onclick="window.openTaxFilingModal('${b.filingType}', ${due}, '${escapeHtml(b.portal)}')">Record Payment</button>
        </div>
      </div>
    `;
  }).join('');

  if (worksheetEl) {
    const f941 = agg.form941;
    const f940 = agg.form940;
    const de9 = agg.caDe9;
    worksheetEl.innerHTML = `
      <div class="pr-worksheet-grid">
        <div class="crm-panel">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
            <div style="display:flex;align-items:center;gap:6px;">
              <h3 style="margin:0;font-size:14px;">IRS Form 941 Worksheet (${year} Q${quarter})</h3>
              ${f941.isAdjusted ? '<span class="badge-adjusted">Adjusted</span>' : ''}
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn-outline btn-sm" onclick="window.openOfficialFormModal('form941', null, { year: ${year}, quarter: ${quarter} })">Official Form 941</button>
              <button type="button" class="btn-outline btn-sm" onclick="window.openFormEditorModal('form941', 'form941_${year}_Q${quarter}', { year: ${year}, quarter: ${quarter} })">Edit Form 941</button>
              <button type="button" class="btn-outline btn-sm" onclick="window.openTaxFilingModal('IRS_941', ${f941.totalTaxDepositDueCents}, 'IRS EFTPS / Paper 941')">Mark 941 Filed</button>
            </div>
          </div>
          <div class="pr-kv"><span>Line 1: Employees paid in Q${quarter}</span><strong>${f941.employeeCount}</strong></div>
          <div class="pr-kv"><span>Line 2: Wages, tips, and other comp</span><strong>${formatMoney(f941.totalWagesTipsCompCents)}</strong></div>
          <div class="pr-kv"><span>Line 3: Federal income tax withheld</span><strong>${formatMoney(f941.federalIncomeTaxCents)}</strong></div>
          <div class="pr-kv"><span>Line 5a: Taxable SS wages (12.4%)</span><strong>${formatMoney(f941.taxableSsWagesCents)} (Tax: ${formatMoney(f941.taxableSsTaxCents)})</strong></div>
          <div class="pr-kv"><span>Line 5b: Taxable SS tips (12.4%)</span><strong>${formatMoney(f941.taxableSocialSecurityTipsCents || 0)}</strong></div>
          <div class="pr-kv"><span>Line 5c: Taxable Medicare wages (2.9%)</span><strong>${formatMoney(f941.taxableMedicareWagesCents)} (Tax: ${formatMoney(f941.taxableMedicareTaxCents)})</strong></div>
          <div class="pr-kv"><span>Line 5d: Add'l Medicare > $200k (0.9%)</span><strong>${formatMoney(f941.additionalMedicareTaxCents)}</strong></div>
          <div class="pr-kv pr-kv-total"><span>Line 12: Total 941 Taxes (EE+ER)</span><strong>${formatMoney(f941.totalTaxDepositDueCents)}</strong></div>
        </div>

        <div class="crm-panel">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
            <div style="display:flex;align-items:center;gap:6px;">
              <h3 style="margin:0;font-size:14px;">CA EDD DE 9 &amp; Form 940 (${year})</h3>
              ${de9.isAdjusted ? '<span class="badge-adjusted">Adjusted</span>' : ''}
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn-outline btn-sm" onclick="window.openOfficialFormModal('caDe9', null, { year: ${year}, quarter: ${quarter} })">Official DE 9 / DE 9C</button>
              <button type="button" class="btn-outline btn-sm" onclick="window.openOfficialFormModal('form940', null, { year: ${year} })">Official Form 940</button>
              <button type="button" class="btn-outline btn-sm" onclick="window.openFormEditorModal('caDe9', 'caDe9_${year}_Q${quarter}', { year: ${year}, quarter: ${quarter} })">Edit DE 9</button>
              <button type="button" class="btn-outline btn-sm" onclick="window.openTaxFilingModal('CA_DE9', ${de9.totalCaDueCents}, 'CA EDD e-Services')">Mark DE 9 Filed</button>
            </div>
          </div>
          <div class="pr-kv"><span>DE 9 UI Taxable Wages</span><strong>${formatMoney(de9.uiTaxableWagesCents)}</strong></div>
          <div class="pr-kv"><span>DE 9 Employer UI + ETT</span><strong>${formatMoney(de9.uiTaxCents + de9.ettTaxCents)}</strong></div>
          <div class="pr-kv"><span>DE 9 CA SDI Withheld (1.3%)</span><strong>${formatMoney(de9.sdiTaxCents)}</strong></div>
          <div class="pr-kv"><span>DE 9 CA PIT Withheld</span><strong>${formatMoney(de9.pitWithheldCents)}</strong></div>
          <div class="pr-kv pr-kv-total"><span>Total Q${quarter} CA Taxes</span><strong>${formatMoney(de9.totalCaDueCents)}</strong></div>
          <hr style="border:none;border-top:1px solid var(--border-admin);margin:10px 0;">
          <div class="pr-kv"><span>IRS Form 940 YTD Taxable FUTA Wages</span><strong>${formatMoney(f940.totalFutaTaxableWagesCents)}</strong></div>
          <div class="pr-kv"><span>IRS Form 940 YTD FUTA Tax (0.6%)</span><strong>${formatMoney(f940.totalFutaTaxCents || f940.totalFutaCents || 0)}</strong></div>
        </div>
      </div>
    `;
  }

  if (de9cBody) {
    de9cBody.innerHTML = agg.caDe9cWorkers.length
      ? agg.caDe9cWorkers.map(w => `
        <tr>
          <td data-label="Employee">
            <strong>${escapeHtml(w.fullName)}</strong>
            ${w.isAdjusted ? '<span class="badge-adjusted">Adjusted</span>' : ''}
          </td>
          <td data-label="SSN Last 4">***-**-${escapeHtml(w.ssnLast4 || '0000')}</td>
          <td data-label="Subject Wages">${formatMoney(w.totalSubjectWagesCents)}</td>
          <td data-label="PIT Wages">${formatMoney(w.pitWagesCents)}</td>
          <td data-label="PIT Withheld">${formatMoney(w.pitWithheldCents)}</td>
          <td data-label="Actions" style="text-align: right; white-space: nowrap;">
            <button type="button" class="btn-outline btn-sm" style="margin-right: 4px;" onclick="window.openOfficialFormModal('caDe9', null, { year: ${year}, quarter: ${quarter} })">Official DE 9C</button>
            <button type="button" class="btn-outline btn-sm" onclick="window.openFormEditorModal('de9c', 'de9c_${escapeHtml(w.employeeId)}_${year}_Q${quarter}', { employeeId: '${escapeHtml(w.employeeId)}', fullName: '${escapeHtml(w.fullName)}', year: ${year}, quarter: ${quarter} })">Edit Line</button>
          </td>
        </tr>
      `).join('')
      : '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:16px;">No W-2 payroll runs recorded in this quarter.</td></tr>';
  }

  if (annualBody) {
    const combinedAnnual = [...agg.annualW2, ...agg.annual1099];
    annualBody.innerHTML = combinedAnnual.length
      ? combinedAnnual.map(w => {
        const is1099 = w.workerType === '1099';
        const fedComp = is1099
          ? (w.contractor1099NonEmpCompCents ?? w.grossCents ?? 0)
          : (w.box1WagesCents ?? w.fitWagesCents ?? 0);
        const fedTaxes = is1099
          ? 0
          : ((w.box2FedPitCents ?? w.fitWithheldCents ?? 0) + (w.box4SsTaxCents ?? w.ssTaxCents ?? 0) + (w.box6MedTaxCents ?? w.medicareTaxCents ?? 0));
        const caTaxes = is1099
          ? 0
          : ((w.box17CaPitCents ?? w.caPitWithheldCents ?? 0) + (w.box14CaSdiCents ?? w.caSdiWithheldCents ?? 0));
        const formType = is1099 ? '1099' : 'w2';
        const overrideDocId = is1099 ? `1099_${w.employeeId}_${year}` : `w2_${w.employeeId}_${year}`;
        const editLabel = is1099 ? 'Edit 1099-NEC' : 'Edit W-2';
        return `
          <tr>
            <td data-label="Worker">
              <strong>${escapeHtml(w.fullName)}</strong>
              ${w.isAdjusted ? '<span class="badge-adjusted">Adjusted</span>' : ''}
            </td>
            <td data-label="Form">${is1099 ? '1099-NEC' : 'W-2'}</td>
            <td data-label="Fed Wages / Nonemp Comp">${formatMoney(fedComp)}</td>
            <td data-label="FIT + FICA Withheld">${is1099 ? '$0.00' : formatMoney(fedTaxes)}</td>
            <td data-label="CA PIT + SDI">${is1099 ? '$0.00' : formatMoney(caTaxes)}</td>
            <td data-label="Actions" style="text-align: right; white-space: nowrap;">
              <button type="button" class="btn-outline btn-sm" style="margin-right: 4px;" onclick="window.openOfficialFormModal('${formType}', '${escapeHtml(w.employeeId)}', { employeeId: '${escapeHtml(w.employeeId)}', fullName: '${escapeHtml(w.fullName)}', year: ${year} })">Official ${is1099 ? '1099-NEC' : 'W-2'}</button>
              <button type="button" class="btn-outline btn-sm" onclick="window.openFormEditorModal('${formType}', '${overrideDocId}', { employeeId: '${escapeHtml(w.employeeId)}', fullName: '${escapeHtml(w.fullName)}', year: ${year} })">${editLabel}</button>
            </td>
          </tr>
        `;
      }).join('')
      : '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:16px;">No annual payroll runs recorded for this year yet.</td></tr>';
  }

  if (filingsBody) {
    filingsBody.innerHTML = payrollState.filings.length
      ? payrollState.filings.map(f => `
        <tr>
          <td data-label="Form / Deposit"><strong>${escapeHtml(f.filingType)}</strong></td>
          <td data-label="Period">${escapeHtml(f.periodKey || String(f.taxYear))}</td>
          <td data-label="Amount Paid">${formatMoney(f.amountPaidCents)}</td>
          <td data-label="Portal">${escapeHtml(f.portalUsed || 'Manual Portal')}</td>
          <td data-label="Confirmation #">${escapeHtml(f.confirmationRef || '-')}</td>
          <td data-label="Date"><span class="status-badge status-completed">${escapeHtml((f.status || 'confirmed').toUpperCase())}</span> ${escapeHtml(f.paymentDate || '')}</td>
        </tr>
      `).join('')
      : '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:16px;">No tax payments or filings logged yet.</td></tr>';
  }
}

/* ============================================================================
 * 4B. TAX FORM EDITOR MODAL (W-2, 1099-NEC, Form 941, DE 9, DE 9C)
 * ========================================================================== */

export function openFormEditorModal(rawFormType, targetId, meta = {}) {
  let formType = rawFormType;
  if (formType === '941') formType = 'form941';
  if (formType === 'de9') formType = 'caDe9';
  const modal = document.getElementById('payroll-form-editor-modal');
  const titleEl = document.getElementById('payroll-form-editor-title');
  const subEl = document.getElementById('payroll-form-editor-subtitle');
  const fieldsEl = document.getElementById('payroll-form-editor-fields');
  const resetBtn = document.getElementById('btn-pfe-reset');
  if (!modal || !fieldsEl) return;

  const year = Number(meta.year || payrollState.taxYear || 2026);
  const quarter = meta.quarter ? Number(meta.quarter) : null;
  const rawAgg = aggregateQuarterlyFilings(payrollState.runs, payrollState.employees, year, quarter || 1, payrollState.taxFormOverrides);

  document.getElementById('pfe-form-type').value = formType;
  document.getElementById('pfe-target-id').value = targetId;
  document.getElementById('pfe-year').value = year;
  document.getElementById('pfe-quarter').value = quarter || '';

  const overrideExists = Boolean(payrollState.taxFormOverrides && payrollState.taxFormOverrides[targetId]);
  if (resetBtn) {
    resetBtn.style.display = overrideExists ? 'inline-block' : 'none';
  }

  payrollState.editingFormOverride = { formType, targetId, meta };

  if (formType === 'w2') {
    const w = rawAgg.annualW2.find(x => x.employeeId === meta.employeeId) || {};
    if (titleEl) titleEl.textContent = `Edit Annual Form W-2: ${w.fullName || meta.fullName || 'Worker'}`;
    if (subEl) subEl.textContent = `Tax Year ${year} — SSA BSO & IRS wage and tax reporting`;
    fieldsEl.innerHTML = `
      <label class="pr-field"><span>Box 1: Wages, tips, other comp ($)</span><input type="number" step="0.01" min="0" id="pfe-w2-box1" class="crm-input" value="${fromCents(w.box1WagesCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>Box 2: Federal income tax ($)</span><input type="number" step="0.01" min="0" id="pfe-w2-box2" class="crm-input" value="${fromCents(w.box2FedPitCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>Box 3: Social Security wages ($)</span><input type="number" step="0.01" min="0" id="pfe-w2-box3" class="crm-input" value="${fromCents(w.box3SsWagesCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>Box 4: Social Security tax ($)</span><input type="number" step="0.01" min="0" id="pfe-w2-box4" class="crm-input" value="${fromCents(w.box4SsTaxCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>Box 5: Medicare wages ($)</span><input type="number" step="0.01" min="0" id="pfe-w2-box5" class="crm-input" value="${fromCents(w.box5MedWagesCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>Box 6: Medicare tax ($)</span><input type="number" step="0.01" min="0" id="pfe-w2-box6" class="crm-input" value="${fromCents(w.box6MedTaxCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>Box 7: Social Security tips ($)</span><input type="number" step="0.01" min="0" id="pfe-w2-box7" class="crm-input" value="${fromCents(w.box7SocialSecTipsCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>Box 10: Dependent care benefits ($)</span><input type="number" step="0.01" min="0" id="pfe-w2-box10" class="crm-input" value="${fromCents(w.box10DepCareCents ?? 0).toFixed(2)}"></label>
      <div class="pr-form-editor-subgrid pr-form-editor-subgrid-2">
        <label class="pr-field"><span>Box 12a Code</span><input type="text" maxlength="4" id="pfe-w2-box12a-code" class="crm-input" placeholder="e.g. D" value="${escapeHtml(w.box12aCode || '')}"></label>
        <label class="pr-field"><span>Box 12a Amount ($)</span><input type="number" step="0.01" min="0" id="pfe-w2-box12a-amt" class="crm-input" value="${fromCents(w.box12aAmountCents ?? 0).toFixed(2)}"></label>
      </div>
      <div class="pr-form-editor-subgrid pr-form-editor-subgrid-2">
        <label class="pr-field"><span>Box 12b Code</span><input type="text" maxlength="4" id="pfe-w2-box12b-code" class="crm-input" placeholder="e.g. DD" value="${escapeHtml(w.box12bCode || '')}"></label>
        <label class="pr-field"><span>Box 12b Amount ($)</span><input type="number" step="0.01" min="0" id="pfe-w2-box12b-amt" class="crm-input" value="${fromCents(w.box12bAmountCents ?? 0).toFixed(2)}"></label>
      </div>
      <div class="pr-form-editor-subgrid pr-form-editor-subgrid-2">
        <label class="pr-field"><span>Box 12c Code</span><input type="text" maxlength="4" id="pfe-w2-box12c-code" class="crm-input" placeholder="e.g. W" value="${escapeHtml(w.box12cCode || '')}"></label>
        <label class="pr-field"><span>Box 12c Amount ($)</span><input type="number" step="0.01" min="0" id="pfe-w2-box12c-amt" class="crm-input" value="${fromCents(w.box12cAmountCents ?? 0).toFixed(2)}"></label>
      </div>
      <div class="pr-form-editor-subgrid pr-form-editor-subgrid-2">
        <label class="pr-field"><span>Box 12d Code</span><input type="text" maxlength="4" id="pfe-w2-box12d-code" class="crm-input" placeholder="e.g. AA" value="${escapeHtml(w.box12dCode || '')}"></label>
        <label class="pr-field"><span>Box 12d Amount ($)</span><input type="number" step="0.01" min="0" id="pfe-w2-box12d-amt" class="crm-input" value="${fromCents(w.box12dAmountCents ?? 0).toFixed(2)}"></label>
      </div>
      <div style="grid-column: 1 / -1; display: flex; gap: 14px; flex-wrap: wrap; padding: 6px 0;">
        <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;"><input type="checkbox" id="pfe-w2-box13-stat" ${w.box13StatutoryEmployee ? 'checked' : ''}> Box 13 Statutory employee</label>
        <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;"><input type="checkbox" id="pfe-w2-box13-ret" ${w.box13RetirementPlan ? 'checked' : ''}> Box 13 Retirement plan</label>
        <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;"><input type="checkbox" id="pfe-w2-box13-sick" ${w.box13ThirdPartySickPay ? 'checked' : ''}> Box 13 Third-party sick pay</label>
      </div>
      <label class="pr-field"><span>Box 14: CA SDI withheld ($)</span><input type="number" step="0.01" min="0" id="pfe-w2-box14" class="crm-input" value="${fromCents(w.box14CaSdiCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>Box 16: State wages (CA PIT) ($)</span><input type="number" step="0.01" min="0" id="pfe-w2-box16" class="crm-input" value="${fromCents(w.box16CaWagesCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>Box 17: State tax (CA PIT) ($)</span><input type="number" step="0.01" min="0" id="pfe-w2-box17" class="crm-input" value="${fromCents(w.box17CaPitCents ?? 0).toFixed(2)}"></label>
      <div class="pr-form-editor-subgrid pr-form-editor-subgrid-3">
        <label class="pr-field"><span>Box 18 Local wages ($)</span><input type="number" step="0.01" min="0" id="pfe-w2-box18" class="crm-input" value="${fromCents(w.box18LocalWagesCents ?? 0).toFixed(2)}"></label>
        <label class="pr-field"><span>Box 19 Local tax ($)</span><input type="number" step="0.01" min="0" id="pfe-w2-box19" class="crm-input" value="${fromCents(w.box19LocalTaxCents ?? 0).toFixed(2)}"></label>
        <label class="pr-field"><span>Box 20 Locality name</span><input type="text" id="pfe-w2-box20" class="crm-input" placeholder="Leave blank if none" value="${escapeHtml(w.box20LocalityName || '')}"></label>
      </div>
    `;
  } else if (formType === '1099') {
    const w = rawAgg.annual1099.find(x => x.employeeId === meta.employeeId) || {};
    if (titleEl) titleEl.textContent = `Edit Form 1099-NEC: ${w.fullName || meta.fullName || 'Contractor'}`;
    if (subEl) subEl.textContent = `Tax Year ${year} — IRS IRIS Nonemployee Compensation`;
    fieldsEl.innerHTML = `
      <label class="pr-field" style="grid-column: 1 / -1;"><span>Box 1: Nonemployee compensation ($)</span><input type="number" step="0.01" min="0" id="pfe-1099-box1" class="crm-input" value="${fromCents(w.contractor1099NonEmpCompCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>Box 4: Federal income tax withheld ($)</span><input type="number" step="0.01" min="0" id="pfe-1099-box4" class="crm-input" value="${fromCents(w.box4FedPitCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>Box 5: State tax withheld ($)</span><input type="number" step="0.01" min="0" id="pfe-1099-box5" class="crm-input" value="${fromCents(w.box5StateTaxCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field" style="grid-column: 1 / -1;"><span>Box 7: State income ($)</span><input type="number" step="0.01" min="0" id="pfe-1099-box7" class="crm-input" value="${fromCents(w.box7StateIncomeCents ?? (w.contractor1099NonEmpCompCents ?? 0)).toFixed(2)}"></label>
    `;
  } else if (formType === 'form941') {
    const f = rawAgg.form941;
    if (titleEl) titleEl.textContent = `Edit IRS Form 941 Worksheet (${year} Q${quarter})`;
    if (subEl) subEl.textContent = `Employer quarterly federal tax return lines`;
    fieldsEl.innerHTML = `
      <label class="pr-field"><span>Line 2: Wages, tips, other comp ($)</span><input type="number" step="0.01" min="0" id="pfe-941-l2" class="crm-input" value="${fromCents(f.totalWagesTipsCompCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>Line 3: Federal income tax withheld ($)</span><input type="number" step="0.01" min="0" id="pfe-941-l3" class="crm-input" value="${fromCents(f.federalIncomeTaxCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>Line 5a col 1: Taxable SS wages ($)</span><input type="number" step="0.01" min="0" id="pfe-941-l5a" class="crm-input" value="${fromCents(f.taxableSsWagesCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>Line 5b col 1: Taxable SS tips ($)</span><input type="number" step="0.01" min="0" id="pfe-941-l5b" class="crm-input" value="${fromCents(f.taxableSocialSecurityTipsCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>Line 5c col 1: Taxable Medicare wages ($)</span><input type="number" step="0.01" min="0" id="pfe-941-l5c" class="crm-input" value="${fromCents(f.taxableMedicareWagesCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>Line 5d col 1: Add'l Medicare > $200k ($)</span><input type="number" step="0.01" min="0" id="pfe-941-l5d" class="crm-input" value="${fromCents(f.additionalMedicareTaxCents ? Math.round(f.additionalMedicareTaxCents / 0.009) : 0).toFixed(2)}"></label>
    `;
  } else if (formType === 'caDe9') {
    const d = rawAgg.caDe9;
    if (titleEl) titleEl.textContent = `Edit CA EDD DE 9 Worksheet (${year} Q${quarter})`;
    if (subEl) subEl.textContent = `California quarterly state return values`;
    fieldsEl.innerHTML = `
      <label class="pr-field"><span>Total Subject Wages ($)</span><input type="number" step="0.01" min="0" id="pfe-de9-subject" class="crm-input" value="${fromCents(d.totalSubjectWagesCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>UI Taxable Wages ($)</span><input type="number" step="0.01" min="0" id="pfe-de9-uiwages" class="crm-input" value="${fromCents(d.uiTaxableWagesCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>Employer UI Tax ($)</span><input type="number" step="0.01" min="0" id="pfe-de9-uitax" class="crm-input" value="${fromCents(d.uiTaxCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>Employer ETT Tax ($)</span><input type="number" step="0.01" min="0" id="pfe-de9-etttax" class="crm-input" value="${fromCents(d.ettTaxCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>CA SDI Tax Withheld ($)</span><input type="number" step="0.01" min="0" id="pfe-de9-sditax" class="crm-input" value="${fromCents(d.sdiTaxCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>CA PIT Withheld ($)</span><input type="number" step="0.01" min="0" id="pfe-de9-pittax" class="crm-input" value="${fromCents(d.pitWithheldCents ?? 0).toFixed(2)}"></label>
    `;
  } else if (formType === 'de9c') {
    const row = rawAgg.caDe9cWorkers.find(x => x.employeeId === meta.employeeId) || {};
    if (titleEl) titleEl.textContent = `Edit CA DE 9C Line: ${row.fullName || meta.fullName || 'Employee'}`;
    if (subEl) subEl.textContent = `${year} Q${quarter} individual employee quarterly wage detail`;
    fieldsEl.innerHTML = `
      <label class="pr-field"><span>Total Subject Wages ($)</span><input type="number" step="0.01" min="0" id="pfe-de9c-subject" class="crm-input" value="${fromCents(row.totalSubjectWagesCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>PIT Wages ($)</span><input type="number" step="0.01" min="0" id="pfe-de9c-pitwages" class="crm-input" value="${fromCents(row.pitWagesCents ?? 0).toFixed(2)}"></label>
      <label class="pr-field"><span>PIT Withheld ($)</span><input type="number" step="0.01" min="0" id="pfe-de9c-pitwithheld" class="crm-input" value="${fromCents(row.pitWithheldCents ?? 0).toFixed(2)}"></label>
    `;
  }

  modal.style.display = 'flex';
  modal.classList.add('open');
}
window.openFormEditorModal = openFormEditorModal;

export function closeFormEditorModal() {
  const modal = document.getElementById('payroll-form-editor-modal');
  if (!modal) return;
  modal.classList.remove('open');
  modal.style.display = 'none';
  payrollState.editingFormOverride = null;
}
window.closeFormEditorModal = closeFormEditorModal;

export async function saveFormOverride(e) {
  if (e && e.preventDefault) e.preventDefault();
  const formType = document.getElementById('pfe-form-type')?.value;
  const targetId = document.getElementById('pfe-target-id')?.value;
  const year = Number(document.getElementById('pfe-year')?.value) || 2026;
  const quarter = Number(document.getElementById('pfe-quarter')?.value) || null;
  if (!formType || !targetId) return;

  const num = (id) => toCents(document.getElementById(id)?.value || 0);
  const data = {
    formType,
    targetId,
    year,
    quarter,
    updatedAt: serverTimestamp()
  };

  if (formType === 'w2') {
    data.box1WagesCents = num('pfe-w2-box1');
    data.box2FedPitCents = num('pfe-w2-box2');
    data.box3SsWagesCents = num('pfe-w2-box3');
    data.box4SsTaxCents = num('pfe-w2-box4');
    data.box5MedWagesCents = num('pfe-w2-box5');
    data.box6MedTaxCents = num('pfe-w2-box6');
    data.box7SocialSecTipsCents = num('pfe-w2-box7');
    data.box10DepCareCents = num('pfe-w2-box10');
    data.box12aCode = document.getElementById('pfe-w2-box12a-code')?.value?.trim()?.toUpperCase() || '';
    data.box12aAmountCents = num('pfe-w2-box12a-amt');
    data.box12bCode = document.getElementById('pfe-w2-box12b-code')?.value?.trim()?.toUpperCase() || '';
    data.box12bAmountCents = num('pfe-w2-box12b-amt');
    data.box12cCode = document.getElementById('pfe-w2-box12c-code')?.value?.trim()?.toUpperCase() || '';
    data.box12cAmountCents = num('pfe-w2-box12c-amt');
    data.box12dCode = document.getElementById('pfe-w2-box12d-code')?.value?.trim()?.toUpperCase() || '';
    data.box12dAmountCents = num('pfe-w2-box12d-amt');
    data.box13StatutoryEmployee = Boolean(document.getElementById('pfe-w2-box13-stat')?.checked);
    data.box13RetirementPlan = Boolean(document.getElementById('pfe-w2-box13-ret')?.checked);
    data.box13ThirdPartySickPay = Boolean(document.getElementById('pfe-w2-box13-sick')?.checked);
    data.box14CaSdiCents = num('pfe-w2-box14');
    data.box16CaWagesCents = num('pfe-w2-box16');
    data.box17CaPitCents = num('pfe-w2-box17');
    data.box18LocalWagesCents = num('pfe-w2-box18');
    data.box19LocalTaxCents = num('pfe-w2-box19');
    data.box20LocalityName = document.getElementById('pfe-w2-box20')?.value?.trim() || '';
  } else if (formType === '1099') {
    data.contractor1099NonEmpCompCents = num('pfe-1099-box1');
    data.box4FedPitCents = num('pfe-1099-box4');
    data.box5StateTaxCents = num('pfe-1099-box5');
    data.box7StateIncomeCents = num('pfe-1099-box7');
  } else if (formType === 'form941') {
    data.totalWagesTipsCompCents = num('pfe-941-l2');
    data.federalIncomeTaxCents = num('pfe-941-l3');
    data.taxableSsWagesCents = num('pfe-941-l5a');
    data.taxableSsTaxCents = Math.round(data.taxableSsWagesCents * 0.124);
    data.taxableSocialSecurityTipsCents = num('pfe-941-l5b');
    data.taxableMedicareWagesCents = num('pfe-941-l5c');
    data.taxableMedicareTaxCents = Math.round(data.taxableMedicareWagesCents * 0.029);
    const addlMedWages = num('pfe-941-l5d');
    data.additionalMedicareTaxCents = Math.round(addlMedWages * 0.009);
  } else if (formType === 'caDe9') {
    data.totalSubjectWagesCents = num('pfe-de9-subject');
    data.uiTaxableWagesCents = num('pfe-de9-uiwages');
    data.uiTaxCents = num('pfe-de9-uitax');
    data.ettTaxCents = num('pfe-de9-etttax');
    data.sdiTaxCents = num('pfe-de9-sditax');
    data.pitWithheldCents = num('pfe-de9-pittax');
  } else if (formType === 'de9c') {
    data.totalSubjectWagesCents = num('pfe-de9c-subject');
    data.pitWagesCents = num('pfe-de9c-pitwages');
    data.pitWithheldCents = num('pfe-de9c-pitwithheld');
  }

  try {
    await setDoc(doc(db, 'payroll_tax_form_overrides', targetId), data, { merge: true });
    payrollState.taxFormOverrides[targetId] = data;
    closeFormEditorModal();
    renderTaxesTab();
    showToast('Saved tax form adjustments.');
  } catch (err) {
    console.error('Save form override error:', err);
    showToast(err.message || 'Failed to save form adjustments.', true);
  }
}
window.saveFormOverride = saveFormOverride;

export async function resetFormOverride() {
  const targetId = document.getElementById('pfe-target-id')?.value;
  if (!targetId) return;
  if (!confirm('Reset this form back to automatically calculated payroll values? Any manual adjustments will be removed.')) {
    return;
  }
  try {
    await deleteDoc(doc(db, 'payroll_tax_form_overrides', targetId));
    delete payrollState.taxFormOverrides[targetId];
    closeFormEditorModal();
    renderTaxesTab();
    showToast('Form adjustments removed. Reset to calculated values.');
  } catch (err) {
    console.error('Reset form override error:', err);
    showToast(err.message || 'Failed to reset form adjustments.', true);
  }
}
window.resetFormOverride = resetFormOverride;

/* ============================================================================
 * 4C. OFFICIAL GOVERNMENT FORMS VIEWER & PRINT CONTROLLER (W-2, 1099, 941, DE 9)
 * ========================================================================== */


let currentOfficialFormZoom = 1.0;

export function applyOfficialFormZoom(zoom) {
  const printableEl = document.getElementById('payroll-official-form-printable');
  const scrollPane = document.querySelector('#payroll-official-form-modal .irs-forms-scroll-pane');
  const zoomWrapper = document.getElementById('payroll-official-form-zoom-wrapper');
  const zoomLabel = document.getElementById('payroll-official-zoom-label');
  if (!printableEl || !scrollPane) return;

  const firstSheet = printableEl.querySelector('.irs-government-sheet');
  const baseSheetWidth = 780;
  const sheetWidth = firstSheet ? Math.max(740, firstSheet.scrollWidth || baseSheetWidth) : baseSheetWidth;
  const availWidth = Math.max(240, scrollPane.clientWidth - 24);

  let scale = 1.0;
  if (zoom === 'fit') {
    scale = Math.min(1.0, Math.max(0.30, availWidth / sheetWidth));
    currentOfficialFormZoom = 'fit';
    if (zoomLabel) zoomLabel.textContent = Math.round(scale * 100) + '% (Fit)';
  } else {
    scale = Math.min(2.0, Math.max(0.30, Number(zoom) || 1.0));
    currentOfficialFormZoom = scale;
    if (zoomLabel) zoomLabel.textContent = Math.round(scale * 100) + '%';
  }

  printableEl.style.transformOrigin = 'top center';
  printableEl.style.transform = 'scale(' + scale + ')';
  printableEl.style.width = sheetWidth + 'px';
  printableEl.style.margin = '0 auto';

  if (zoomWrapper) {
    if (scale < 1.0) {
      const unscaledHeight = printableEl.scrollHeight || 600;
      zoomWrapper.style.width = Math.min(availWidth, Math.ceil(sheetWidth * scale)) + 'px';
      zoomWrapper.style.height = (Math.ceil(unscaledHeight * scale) + 24) + 'px';
      zoomWrapper.style.overflow = 'hidden';
      zoomWrapper.style.margin = '0 auto';
    } else {
      zoomWrapper.style.width = 'auto';
      zoomWrapper.style.height = 'auto';
      zoomWrapper.style.overflow = 'visible';
      zoomWrapper.style.margin = '0 auto';
    }
  }
}

export function fitOfficialFormToScreen() {
  applyOfficialFormZoom('fit');
}
window.fitOfficialFormToScreen = fitOfficialFormToScreen;

export function resetOfficialFormZoom() {
  applyOfficialFormZoom(1.0);
}
window.resetOfficialFormZoom = resetOfficialFormZoom;

export function zoomInOfficialForm() {
  const cur = (typeof currentOfficialFormZoom === 'number') ? currentOfficialFormZoom : 1.0;
  const next = Math.round((cur + 0.15) * 100) / 100;
  applyOfficialFormZoom(next);
}
window.zoomInOfficialForm = zoomInOfficialForm;

export function zoomOutOfficialForm() {
  const cur = (typeof currentOfficialFormZoom === 'number') ? currentOfficialFormZoom : 1.0;
  const next = Math.max(0.30, Math.round((cur - 0.15) * 100) / 100);
  applyOfficialFormZoom(next);
}
window.zoomOutOfficialForm = zoomOutOfficialForm;

if (typeof window !== 'undefined') {
  let officialFormResizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(officialFormResizeTimer);
    officialFormResizeTimer = setTimeout(() => {
      const modal = document.getElementById('payroll-official-form-modal');
      if (modal && modal.classList.contains('open') && payrollState.activeOfficialForm?.viewMode === 'sheet') {
        if (currentOfficialFormZoom === 'fit' || window.innerWidth <= 840) {
          fitOfficialFormToScreen();
        } else {
          applyOfficialFormZoom(currentOfficialFormZoom);
        }
      }
    }, 100);
  });
}

export function openOfficialFormModal(formType, targetId, meta = {}) {
  const modal = document.getElementById('payroll-official-form-modal');
  const printableEl = document.getElementById('payroll-official-form-printable');
  if (!modal || !printableEl) return;

  const yearEl = document.getElementById('payroll-tax-year');
  const quarterEl = document.getElementById('payroll-tax-quarter');
  const selectedYear = yearEl ? Number(yearEl.value) : 2026;
  const selectedQuarter = quarterEl ? Number(quarterEl.value) : 1;

  const year = Number(meta.year || payrollState.taxYear || selectedYear || 2026);
  const quarter = meta.quarter ? Number(meta.quarter) : Number(payrollState.taxQuarter || selectedQuarter || 1);
  const rawAgg = aggregateQuarterlyFilings(payrollState.runs, payrollState.employees, year, quarter, payrollState.taxFormOverrides);

  // If targetId is not specified, auto-select first available worker
  let effectiveTargetId = targetId || meta.employeeId || null;
  if (!effectiveTargetId) {
    if (formType === 'w2') {
      effectiveTargetId = rawAgg.annualW2[0]?.employeeId || null;
    } else if (formType === '1099') {
      effectiveTargetId = rawAgg.annual1099[0]?.employeeId || null;
    }
  }

  payrollState.activeOfficialForm = {
    formType,
    targetId: effectiveTargetId,
    meta: {
      ...meta,
      employeeId: effectiveTargetId || meta.employeeId
    },
    year,
    quarter,
    currentCopy: 'B',
    showFullTin: payrollState.activeOfficialForm?.showFullTin || false,
    formStatus: payrollState.activeOfficialForm?.formStatus || 'auto',
    viewMode: (typeof window !== 'undefined' && window.innerWidth < 768) ? 'summary' : 'sheet',
    rawAgg
  };

  renderActiveOfficialForm();
  modal.classList.add('open');
  modal.style.display = 'flex';
  setTimeout(() => {
    if (payrollState.activeOfficialForm?.viewMode === 'sheet') {
      if (window.innerWidth <= 840) {
        fitOfficialFormToScreen();
      } else {
        resetOfficialFormZoom();
      }
    }
  }, 60);
}
window.openOfficialFormModal = openOfficialFormModal;

export function renderActiveOfficialForm() {
  const state = payrollState.activeOfficialForm;
  if (!state) return;

  const titleEl = document.getElementById('payroll-official-form-title');
  const subEl = document.getElementById('payroll-official-form-subtitle');
  const printableEl = document.getElementById('payroll-official-form-printable');
  const copyPillsEl = document.getElementById('payroll-official-copy-pills');
  const workerWrapEl = document.getElementById('payroll-official-worker-wrap');
  const workerSelectEl = document.getElementById('payroll-official-worker-select');
  const quarterWrapEl = document.getElementById('payroll-official-quarter-wrap');
  const quarterSelectEl = document.getElementById('payroll-official-quarter-select');
  const showFullTinEl = document.getElementById('payroll-official-show-full-tin');
  const statusWrapEl = document.getElementById('payroll-official-status-wrap');
  const statusSelectEl = document.getElementById('payroll-official-status-select');
  if (!printableEl) return;

  const { formType, targetId, meta, year, quarter, currentCopy, showFullTin, formStatus, rawAgg } = state;
  const employer = payrollState.config || EMPLOYER_DEFAULTS;
  const latestPayDate = rawAgg.latestPayDate || toLocalYmd(new Date());

  if (showFullTinEl) showFullTinEl.checked = Boolean(showFullTin);
  if (statusSelectEl) statusSelectEl.value = formStatus || 'auto';
  if (statusWrapEl) {
    statusWrapEl.style.display = (formType === 'w2' || formType === '1099' || formType === 'form940') ? 'flex' : 'none';
  }

  if (formType === 'w2') {
    if (quarterWrapEl) quarterWrapEl.style.display = 'none';
    const w2Workers = rawAgg.annualW2 || [];
    const effectiveWorkerId = targetId || meta.employeeId || w2Workers[0]?.employeeId || '';
    if (workerWrapEl && workerSelectEl) {
      workerWrapEl.style.display = 'flex';
      workerSelectEl.innerHTML = w2Workers.length
        ? w2Workers.map(w => `<option value="${escapeHtml(w.employeeId)}"${w.employeeId === effectiveWorkerId ? ' selected' : ''}>${escapeHtml(w.fullName)}</option>`).join('')
        : `<option value="${escapeHtml(effectiveWorkerId)}">${escapeHtml(meta.fullName || 'Employee')}</option>`;
    }

    if (copyPillsEl) {
      copyPillsEl.style.display = 'flex';
      const pills = [
        { code: 'A', label: 'Copy A (SSA BSO)' },
        { code: 'B', label: 'Copy B (Federal)' },
        { code: 'C', label: 'Copy C (Employee)' },
        { code: '2', label: 'Copy 2 (CA State)' },
        { code: 'D', label: 'Copy D (Employer)' },
        { code: 'ALL', label: 'Full Multi-Copy Packet' }
      ];
      copyPillsEl.innerHTML = `
        <span class="irs-copy-label">Copy:</span>
        ${pills.map(p => `
          <button type="button" class="btn-outline btn-sm irs-copy-pill ${currentCopy === p.code ? 'active' : ''}" data-copy="${p.code}" onclick="window.switchOfficialFormCopy('${p.code}')">${p.label}</button>
        `).join('')}
      `;
    }

    const worker = rawAgg.annualW2.find(w => w.employeeId === effectiveWorkerId) || {
      fullName: meta.fullName || 'Employee',
      employeeId: effectiveWorkerId,
      ssn: meta.ssn || '',
      ssnLast4: meta.ssnLast4 || '0000',
      address: meta.address
    };
    if (titleEl) titleEl.textContent = `Official IRS Form W-2: ${worker.fullName}`;
    if (subEl) subEl.textContent = `Tax Year ${year} — Wage and Tax Statement (OMB No. 1545-0008)`;

    printableEl.innerHTML = renderOfficialW2Html({
      worker,
      employer,
      year,
      copy: currentCopy,
      showFullTin: Boolean(showFullTin),
      formStatus: formStatus || 'auto',
      latestPayDate: worker.latestPayDate || latestPayDate
    });
  } else if (formType === '1099') {
    if (quarterWrapEl) quarterWrapEl.style.display = 'none';
    const necWorkers = rawAgg.annual1099 || [];
    const effectiveContractorId = targetId || meta.employeeId || necWorkers[0]?.employeeId || '';
    if (workerWrapEl && workerSelectEl) {
      workerWrapEl.style.display = 'flex';
      workerSelectEl.innerHTML = necWorkers.length
        ? necWorkers.map(c => `<option value="${escapeHtml(c.employeeId)}"${c.employeeId === effectiveContractorId ? ' selected' : ''}>${escapeHtml(c.fullName)}</option>`).join('')
        : `<option value="${escapeHtml(effectiveContractorId)}">${escapeHtml(meta.fullName || 'Independent Contractor')}</option>`;
    }

    if (copyPillsEl) {
      copyPillsEl.style.display = 'flex';
      const pills = [
        { code: 'A', label: 'Copy A (IRS IRIS)' },
        { code: 'B', label: 'Copy B (Recipient)' },
        { code: 'C', label: 'Copy C (Payer)' },
        { code: '1', label: 'Copy 1 (CA EDD)' },
        { code: '2', label: 'Copy 2 (State Return)' },
        { code: 'ALL', label: 'Full Multi-Copy Packet' }
      ];
      copyPillsEl.innerHTML = `
        <span class="irs-copy-label">Copy:</span>
        ${pills.map(p => `
          <button type="button" class="btn-outline btn-sm irs-copy-pill ${currentCopy === p.code ? 'active' : ''}" data-copy="${p.code}" onclick="window.switchOfficialFormCopy('${p.code}')">${p.label}</button>
        `).join('')}
      `;
    }

    const contractor = rawAgg.annual1099.find(c => c.employeeId === effectiveContractorId) || {
      fullName: meta.fullName || 'Independent Contractor',
      employeeId: effectiveContractorId,
      ssn: meta.ssn || '',
      ssnLast4: meta.ssnLast4 || '0000',
      address: meta.address
    };
    if (titleEl) titleEl.textContent = `Official IRS Form 1099-NEC: ${contractor.fullName}`;
    if (subEl) subEl.textContent = `Tax Year ${year} — Nonemployee Compensation (OMB No. 1545-0116)`;

    printableEl.innerHTML = renderOfficial1099NecHtml({
      contractor,
      employer,
      year,
      copy: currentCopy,
      showFullTin: Boolean(showFullTin),
      formStatus: formStatus || 'auto',
      latestPayDate: contractor.latestPayDate || latestPayDate
    });
  } else if (formType === 'form941') {
    if (workerWrapEl) workerWrapEl.style.display = 'none';
    if (copyPillsEl) copyPillsEl.style.display = 'none';
    if (quarterWrapEl && quarterSelectEl) {
      quarterWrapEl.style.display = 'flex';
      quarterSelectEl.value = String(quarter);
    }
    if (titleEl) titleEl.textContent = `Official IRS Form 941: Quarter ${quarter} ${year}`;
    if (subEl) subEl.textContent = "Employer's QUARTERLY Federal Tax Return (OMB No. 1545-0029)";

    printableEl.innerHTML = renderOfficialForm941Html({
      filing: rawAgg.form941,
      employer,
      year,
      quarter,
      showFullTin: Boolean(showFullTin)
    });
  } else if (formType === 'caDe9') {
    if (workerWrapEl) workerWrapEl.style.display = 'none';
    if (copyPillsEl) copyPillsEl.style.display = 'none';
    if (quarterWrapEl && quarterSelectEl) {
      quarterWrapEl.style.display = 'flex';
      quarterSelectEl.value = String(quarter);
    }
    if (titleEl) titleEl.textContent = `Official CA EDD Form DE 9 & DE 9C: Quarter ${quarter} ${year}`;
    if (subEl) subEl.textContent = "State of California Employment Development Department Return & Continuation Roster";

    printableEl.innerHTML = renderOfficialCaDe9Html({
      caDe9: rawAgg.caDe9,
      caDe9cWorkers: rawAgg.caDe9cWorkers,
      employer,
      year,
      quarter,
      showFullTin: Boolean(showFullTin)
    });
  } else if (formType === 'form940') {
    if (workerWrapEl) workerWrapEl.style.display = 'none';
    if (copyPillsEl) copyPillsEl.style.display = 'none';
    if (quarterWrapEl) quarterWrapEl.style.display = 'none';
    if (titleEl) titleEl.textContent = `Official IRS Form 940: Tax Year ${year}`;
    if (subEl) subEl.textContent = "Employer's Annual Federal Unemployment (FUTA) Tax Return (OMB No. 1545-0028)";

    setTimeout(() => {
      if (currentOfficialFormZoom === 'fit' || window.innerWidth <= 720) {
        fitOfficialFormToScreen();
      } else {
        applyOfficialFormZoom(currentOfficialFormZoom);
      }
    }, 40);
    printableEl.innerHTML = renderOfficialForm940Html({
      filing: rawAgg.form940,
      employer,
      year,
      showFullTin: Boolean(showFullTin),
      formStatus: formStatus || 'auto',
      latestPayDate
    });
  }

  // Populate responsive mobile summary cards
  const summaryEl = document.getElementById('payroll-official-form-summary');
  if (summaryEl) {
    summaryEl.innerHTML = renderOfficialFormSummaryHtml({
      formType,
      rawAgg,
      year,
      quarter,
      employer,
      worker: (formType === 'w2') ? (rawAgg.annualW2.find(w => w.employeeId === (targetId || meta.employeeId)) || rawAgg.annualW2[0] || {}) : null,
      contractor: (formType === '1099') ? (rawAgg.annual1099.find(c => c.employeeId === (targetId || meta.employeeId)) || rawAgg.annual1099[0] || {}) : null,
      currentCopy,
      showFullTin
    });
  }

  const activeView = state.viewMode || ((typeof window !== 'undefined' && window.innerWidth < 768) ? 'summary' : 'sheet');
  switchOfficialFormView(activeView);
}

export function toggleOfficialFormFullTin(checked) {
  if (!payrollState.activeOfficialForm) return;
  payrollState.activeOfficialForm.showFullTin = Boolean(checked);
  if (checked) {
    logPayrollAuditEvent('unmask_official_form_tin', {
      formType: payrollState.activeOfficialForm.formType,
      year: payrollState.activeOfficialForm.year,
      copy: payrollState.activeOfficialForm.currentCopy
    });
  }
  renderActiveOfficialForm();
}
window.toggleOfficialFormFullTin = toggleOfficialFormFullTin;

export function switchOfficialFormStatus(status) {
  if (!payrollState.activeOfficialForm) return;
  payrollState.activeOfficialForm.formStatus = status || 'auto';
  renderActiveOfficialForm();
}
window.switchOfficialFormStatus = switchOfficialFormStatus;

export function closeOfficialFormModal() {
  const modal = document.getElementById('payroll-official-form-modal');
  if (modal) {
    modal.classList.remove('open');
    modal.style.display = 'none';
  }
  payrollState.activeOfficialForm = null;
}
window.closeOfficialFormModal = closeOfficialFormModal;

export function switchOfficialFormView(viewMode) {
  if (payrollState.activeOfficialForm) {
    payrollState.activeOfficialForm.viewMode = viewMode;
  }
  payrollState.officialFormView = viewMode;

  const summaryEl = document.getElementById('payroll-official-form-summary');
  const zoomWrapper = document.getElementById('payroll-official-form-zoom-wrapper');
  const zoomControls = document.querySelector('#payroll-official-form-modal .irs-zoom-controls');
  const sumBtn = document.getElementById('irs-view-summary-btn');
  const sheetBtn = document.getElementById('irs-view-sheet-btn');

  if (viewMode === 'summary') {
    if (summaryEl) summaryEl.style.display = 'flex';
    if (zoomWrapper) zoomWrapper.style.display = 'none';
    if (zoomControls) zoomControls.style.display = 'none';
    if (sumBtn) sumBtn.classList.add('active');
    if (sheetBtn) sheetBtn.classList.remove('active');
  } else {
    if (summaryEl) summaryEl.style.display = 'none';
    if (zoomWrapper) zoomWrapper.style.display = 'flex';
    if (zoomControls) zoomControls.style.display = 'inline-flex';
    if (sumBtn) sumBtn.classList.remove('active');
    if (sheetBtn) sheetBtn.classList.add('active');
    setTimeout(() => {
      if (typeof window !== 'undefined' && window.innerWidth <= 840) {
        fitOfficialFormToScreen();
      } else {
        resetOfficialFormZoom();
      }
    }, 50);
  }
}
window.switchOfficialFormView = switchOfficialFormView;

export function renderOfficialFormSummaryHtml(data) {
  const { formType, rawAgg, year, quarter, employer, worker, contractor, currentCopy, showFullTin } = data;
  const maskEin = (ein) => {
    if (!ein) return '**-***0000';
    const clean = String(ein).replace(/\D/g, '');
    return clean.length >= 4 ? '**-***' + clean.slice(-4) : '**-***0000';
  };

  if (formType === 'form941') {
    const f = rawAgg?.form941 || {};
    return `
      <div class="irs-summary-card">
        <div class="irs-summary-card-header">
          <div>
            <h3 class="irs-summary-title">IRS Form 941 Return Summary</h3>
            <div class="irs-summary-meta-row">
              <span class="irs-summary-tag accent">Quarter ${quarter} (${year})</span>
              <span class="irs-summary-tag">EIN: ${showFullTin ? (employer?.fein || '99-8877665') : maskEin(employer?.fein)}</span>
              <span class="irs-summary-tag green">100% Tax Compliant</span>
            </div>
          </div>
          <button type="button" class="btn-primary btn-sm" onclick="window.printOfficialForm()">Print / Save PDF</button>
        </div>

        <div class="irs-summary-section-title">Part 1: Wages, Tips &amp; Federal Withholding</div>
        
        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line 1</span>
            <div class="irs-line-desc">Number of employees who received wages this quarter</div>
          </div>
          <div class="irs-line-value">${f.numberOfEmployees ?? 0} workers</div>
        </div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line 2</span>
            <div class="irs-line-desc">Total wages, tips, and other compensation</div>
          </div>
          <div class="irs-line-value">${formatMoney(f.totalWagesTipsCompCents ?? 0)}</div>
        </div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line 3</span>
            <div class="irs-line-desc">Federal income tax withheld from wages</div>
          </div>
          <div class="irs-line-value">${formatMoney(f.federalIncomeTaxCents ?? 0)}</div>
        </div>

        <div class="irs-summary-section-title">Social Security &amp; Medicare Taxes (Line 5)</div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line 5a</span>
            <div>
              <div class="irs-line-desc">Taxable Social Security wages</div>
              <span class="irs-line-calc">${formatMoney(f.taxableSsWagesCents ?? 0)} &times; 12.4% (6.2% worker + 6.2% employer)</span>
            </div>
          </div>
          <div class="irs-line-value">${formatMoney(f.socialSecurityTaxCents ?? 0)}</div>
        </div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line 5c</span>
            <div>
              <div class="irs-line-desc">Taxable Medicare wages and tips</div>
              <span class="irs-line-calc">${formatMoney(f.taxableMedicareWagesCents ?? 0)} &times; 2.9% (1.45% worker + 1.45% employer)</span>
            </div>
          </div>
          <div class="irs-line-value">${formatMoney(f.medicareTaxCents ?? 0)}</div>
        </div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line 5e</span>
            <div class="irs-line-desc">Total Social Security and Medicare taxes</div>
          </div>
          <div class="irs-line-value">${formatMoney(f.totalSsAndMedTaxesCents ?? 0)}</div>
        </div>

        <div class="irs-summary-section-title">Tax Liability &amp; Balance Due</div>

        <div class="irs-summary-line highlight">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line 6</span>
            <div class="irs-line-desc">Total taxes before adjustments (Line 3 + Line 5e)</div>
          </div>
          <div class="irs-line-value">${formatMoney(f.totalTaxesBeforeAdjustmentsCents ?? 0)}</div>
        </div>

        <div class="irs-summary-line highlight">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line 10</span>
            <div class="irs-line-desc">Total taxes after adjustments</div>
          </div>
          <div class="irs-line-value">${formatMoney(f.totalTaxesAfterAdjustmentsCents ?? 0)}</div>
        </div>

        <div class="irs-summary-line due">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line 14</span>
            <div>
              <div class="irs-line-desc" style="color: #ef4444; font-weight: 800;">Balance Due to IRS (Deposit via EFTPS)</div>
              <span class="irs-line-calc">Quarterly deposit liability owed to the U.S. Treasury</span>
            </div>
          </div>
          <div class="irs-line-value" style="color: #ef4444; font-size: 16px;">${formatMoney(f.balanceDueCents ?? f.totalTaxesAfterAdjustmentsCents ?? 0)}</div>
        </div>

        <div class="irs-summary-section-title">Part 2: Monthly Deposit Schedule</div>
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 140px), 1fr)); gap: 8px; margin-top: 6px;">
          <div style="background: var(--hover-bg); border: 1px solid var(--border-admin); border-radius: 2px; padding: 10px; text-align: center;">
            <div style="font-size: 10.5px; color: var(--text-muted); text-transform: uppercase;">Month 1</div>
            <strong style="font-family: monospace; font-size: 13px; color: var(--text-main);">${formatMoney(f.month1LiabilityCents ?? 0)}</strong>
          </div>
          <div style="background: var(--hover-bg); border: 1px solid var(--border-admin); border-radius: 2px; padding: 10px; text-align: center;">
            <div style="font-size: 10.5px; color: var(--text-muted); text-transform: uppercase;">Month 2</div>
            <strong style="font-family: monospace; font-size: 13px; color: var(--text-main);">${formatMoney(f.month2LiabilityCents ?? 0)}</strong>
          </div>
          <div style="background: var(--hover-bg); border: 1px solid var(--border-admin); border-radius: 2px; padding: 10px; text-align: center;">
            <div style="font-size: 10.5px; color: var(--text-muted); text-transform: uppercase;">Month 3</div>
            <strong style="font-family: monospace; font-size: 13px; color: var(--text-main);">${formatMoney(f.month3LiabilityCents ?? 0)}</strong>
          </div>
        </div>
      </div>
    `;
  }

  if (formType === 'w2') {
    const w = worker || {};
    return `
      <div class="irs-summary-card">
        <div class="irs-summary-card-header">
          <div>
            <h3 class="irs-summary-title">Form W-2 Summary: ${escapeHtml(w.fullName || 'Employee')}</h3>
            <div class="irs-summary-meta-row">
              <span class="irs-summary-tag accent">Tax Year ${year}</span>
              <span class="irs-summary-tag">SSN: ${showFullTin && w.ssn ? escapeHtml(w.ssn) : escapeHtml(maskSsn(w.ssnLast4 || w.ssn))}</span>
              <span class="irs-summary-tag green">Copy ${currentCopy || 'B'}</span>
            </div>
          </div>
          <button type="button" class="btn-primary btn-sm" onclick="window.printOfficialForm()">Print / Save PDF</button>
        </div>

        <div class="irs-summary-section-title">Federal Wage &amp; Tax Withholding</div>

        <div class="irs-summary-line highlight">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Box 1</span>
            <div class="irs-line-desc">Wages, tips, other compensation</div>
          </div>
          <div class="irs-line-value">${formatMoney(w.wagesTipsOtherCompCents ?? 0)}</div>
        </div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Box 2</span>
            <div class="irs-line-desc">Federal income tax withheld</div>
          </div>
          <div class="irs-line-value">${formatMoney(w.federalIncomeTaxWithheldCents ?? 0)}</div>
        </div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Box 3</span>
            <div class="irs-line-desc">Social Security wages</div>
          </div>
          <div class="irs-line-value">${formatMoney(w.socialSecurityWagesCents ?? 0)}</div>
        </div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Box 4</span>
            <div class="irs-line-desc">Social Security tax withheld (6.2%)</div>
          </div>
          <div class="irs-line-value">${formatMoney(w.socialSecurityTaxWithheldCents ?? 0)}</div>
        </div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Box 5</span>
            <div class="irs-line-desc">Medicare wages and tips</div>
          </div>
          <div class="irs-line-value">${formatMoney(w.medicareWagesAndTipsCents ?? 0)}</div>
        </div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Box 6</span>
            <div class="irs-line-desc">Medicare tax withheld (1.45%)</div>
          </div>
          <div class="irs-line-value">${formatMoney(w.medicareTaxWithheldCents ?? 0)}</div>
        </div>

        <div class="irs-summary-section-title">State &amp; Local Taxes (California EDD)</div>

        <div class="irs-summary-line highlight">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Box 16</span>
            <div class="irs-line-desc">California State wages, tips, etc.</div>
          </div>
          <div class="irs-line-value">${formatMoney(w.stateWagesCents ?? 0)}</div>
        </div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Box 17</span>
            <div class="irs-line-desc">California State Income Tax (CA PIT) withheld</div>
          </div>
          <div class="irs-line-value">${formatMoney(w.stateIncomeTaxCents ?? 0)}</div>
        </div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Box 19</span>
            <div>
              <div class="irs-line-desc">California State Disability Insurance (CA SDI 1.3%)</div>
              <span class="irs-line-calc">Worker disability &amp; PFL mandatory state insurance</span>
            </div>
          </div>
          <div class="irs-line-value">${formatMoney(w.localIncomeTaxCents ?? 0)}</div>
        </div>
      </div>
    `;
  }

  if (formType === 'caDe9') {
    const d = rawAgg?.caDe9 || {};
    return `
      <div class="irs-summary-card">
        <div class="irs-summary-card-header">
          <div>
            <h3 class="irs-summary-title">California EDD Form DE 9 &amp; DE 9C</h3>
            <div class="irs-summary-meta-row">
              <span class="irs-summary-tag accent">Quarter ${quarter} (${year})</span>
              <span class="irs-summary-tag">EDD Acct: ${showFullTin ? (employer?.eddAccountNumber || '704-5829-4') : maskEin(employer?.eddAccountNumber)}</span>
              <span class="irs-summary-tag green">State Compliant</span>
            </div>
          </div>
          <button type="button" class="btn-primary btn-sm" onclick="window.printOfficialForm()">Print / Save PDF</button>
        </div>

        <div class="irs-summary-section-title">Form DE 9: Quarterly Contributions &amp; Report of Wages</div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line A</span>
            <div class="irs-line-desc">Number of regular employees receiving wages</div>
          </div>
          <div class="irs-line-value">${d.employeeCount ?? 0} workers</div>
        </div>

        <div class="irs-summary-line highlight">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line B</span>
            <div class="irs-line-desc">Total subject wages paid this quarter</div>
          </div>
          <div class="irs-line-value">${formatMoney(d.totalSubjectWagesCents ?? 0)}</div>
        </div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line C</span>
            <div>
              <div class="irs-line-desc">Unemployment Insurance (UI) Contributions</div>
              <span class="irs-line-calc">${formatMoney(d.uiTaxableWagesCents ?? 0)} &times; ${((d.uiRate ?? 0.034) * 100).toFixed(1)}%</span>
            </div>
          </div>
          <div class="irs-line-value">${formatMoney(d.uiContributionsCents ?? 0)}</div>
        </div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line D</span>
            <div>
              <div class="irs-line-desc">Employment Training Tax (ETT) Contributions</div>
              <span class="irs-line-calc">${formatMoney(d.uiTaxableWagesCents ?? 0)} &times; ${((d.ettRate ?? 0.001) * 100).toFixed(1)}%</span>
            </div>
          </div>
          <div class="irs-line-value">${formatMoney(d.ettContributionsCents ?? 0)}</div>
        </div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line E</span>
            <div>
              <div class="irs-line-desc">State Disability Insurance (SDI) Contributions</div>
              <span class="irs-line-calc">${formatMoney(d.sdiTaxableWagesCents ?? 0)} &times; ${((d.sdiRate ?? 0.013) * 100).toFixed(1)}%</span>
            </div>
          </div>
          <div class="irs-line-value">${formatMoney(d.sdiContributionsCents ?? 0)}</div>
        </div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line F</span>
            <div class="irs-line-desc">California Personal Income Tax (PIT) Withheld</div>
          </div>
          <div class="irs-line-value">${formatMoney(d.pitWithheldCents ?? 0)}</div>
        </div>

        <div class="irs-summary-line highlight">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line G</span>
            <div class="irs-line-desc">Subtotal Contributions &amp; Withholdings (C + D + E + F)</div>
          </div>
          <div class="irs-line-value">${formatMoney(d.subtotalCents ?? 0)}</div>
        </div>

        <div class="irs-summary-line due">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line I</span>
            <div>
              <div class="irs-line-desc" style="color: #ef4444; font-weight: 800;">Total Taxes Due to California EDD</div>
              <span class="irs-line-calc">Quarterly state tax remittance (e-Services for Business)</span>
            </div>
          </div>
          <div class="irs-line-value" style="color: #ef4444; font-size: 16px;">${formatMoney(d.totalTaxesDueCents ?? d.subtotalCents ?? 0)}</div>
        </div>
      </div>
    `;
  }

  if (formType === '1099') {
    const c = contractor || {};
    return `
      <div class="irs-summary-card">
        <div class="irs-summary-card-header">
          <div>
            <h3 class="irs-summary-title">Form 1099-NEC Summary: ${escapeHtml(c.fullName || 'Contractor')}</h3>
            <div class="irs-summary-meta-row">
              <span class="irs-summary-tag accent">Tax Year ${year}</span>
              <span class="irs-summary-tag">TIN: ${showFullTin && (c.ssn || c.tin) ? escapeHtml(c.ssn || c.tin) : escapeHtml(maskSsn(c.ssnLast4 || c.ssn || c.tin))}</span>
              <span class="irs-summary-tag green">Nonemployee Comp</span>
            </div>
          </div>
          <button type="button" class="btn-primary btn-sm" onclick="window.printOfficialForm()">Print / Save PDF</button>
        </div>

        <div class="irs-summary-section-title">Compensation &amp; Withholding</div>

        <div class="irs-summary-line highlight">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Box 1</span>
            <div class="irs-line-desc">Nonemployee compensation (Gross Contractor Fee)</div>
          </div>
          <div class="irs-line-value">${formatMoney(c.nonemployeeCompCents ?? 0)}</div>
        </div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Box 4</span>
            <div class="irs-line-desc">Federal income tax withheld</div>
          </div>
          <div class="irs-line-value">$0.00</div>
        </div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Box 5</span>
            <div class="irs-line-desc">State tax withheld</div>
          </div>
          <div class="irs-line-value">$0.00</div>
        </div>
      </div>
    `;
  }

  if (formType === 'form940') {
    const f = rawAgg.form940 || {};
    const rules = getComplianceRules(year);
    const credRate = f.caCreditReductionRate ?? employer?.caFutaCreditReductionRate ?? rules.caFutaCreditReductionRate;
    const baseFuta = f.totalFutaTaxCents ?? Math.round((f.totalFutaTaxableWagesCents || 0) * 0.006);
    const credRed = f.caCreditReductionCents ?? Math.round((f.totalFutaTaxableWagesCents || 0) * credRate);
    const totalAfter = f.totalFutaAfterAdjustmentsCents ?? (baseFuta + credRed);
    return `
      <div class="irs-summary-card">
        <div class="irs-summary-card-header">
          <div>
            <h3 class="irs-summary-title">IRS Form 940 Annual FUTA Summary</h3>
            <div class="irs-summary-meta-row">
              <span class="irs-summary-tag accent">Tax Year ${year}</span>
              <span class="irs-summary-tag">CA Effective Rate: ${((0.006 + credRate) * 100).toFixed(1)}%</span>
              <span class="irs-summary-tag green">Schedule A Included</span>
            </div>
          </div>
          <button type="button" class="btn-primary btn-sm" onclick="window.printOfficialForm()">Print / Save PDF</button>
        </div>

        <div class="irs-summary-section-title">Federal Unemployment (FUTA) &amp; California Credit Reduction</div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line 7</span>
            <div class="irs-line-desc">Total taxable FUTA wages (first $7,000 per worker)</div>
          </div>
          <div class="irs-line-value">${formatMoney(f.totalFutaTaxableWagesCents || 0)}</div>
        </div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line 8</span>
            <div class="irs-line-desc">Base FUTA tax before adjustments (0.6%)</div>
          </div>
          <div class="irs-line-value">${formatMoney(baseFuta)}</div>
        </div>

        <div class="irs-summary-line">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line 11</span>
            <div class="irs-line-desc">California FUTA credit reduction (${(credRate * 100).toFixed(1)}% Schedule A)</div>
          </div>
          <div class="irs-line-value">${formatMoney(credRed)}</div>
        </div>

        <div class="irs-summary-line highlight">
          <div class="irs-line-label-wrap">
            <span class="irs-line-badge">Line 12</span>
            <div class="irs-line-desc">Total FUTA tax after adjustments (${((0.006 + credRate) * 100).toFixed(1)}%)</div>
          </div>
          <div class="irs-line-value">${formatMoney(totalAfter)}</div>
        </div>
      </div>
    `;
  }

  return '<div class="irs-summary-card"><p style="color: var(--text-muted); margin: 0;">Official form ready for filing.</p></div>';
}
window.renderOfficialFormSummaryHtml = renderOfficialFormSummaryHtml;


export function switchOfficialFormWorker(workerId) {
  if (!payrollState.activeOfficialForm) return;
  payrollState.activeOfficialForm.targetId = workerId;
  const match = (payrollState.employees || []).find(e => e.id === workerId);
  if (match) {
    payrollState.activeOfficialForm.meta = {
      ...payrollState.activeOfficialForm.meta,
      employeeId: match.id,
      fullName: match.fullName,
      ssn: match.ssn || '',
      ssnLast4: match.ssnLast4,
      address: match.address || match.streetAddress
    };
  }
  renderActiveOfficialForm();
}
window.switchOfficialFormWorker = switchOfficialFormWorker;

export function switchOfficialFormQuarter(qVal) {
  if (!payrollState.activeOfficialForm) return;
  const q = Number(qVal || 1);
  payrollState.activeOfficialForm.quarter = q;
  payrollState.taxQuarter = q;
  const year = payrollState.activeOfficialForm.year;
  payrollState.activeOfficialForm.rawAgg = aggregateQuarterlyFilings(
    payrollState.runs,
    payrollState.employees,
    year,
    q,
    payrollState.taxFormOverrides
  );
  renderActiveOfficialForm();
}
window.switchOfficialFormQuarter = switchOfficialFormQuarter;

export function switchOfficialFormCopy(copyCode) {
  if (!payrollState.activeOfficialForm) return;
  payrollState.activeOfficialForm.currentCopy = copyCode;
  // IRS rules prohibit SSN truncation on Copy A (SSA/IRS agency filing), while
  // employee/recipient copies (B, C, 2, D, ALL) default to masked TTIN (***-**-XXXX).
  payrollState.activeOfficialForm.showFullTin = String(copyCode).toUpperCase() === 'A';
  renderActiveOfficialForm();
}
window.switchOfficialFormCopy = switchOfficialFormCopy;

export function printOfficialForm() {
  window.print();
}
window.printOfficialForm = printOfficialForm;

export function downloadOfficialFormHtml() {
  const state = payrollState.activeOfficialForm;
  if (!state) return;
  const printableEl = document.getElementById('payroll-official-form-printable');
  if (!printableEl) return;

  const fullHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Official ${state.formType.toUpperCase()} - Bigi Awasaana</title>
  <style>
    body { margin: 0; padding: 20px; background: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, Arial, Helvetica, sans-serif; }
    .irs-government-sheet { background: #fff; max-width: 860px; margin: 0 auto 24px auto; padding: 20px; border: 1px solid #000; box-sizing: border-box; }
    .irs-page-break { page-break-after: always; break-after: page; }
    @media print {
      body { padding: 0; background: transparent; }
      @page { size: letter; margin: 0.3in; }
    }
  </style>
</head>
<body>
  ${printableEl.innerHTML}
</body>
</html>`;

  downloadTextFile(`bigi-official-${state.formType}-${state.year}.html`, fullHtml, 'text/html;charset=utf-8;');
  showToast(`Downloaded official ${state.formType.toUpperCase()} HTML.`);
}
window.downloadOfficialFormHtml = downloadOfficialFormHtml;

export function downloadDe9cCsv() {
  const year = Number(payrollState.taxYear || 2026);
  const quarter = Number(payrollState.taxQuarter || 1);
  const agg = aggregateQuarterlyFilings(payrollState.runs, payrollState.employees, year, quarter);
  if (!agg.caDe9cWorkers.length) {
    showToast(`No W-2 payroll runs in ${year} Q${quarter} to export.`, true);
    return;
  }
  const csv = buildPayrollCsv('de9c', agg);
  downloadTextFile(`bigi-ca-de9c-${year}-Q${quarter}.csv`, csv);
  showToast(`Downloaded CA EDD DE 9C report for ${year} Q${quarter}.`);
}
window.downloadDe9cCsv = downloadDe9cCsv;

export function openTaxFilingModal(filingType, defaultAmountCents = 0, portalUsed = 'IRS EFTPS') {
  const modal = document.getElementById('payroll-filing-modal');
  if (!modal) return;
  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = v;
  };
  setVal('pf-filing-type', filingType || 'IRS_941_DEPOSIT');
  setVal('pf-year', String(payrollState.taxYear || 2026));
  setVal('pf-quarter', String(payrollState.taxQuarter || 1));
  setVal('pf-amount', fromCents(Math.max(0, Number(defaultAmountCents) || 0)).toFixed(2));
  setVal('pf-portal', portalUsed || 'Manual Portal');
  setVal('pf-date', toLocalYmd(new Date()));
  setVal('pf-ref', '');
  setVal('pf-mode', payrollState.config.filingMode || 'guided_free_portals');

  modal.style.display = 'flex';
  modal.classList.add('open');
}
window.openTaxFilingModal = openTaxFilingModal;

export function closeTaxFilingModal() {
  const modal = document.getElementById('payroll-filing-modal');
  if (!modal) return;
  modal.classList.remove('open');
  modal.style.display = 'none';
}
window.closeTaxFilingModal = closeTaxFilingModal;

async function submitOrRecordTaxFilingClientFallback(payload) {
  const { filingType, taxYear, quarter, amountPaidCents, confirmationRef, paymentDate, portalUsed } = payload;
  if (payload.executionMode === 'taxbandits_api') {
    throw new Error('TaxBandits API mode requires deployed Firebase Cloud Functions and TAXBANDITS credentials in functions/.env.');
  }
  const filingId = `${taxYear}${quarter ? `-Q${quarter}` : ''}_${filingType}`;
  await setDoc(doc(db, 'payroll_tax_filings', filingId), {
    id: filingId,
    filingType,
    taxYear: Number(taxYear),
    quarter: quarter ? Number(quarter) : null,
    periodKey: `${taxYear}${quarter ? `-Q${quarter}` : ''}`,
    amountPaidCents: Number(amountPaidCents) || 0,
    confirmationRef: String(confirmationRef || '').trim(),
    paymentDate: paymentDate || toLocalYmd(new Date()),
    portalUsed: portalUsed || 'Manual Portal',
    status: 'confirmed',
    recordedBy: 'admin_web',
    updatedAt: serverTimestamp()
  }, { merge: true });

  if (quarter && Number(amountPaidCents) > 0) {
    const fieldMap = {
      IRS_941_DEPOSIT: 'fed941PaidCents',
      IRS_941: 'fed941PaidCents',
      IRS_940: 'futaPaidCents',
      CA_DE88_PIT_SDI: 'caPitSdiPaidCents',
      CA_DE9_UI_ETT: 'caUiEttPaidCents'
    };
    const paidField = fieldMap[filingType];
    if (paidField) {
      await setDoc(doc(db, 'payroll_tax_liabilities', `${taxYear}-Q${quarter}`), {
        [paidField]: increment(Number(amountPaidCents)),
        updatedAt: serverTimestamp()
      }, { merge: true });
    }
  }
}

async function saveTaxFilingRecord(e) {
  e.preventDefault();
  const payload = {
    filingType: document.getElementById('pf-filing-type')?.value || 'IRS_941_DEPOSIT',
    taxYear: Number(document.getElementById('pf-year')?.value) || 2026,
    quarter: Number(document.getElementById('pf-quarter')?.value) || null,
    amountPaidCents: toCents(document.getElementById('pf-amount')?.value || 0),
    portalUsed: document.getElementById('pf-portal')?.value.trim() || 'Manual Portal',
    paymentDate: document.getElementById('pf-date')?.value || toLocalYmd(new Date()),
    confirmationRef: document.getElementById('pf-ref')?.value.trim() || '',
    executionMode: document.getElementById('pf-mode')?.value || 'guided_free_portals'
  };

  try {
    try {
      await callCloudFn('submitOrRecordTaxFiling', payload);
    } catch (err) {
      if (!isFunctionUnavailableError(err)) throw err;
      await submitOrRecordTaxFilingClientFallback(payload);
    }
    closeTaxFilingModal();
    showToast(`Recorded ${payload.filingType} filing/payment.`);
  } catch (err) {
    console.error('Save tax filing error:', err);
    showToast(err.message || 'Failed to record tax filing.', true);
  }
}

/* ============================================================================
 * 5. PAYROLL SETTINGS TAB
 * ========================================================================== */

export function renderSettingsTab() {
  const cfg = payrollState.config || EMPLOYER_DEFAULTS;
  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = v ?? '';
  };
  const setChk = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.checked = Boolean(v);
  };

  setVal('ps-legal-name', cfg.legalName || EMPLOYER_DEFAULTS.legalName);
  setVal('ps-dba-name', cfg.dbaName || EMPLOYER_DEFAULTS.dbaName);
  setVal('ps-phone', cfg.phone || EMPLOYER_DEFAULTS.phone);
  setVal('ps-address', cfg.addressLine1 || EMPLOYER_DEFAULTS.addressLine1);
  setVal('ps-city-zip', cfg.cityStateZip || EMPLOYER_DEFAULTS.cityStateZip);
  setVal('ps-ein-masked', cfg.einMasked || EMPLOYER_DEFAULTS.einMasked);
  setVal('ps-ca-edd', cfg.caEddAccount || '');
  setVal('ps-tax-year', String(cfg.taxYear || payrollState.taxYear || 2026));
  setVal('ps-jurisdiction', cfg.jurisdiction || 'la_city');
  setVal('ps-pay-frequency', cfg.payFrequency || 'biweekly');
  setVal('ps-sui-rate', ((Number(cfg.caSuiRate ?? 0.034)) * 100).toFixed(2));
  setVal('ps-ett-rate', ((Number(cfg.caEttRate ?? 0.001)) * 100).toFixed(2));
  setVal('ps-sdi-rate', ((Number(cfg.caSdiRate ?? 0.013)) * 100).toFixed(2));
  setVal('ps-futa-credit-red', ((Number(cfg.caFutaCreditReductionRate ?? 0.015)) * 100).toFixed(2));
  setVal('ps-calsavers-status', cfg.calSaversStatus || 'pending');
  setVal('ps-wc-carrier', cfg.workersCompCarrier || '');
  setVal('ps-wc-policy', cfg.workersCompPolicyNumber || '');
  setVal('ps-wc-phone', cfg.workersCompPhone || '');
  setVal('ps-filing-mode', cfg.filingMode || 'guided_free_portals');
  setChk('ps-auto-expenses', cfg.autoSyncExpenses !== false);

  const runFreq = document.getElementById('payroll-pay-frequency');
  if (runFreq && cfg.payFrequency) runFreq.value = cfg.payFrequency;
}

export function handleSettingsTaxYearChange(yearVal) {
  const yr = Number(yearVal || 2026);
  const rules = getComplianceRules(yr);
  const sdiEl = document.getElementById('ps-sdi-rate');
  const futaCredEl = document.getElementById('ps-futa-credit-red');
  if (sdiEl) sdiEl.value = (rules.caSdiRate * 100).toFixed(2);
  if (futaCredEl) futaCredEl.value = (rules.caFutaCreditReductionRate * 100).toFixed(2);
  showToast(`Loaded ${yr} defaults: CA SDI ${(rules.caSdiRate * 100).toFixed(1)}%, CA FUTA Credit Reduction ${(rules.caFutaCreditReductionRate * 100).toFixed(1)}%.`);
}
window.handleSettingsTaxYearChange = handleSettingsTaxYearChange;

async function savePayrollSettings(e) {
  e.preventDefault();
  const str = (id) => (document.getElementById(id)?.value || '').trim();
  const pctToRate = (id, def) => {
    const raw = parseFloat(document.getElementById(id)?.value);
    return Number.isFinite(raw) ? Math.max(0, raw / 100) : def;
  };
  const taxYear = Number(str('ps-tax-year') || 2026);
  const rules = getComplianceRules(taxYear);

  const nextCfg = {
    legalName: str('ps-legal-name') || EMPLOYER_DEFAULTS.legalName,
    dbaName: str('ps-dba-name') || EMPLOYER_DEFAULTS.dbaName,
    phone: str('ps-phone') || EMPLOYER_DEFAULTS.phone,
    addressLine1: str('ps-address') || EMPLOYER_DEFAULTS.addressLine1,
    cityStateZip: str('ps-city-zip') || EMPLOYER_DEFAULTS.cityStateZip,
    einMasked: str('ps-ein-masked') || EMPLOYER_DEFAULTS.einMasked,
    caEddAccount: str('ps-ca-edd'),
    taxYear,
    jurisdiction: str('ps-jurisdiction') || 'la_city',
    payFrequency: str('ps-pay-frequency') || 'biweekly',
    caSuiRate: pctToRate('ps-sui-rate', 0.034),
    caEttRate: pctToRate('ps-ett-rate', 0.001),
    caSdiRate: pctToRate('ps-sdi-rate', rules.caSdiRate),
    caFutaCreditReductionRate: pctToRate('ps-futa-credit-red', rules.caFutaCreditReductionRate),
    calSaversStatus: str('ps-calsavers-status') || 'pending',
    workersCompCarrier: str('ps-wc-carrier'),
    workersCompPolicyNumber: str('ps-wc-policy'),
    workersCompPhone: str('ps-wc-phone'),
    filingMode: str('ps-filing-mode') || 'guided_free_portals',
    autoSyncExpenses: Boolean(document.getElementById('ps-auto-expenses')?.checked),
    updatedAt: serverTimestamp()
  };

  try {
    await setDoc(doc(db, 'settings', 'payrollConfig'), nextCfg, { merge: true });
    payrollState.config = { ...EMPLOYER_DEFAULTS, ...nextCfg };
    payrollState.taxYear = taxYear;
    renderTeamTab();
    showToast(`Payroll employer configuration (${taxYear}) saved.`);
  } catch (err) {
    console.error('Save payroll settings error:', err);
    showToast(err.message || 'Failed to save payroll settings.', true);
  }
}

/* ============================================================================
 * 6. SHIFTS & TIMECARDS TAB (CALIFORNIA LABOR CODE COMPLIANT & AUTO-SYNC)
 * ========================================================================== */

export function renderTimecardsTab() {
  const startEl = document.getElementById('payroll-tc-start');
  const endEl = document.getElementById('payroll-tc-end');
  const runStart = document.getElementById('payroll-period-start')?.value;
  const runEnd = document.getElementById('payroll-period-end')?.value;

  if (startEl && !startEl.value && runStart) startEl.value = runStart;
  if (endEl && !endEl.value && runEnd) endEl.value = runEnd;

  // Populate worker filter dropdown
  const workerSelect = document.getElementById('payroll-tc-worker-filter');
  if (workerSelect) {
    const currentVal = workerSelect.value || 'all';
    let opts = '<option value="all">All Team Members</option>';
    payrollState.employees.forEach(emp => {
      opts += `<option value="${escapeHtml(emp.id)}" ${emp.id === currentVal ? 'selected' : ''}>${escapeHtml(emp.fullName)} (${escapeHtml(emp.role || 'Staff')})</option>`;
    });
    workerSelect.innerHTML = opts;
  }

  renderLiveClockRoster();
  renderTimesheetLedger();
}
window.renderTimecardsTab = renderTimecardsTab;

function renderLiveClockRoster() {
  const rosterWrap = document.getElementById('payroll-live-clock-roster');
  if (!rosterWrap) return;

  const activeTcs = (payrollState.timecards || []).filter(tc => tc.status === 'active');

  if (activeTcs.length === 0) {
    rosterWrap.innerHTML = `
      <div style="grid-column: 1 / -1; padding: 24px; text-align: center; color: var(--text-dim); font-size: 13px; background: var(--surface-admin); border: 1px dashed var(--border-admin); border-radius: 2px;">
        No staff currently clocked in on the trailer line. Launch <a href="/clock" target="_blank" style="color: #ff6a00; font-weight: 700;">Time Clock Terminal</a> to clock in.
      </div>
    `;
    return;
  }

  const nowMs = Date.now();

  rosterWrap.innerHTML = activeTcs.map(tc => {
    const clockInMs = new Date(tc.clockIn).getTime();
    let unpaidSec = 0;
    for (const b of (tc.breaks || [])) {
      if (b.isPaid === false && b.endAt) {
        unpaidSec += Math.floor((new Date(b.endAt).getTime() - new Date(b.startAt).getTime()) / 1000);
      }
    }
    const elapsedSec = Math.max(0, Math.floor((nowMs - clockInMs) / 1000) - unpaidSec);
    const hrs = String(Math.floor(elapsedSec / 3600)).padStart(2, '0');
    const mins = String(Math.floor((elapsedSec % 3600) / 60)).padStart(2, '0');
    const secs = String(elapsedSec % 60).padStart(2, '0');

    const curBreak = tc.currentBreak;
    let statusBadge = '';
    let mealBadge = '';

    if (curBreak === 'meal') {
      const openBreak = (tc.breaks || []).find(b => b.type === 'meal' && !b.endAt);
      const bSec = openBreak ? Math.floor((nowMs - new Date(openBreak.startAt).getTime()) / 1000) : 0;
      const bMin = Math.floor(bSec / 60);
      statusBadge = `<span style="font-size: 11px; font-weight: 700; text-transform: uppercase; padding: 2px 8px; border-radius: 2px; background: transparent; color: var(--text-main); border: 1px solid var(--border-admin);"><span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:#f59e0b;margin-right:5px;"></span>On 30m Meal Break (${bMin}m elapsed)</span>`;
    } else if (curBreak === 'rest') {
      const openBreak = (tc.breaks || []).find(b => b.type === 'rest' && !b.endAt);
      const bSec = openBreak ? Math.floor((nowMs - new Date(openBreak.startAt).getTime()) / 1000) : 0;
      const bMin = Math.floor(bSec / 60);
      statusBadge = `<span style="font-size: 11px; font-weight: 700; text-transform: uppercase; padding: 2px 8px; border-radius: 2px; background: transparent; color: var(--text-main); border: 1px solid var(--border-admin);"><span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:#3b82f6;margin-right:5px;"></span>On 10m Rest Break (${bMin}m elapsed)</span>`;
    } else {
      statusBadge = `<span style="font-size: 11px; font-weight: 700; text-transform: uppercase; padding: 2px 8px; border-radius: 2px; background: transparent; color: var(--text-main); border: 1px solid var(--border-admin);"><span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:#10b981;margin-right:5px;"></span>On Duty (${hrs}:${mins}:${secs})</span>`;

      // Check California 5th-Hour meal deadline countdown
      const hasMeal = (tc.breaks || []).some(b => b.type === 'meal' && b.endAt);
      if (hasMeal) {
        mealBadge = `<span style="font-size: 11px; font-weight: 600; color: #10b981;">Meal Recorded (Compliant)</span>`;
      } else {
        const remainingSec = (5 * 3600) - elapsedSec;
        if (remainingSec <= 0) {
          mealBadge = `<span style="font-size: 11px; font-weight: 700; color: #ef4444;">Late: &gt;5h Passed (&sect; 226.7 Penalty)</span>`;
        } else if (remainingSec <= 1800) {
          const remM = Math.ceil(remainingSec / 60);
          mealBadge = `<span style="font-size: 11px; font-weight: 700; color: #f59e0b;">Meal Due in ${remM} min!</span>`;
        } else {
          const remH = Math.floor(remainingSec / 3600);
          const remM = Math.floor((remainingSec % 3600) / 60);
          mealBadge = `<span style="font-size: 11px; color: var(--text-muted);">Meal Due in ${remH}h ${remM}m</span>`;
        }
      }
    }

    const clockInFormatted = new Date(tc.clockIn).toLocaleTimeString('en-US', {
      timeZone: 'America/Los_Angeles',
      hour: '2-digit',
      minute: '2-digit'
    });

    return `
      <div style="background: var(--surface-admin); border: 1px solid var(--border-admin); border-radius: 2px; padding: 14px; display: flex; flex-direction: column; justify-content: space-between; gap: 8px;">
        <div style="display: flex; justify-content: space-between; align-items: flex-start;">
          <div>
            <h4 style="margin: 0; font-size: 15px; font-weight: 800; color: var(--text-main);">${escapeHtml(tc.employeeName)}</h4>
            <div style="font-size: 12px; color: var(--text-muted); margin-top: 2px;">${escapeHtml(tc.jobTitle || 'Staff')} &middot; In at ${clockInFormatted}</div>
          </div>
          <button type="button" class="btn-outline btn-sm" onclick="window.managerPunchOutWorker('${escapeHtml(tc.id)}')" style="font-size: 11px;">
            Punch Out
          </button>
        </div>
        <div style="display: flex; justify-content: space-between; align-items: center; border-top: 1px solid var(--border-admin); padding-top: 8px; margin-top: 4px;">
          <div>${statusBadge}</div>
          <div>${mealBadge}</div>
        </div>
      </div>
    `;
  }).join('');
}
window.renderLiveClockRoster = renderLiveClockRoster;

function renderTimesheetLedger() {
  const workerFilter = document.getElementById('payroll-tc-worker-filter')?.value || 'all';
  const startDate = document.getElementById('payroll-tc-start')?.value || '';
  const endDate = document.getElementById('payroll-tc-end')?.value || '';
  const complianceFilter = document.getElementById('payroll-tc-compliance-filter')?.value || 'all';

  let list = (payrollState.timecards || []).filter(tc => {
    if (tc.status === 'canceled') return false;
    if (workerFilter !== 'all' && tc.employeeId !== workerFilter) return false;
    if (startDate && tc.date < startDate) return false;
    if (endDate && tc.date > endDate) return false;
    if (complianceFilter === 'penalty' && !tc.compliance?.mealPenaltyOwed) return false;
    if (complianceFilter === 'compliant' && tc.compliance?.mealPenaltyOwed) return false;
    return true;
  });

  list.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

  // Compute period metrics using splitCaliforniaShiftHours
  const shiftsForSplit = list.map(tc => ({
    date: tc.date,
    hours: tc.netPaidHours || 0,
    mealPenaltyCount: tc.compliance?.mealPenaltyHours || 0,
    restBreakPenaltyCount: tc.compliance?.restBreakPenaltyHours || 0
  }));

  const splitSummary = splitCaliforniaShiftHours(shiftsForSplit);

  const statShifts = document.getElementById('ptc-stat-shifts');
  const statReg = document.getElementById('ptc-stat-reg');
  const statOt = document.getElementById('ptc-stat-ot');
  const statDt = document.getElementById('ptc-stat-dt');
  const statPenalties = document.getElementById('ptc-stat-penalties');

  if (statShifts) statShifts.textContent = list.length;
  if (statReg) statReg.textContent = splitSummary.regularHours.toFixed(2);
  if (statOt) statOt.textContent = splitSummary.overtimeHours.toFixed(2);
  if (statDt) statDt.textContent = splitSummary.doubleTimeHours.toFixed(2);
  const totalPenaltyHrs = splitSummary.mealPenaltyHours + splitSummary.restBreakPenaltyHours;
  if (statPenalties) statPenalties.textContent = `${totalPenaltyHrs.toFixed(2)} hrs`;

  // Render Table Rows
  const tbody = document.getElementById('payroll-timecards-tbody');
  if (!tbody) return;

  if (list.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="11" style="text-align: center; padding: 24px; color: var(--text-dim); font-size: 13px;">
          No shift timecards found for the selected dates and filters.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = list.map(tc => {
    const inStr = tc.clockIn
      ? new Date(tc.clockIn).toLocaleTimeString('en-US', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit' })
      : '--:--';
    const outStr = tc.clockOut
      ? new Date(tc.clockOut).toLocaleTimeString('en-US', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit' })
      : (tc.status === 'active' ? '<span style="color: #10b981; font-weight: 700;">Working</span>' : '--:--');

    const mealBreaks = (tc.breaks || []).filter(b => b.type === 'meal');
    const firstMeal = mealBreaks[0];
    const mealStartStr = firstMeal?.startAt
      ? new Date(firstMeal.startAt).toLocaleTimeString('en-US', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit' })
      : '-';
    const mealEndStr = firstMeal?.endAt
      ? new Date(firstMeal.endAt).toLocaleTimeString('en-US', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit' })
      : (firstMeal ? '<span style="color: #f59e0b; font-weight: 600;">Active</span>' : '-');

    const unpaidMins = tc.unpaidBreakMinutes || (firstMeal?.durationMinutes || 0);

    // Compliance Badge
    let compBadge = '';
    if (tc.compliance?.mealPenaltyOwed) {
      compBadge = `<span style="font-size: 10.5px; font-weight: 700; padding: 2px 6px; border-radius: 2px; background: transparent; color: #ef4444; border: 1px solid var(--border-admin);" title="${escapeHtml(tc.compliance?.attestationReason || 'Meal break late, short, or missed')}"><span style="display:inline-block;width:5px;height:5px;border-radius:50%;background:#ef4444;margin-right:4px;"></span>1h Penalty (&sect; 226.7)</span>`;
    } else if (tc.compliance?.attestationAnswer === 'voluntary_waiver') {
      compBadge = `<span style="font-size: 10.5px; font-weight: 700; padding: 2px 6px; border-radius: 2px; background: transparent; color: var(--text-muted); border: 1px solid var(--border-admin);">Waived (&le;6h shift)</span>`;
    } else if (tc.compliance?.mealBreakTaken) {
      compBadge = `<span style="font-size: 10.5px; font-weight: 700; padding: 2px 6px; border-radius: 2px; background: transparent; color: var(--text-main); border: 1px solid var(--border-admin);"><span style="display:inline-block;width:5px;height:5px;border-radius:50%;background:#10b981;margin-right:4px;"></span>Compliant</span>`;
    } else if (tc.netPaidHours > 5) {
      compBadge = `<span style="font-size: 10.5px; font-weight: 700; padding: 2px 6px; border-radius: 2px; background: transparent; color: #ef4444; border: 1px solid var(--border-admin);"><span style="display:inline-block;width:5px;height:5px;border-radius:50%;background:#ef4444;margin-right:4px;"></span>Missed Meal</span>`;
    } else {
      compBadge = `<span style="font-size: 10.5px; color: var(--text-dim);">&le;5h (No Break Req)</span>`;
    }

    // Daily OT split preview for this individual shift
    const dayHours = Number(tc.netPaidHours) || 0;
    const dayReg = Math.min(8, dayHours);
    const dayOt = Math.min(4, Math.max(0, dayHours - 8));
    const dayDt = Math.max(0, dayHours - 12);
    const splitLabel = `${dayReg.toFixed(1)} / ${dayOt > 0 ? dayOt.toFixed(1) : '0'} / ${dayDt > 0 ? dayDt.toFixed(1) : '0'}`;

    return `
      <tr style="border-bottom: 1px solid var(--border-admin);">
        <td style="padding: 10px 12px; font-weight: 600; color: var(--text-main); white-space: nowrap;">${escapeHtml(tc.date)}</td>
        <td style="padding: 10px 12px;">
          <div style="font-weight: 700; color: var(--text-main);">${escapeHtml(tc.employeeName)}</div>
          <div style="font-size: 11px; color: var(--text-muted);">${escapeHtml(tc.jobTitle || 'Staff')}</div>
        </td>
        <td style="padding: 10px 12px; color: var(--text-muted); font-size: 11.5px;">${inStr}</td>
        <td style="padding: 10px 12px; color: var(--text-muted); font-size: 11.5px;">${mealStartStr}</td>
        <td style="padding: 10px 12px; color: var(--text-muted); font-size: 11.5px;">${mealEndStr}</td>
        <td style="padding: 10px 12px; text-align: center; color: var(--text-main); font-weight: 600;">${unpaidMins > 0 ? `${unpaidMins}m` : '-'}</td>
        <td style="padding: 10px 12px; color: var(--text-muted); font-size: 11.5px;">${outStr}</td>
        <td style="padding: 10px 12px; text-align: right; font-weight: 800; color: var(--text-main); font-family: 'Plus Jakarta Sans', sans-serif;">${(tc.netPaidHours || 0).toFixed(2)}</td>
        <td style="padding: 10px 12px; text-align: center; font-size: 11px; color: var(--text-muted);">${splitLabel}</td>
        <td style="padding: 10px 12px;">${compBadge}</td>
        <td style="padding: 10px 12px; text-align: right; white-space: nowrap;">
          <button type="button" class="btn-outline btn-sm" onclick="window.openTimecardManualModal('${escapeHtml(tc.id)}')" style="margin-right: 4px;">Edit</button>
          <button type="button" class="btn-outline btn-sm" onclick="window.deleteTimecard('${escapeHtml(tc.id)}')" style="color: #ef4444;">Del</button>
        </td>
      </tr>
    `;
  }).join('');
}
window.renderTimesheetLedger = renderTimesheetLedger;
window.filterTimecards = renderTimesheetLedger;
window.refreshActiveTimecards = renderTimecardsTab;

// ─────────────────────────────────────────────────────────────────
// AUTO-SYNC TIMECARDS DIRECTLY TO RUN PAYROLL & PAY STUBS
// ─────────────────────────────────────────────────────────────────
export function autoSyncTimecardsToDraftRun() {
  const periodStart = document.getElementById('payroll-period-start')?.value;
  const periodEnd = document.getElementById('payroll-period-end')?.value;

  if (!periodStart || !periodEnd) {
    showToast('Select Period Start and Period End in Run Payroll tab first.', true);
    return;
  }

  // Filter timecards in the period
  const matchingTcs = (payrollState.timecards || []).filter(tc => {
    return tc.status !== 'canceled' && tc.date >= periodStart && tc.date <= periodEnd;
  });

  if (matchingTcs.length === 0) {
    showToast(`No recorded timecards found between ${periodStart} and ${periodEnd}.`, true);
    return;
  }

  // Group by employeeId
  const byWorker = {};
  for (const tc of matchingTcs) {
    if (!byWorker[tc.employeeId]) byWorker[tc.employeeId] = [];
    byWorker[tc.employeeId].push({
      date: tc.date,
      hours: tc.netPaidHours || 0,
      cashTips: Number(tc.cashTips) || 0,
      mealPenaltyCount: tc.compliance?.mealPenaltyHours || (tc.compliance?.mealPenaltyOwed ? 1 : 0)
    });
  }

  let matchedCount = 0;
  for (const emp of payrollState.employees) {
    const shifts = byWorker[emp.id];
    if (shifts && shifts.length > 0) {
      const split = splitCaliforniaShiftHours(shifts);
      const entry = ensureDraftEntry(emp);
      entry.hoursWorked = split.regularHours;
      entry.overtimeHours = split.overtimeHours;
      entry.doubleTimeHours = split.doubleTimeHours;
      entry.mealPenaltyHours = split.mealPenaltyHours;
      entry.shiftLogs = shifts.map(s => ({
        date: s.date,
        hours: s.hours,
        cashTips: s.cashTips || 0,
        mealPenalty: Boolean(s.mealPenaltyCount)
      }));

      // Sum declared cash tips from timecards if any
      const totalCashTips = shifts.reduce((s, sh) => s + (sh.cashTips || 0), 0);
      if (totalCashTips > 0) {
        entry.cashTips = totalCashTips;
      }

      recalcDraftEntry(emp.id);
      matchedCount += 1;
    }
  }

  switchPayrollTab('run');
  renderRunPayrollCards();
  showToast(`Auto-synced ${matchingTcs.length} shift timecards for ${matchedCount} workers into draft payroll.`);
}
window.autoSyncTimecardsToDraftRun = autoSyncTimecardsToDraftRun;

// ─────────────────────────────────────────────────────────────────
// MANAGER TIMECARD MANUAL / ADJUSTMENT MODAL (CA LABOR CODE § 1174)
// ─────────────────────────────────────────────────────────────────
export function openTimecardManualModal(tcId = null) {
  payrollState.activeTimecardEditId = tcId;
  const modal = document.getElementById('payroll-timecard-edit-modal');
  const title = document.getElementById('tc-edit-modal-title');
  if (!modal) return;

  const empSelect = document.getElementById('tc-edit-employee-id');
  if (empSelect) {
    let opts = '<option value="">Select Team Member...</option>';
    payrollState.employees.forEach(emp => {
      opts += `<option value="${escapeHtml(emp.id)}">${escapeHtml(emp.fullName)} (${escapeHtml(emp.role || 'Staff')})</option>`;
    });
    empSelect.innerHTML = opts;
  }

  const tc = tcId ? (payrollState.timecards || []).find(t => t.id === tcId) : null;
  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = v ?? '';
  };

  if (tc) {
    if (title) title.textContent = `Adjust Audited Timecard: ${tc.employeeName} (${tc.date})`;
    setVal('tc-edit-id', tc.id);
    setVal('tc-edit-employee-id', tc.employeeId);
    setVal('tc-edit-date', tc.date);

    // Extract HH:MM
    const inTime = tc.clockIn ? new Date(tc.clockIn).toLocaleTimeString('en-US', { timeZone: 'America/Los_Angeles', hour12: false, hour: '2-digit', minute: '2-digit' }) : '13:00';
    const outTime = tc.clockOut ? new Date(tc.clockOut).toLocaleTimeString('en-US', { timeZone: 'America/Los_Angeles', hour12: false, hour: '2-digit', minute: '2-digit' }) : '21:30';
    setVal('tc-edit-clock-in', inTime);
    setVal('tc-edit-clock-out', outTime);

    const firstMeal = (tc.breaks || []).find(b => b.type === 'meal');
    const mealStart = firstMeal?.startAt ? new Date(firstMeal.startAt).toLocaleTimeString('en-US', { timeZone: 'America/Los_Angeles', hour12: false, hour: '2-digit', minute: '2-digit' }) : '';
    const mealEnd = firstMeal?.endAt ? new Date(firstMeal.endAt).toLocaleTimeString('en-US', { timeZone: 'America/Los_Angeles', hour12: false, hour: '2-digit', minute: '2-digit' }) : '';
    setVal('tc-edit-meal-start', mealStart);
    setVal('tc-edit-meal-end', mealEnd);
    setVal('tc-edit-cash-tips', tc.cashTips ?? '0.00');
    setVal('tc-edit-penalty-override', tc.compliance?.mealPenaltyOwed ? 'owed' : 'auto');
    setVal('tc-edit-reason', '');
  } else {
    if (title) title.textContent = 'Add Audited Workday Shift Punch';
    setVal('tc-edit-id', '');
    setVal('tc-edit-date', toLocalYmd(new Date()));
    setVal('tc-edit-clock-in', '13:00');
    setVal('tc-edit-clock-out', '21:30');
    setVal('tc-edit-meal-start', '17:00');
    setVal('tc-edit-meal-end', '17:30');
    setVal('tc-edit-cash-tips', '0.00');
    setVal('tc-edit-penalty-override', 'auto');
    setVal('tc-edit-reason', '');
  }

  modal.style.display = 'flex';
  modal.classList.add('open');
}
window.openTimecardManualModal = openTimecardManualModal;

export function closeTimecardEditModal() {
  const modal = document.getElementById('payroll-timecard-edit-modal');
  if (!modal) return;
  modal.classList.remove('open');
  modal.style.display = 'none';
}
window.closeTimecardEditModal = closeTimecardEditModal;

export async function saveTimecardAdjustment(e) {
  e.preventDefault();
  const tcId = document.getElementById('tc-edit-id')?.value;
  const empId = document.getElementById('tc-edit-employee-id')?.value;
  const workDate = document.getElementById('tc-edit-date')?.value;
  const inTime = document.getElementById('tc-edit-clock-in')?.value;
  const outTime = document.getElementById('tc-edit-clock-out')?.value;
  const mealStart = document.getElementById('tc-edit-meal-start')?.value;
  const mealEnd = document.getElementById('tc-edit-meal-end')?.value;
  const cashTips = Math.max(0, Number(document.getElementById('tc-edit-cash-tips')?.value) || 0);
  const penaltyOverride = document.getElementById('tc-edit-penalty-override')?.value || 'auto';
  const reason = document.getElementById('tc-edit-reason')?.value.trim();

  if (!empId || !workDate || !inTime || !outTime) {
    showToast('Employee, date, clock in, and clock out times are required.', true);
    return;
  }
  if (!reason) {
    showToast('Documented adjustment reason is legally required under CA Labor Code § 1174.', true);
    return;
  }

  const emp = payrollState.employees.find(x => x.id === empId);
  const clockInIso = new Date(`${workDate}T${inTime}:00-08:00`).toISOString();
  const clockOutIso = new Date(`${workDate}T${outTime}:00-08:00`).toISOString();

  let unpaidMins = 0;
  const breaks = [];
  let mealPenaltyOwed = false;

  if (mealStart && mealEnd) {
    const mStartIso = new Date(`${workDate}T${mealStart}:00-08:00`).toISOString();
    const mEndIso = new Date(`${workDate}T${mealEnd}:00-08:00`).toISOString();
    const mDurMins = Math.round(((new Date(mEndIso) - new Date(mStartIso)) / 60000) * 10) / 10;
    unpaidMins = mDurMins;

    const inMs = new Date(clockInIso).getTime();
    const mStartMs = new Date(mStartIso).getTime();
    const isLate = (mStartMs - inMs) > (5 * 3600000);
    const isShort = mDurMins < 30.0;

    if (isLate || isShort) {
      mealPenaltyOwed = true;
    }

    breaks.push({
      id: 'brk_' + Date.now(),
      type: 'meal',
      startAt: mStartIso,
      endAt: mEndIso,
      durationMinutes: mDurMins,
      isPaid: false,
      isLateStart: isLate,
      isShortDuration: isShort
    });
  }

  const rawMinutes = Math.max(0, (new Date(clockOutIso) - new Date(clockInIso)) / 60000);
  const netPaidMinutes = Math.max(0, rawMinutes - unpaidMins);
  const netPaidHours = Math.round((netPaidMinutes / 60) * 100) / 100;

  if (penaltyOverride === 'owed') mealPenaltyOwed = true;
  else if (penaltyOverride === 'none') mealPenaltyOwed = false;
  else if (netPaidHours > 5.0 && breaks.length === 0 && netPaidHours > 6.0) {
    mealPenaltyOwed = true;
  }

  const docData = {
    employeeId: empId,
    employeeName: emp?.fullName || 'Team Member',
    jobTitle: emp?.role || 'Kitchen Staff',
    hourlyRate: Number(emp?.hourlyRate) || 20.0,
    workerType: emp?.workerType || 'w2',
    date: workDate,
    clockIn: clockInIso,
    clockOut: clockOutIso,
    status: 'completed',
    currentBreak: null,
    breaks,
    rawWorkedMinutes: Math.round(rawMinutes * 10) / 10,
    unpaidBreakMinutes: Math.round(unpaidMins * 10) / 10,
    netPaidMinutes: Math.round(netPaidMinutes * 10) / 10,
    netPaidHours,
    cashTips,
    compliance: {
      mealBreakRequired: netPaidHours > 5.0,
      mealBreakTaken: breaks.length > 0,
      mealBreakLate: breaks[0]?.isLateStart || false,
      mealBreakShort: breaks[0]?.isShortDuration || false,
      mealPenaltyOwed,
      mealPenaltyHours: mealPenaltyOwed ? 1.0 : 0,
      attestationAnswer: mealPenaltyOwed ? 'violation' : 'compliant',
      attestationReason: reason,
      attestationTimestamp: new Date().toISOString()
    },
    updatedAt: serverTimestamp()
  };

  const btn = document.getElementById('btn-save-tc-adjust');
  if (btn) btn.disabled = true;

  try {
    if (tcId) {
      const existingTc = (payrollState.timecards || []).find(t => t.id === tcId);
      const auditLog = Array.isArray(existingTc?.auditLog) ? [...existingTc.auditLog] : [];
      auditLog.push({
        timestamp: new Date().toISOString(),
        editedBy: 'admin',
        reason,
        oldValues: { clockIn: existingTc?.clockIn, clockOut: existingTc?.clockOut, netPaidHours: existingTc?.netPaidHours },
        newValues: { clockIn: clockInIso, clockOut: clockOutIso, netPaidHours }
      });
      docData.auditLog = auditLog;
      await updateDoc(doc(db, 'payroll_timecards', tcId), docData);
      showToast('Timecard adjustment saved and audited.');
    } else {
      docData.createdAt = serverTimestamp();
      docData.auditLog = [{
        timestamp: new Date().toISOString(),
        editedBy: 'admin',
        reason: `Manual shift punch: ${reason}`,
        newValues: { clockIn: clockInIso, clockOut: clockOutIso, netPaidHours }
      }];
      await addDoc(collection(db, 'payroll_timecards'), docData);
      showToast('New shift punch logged and audited.');
    }

    closeTimecardEditModal();
  } catch (err) {
    console.error('Save timecard error:', err);
    showToast(err.message || 'Failed to save timecard.', true);
  } finally {
    if (btn) btn.disabled = false;
  }
}
window.saveTimecardAdjustment = saveTimecardAdjustment;

export async function managerPunchOutWorker(tcId) {
  const tc = (payrollState.timecards || []).find(t => t.id === tcId);
  if (!tc) return;

  const reason = prompt(
    `Manager Punch Out for ${tc.employeeName}:\n\nEnter clock out notes/reason (CA Labor Code § 1174 requirement):`,
    'Manager end of shift punch out'
  );
  if (!reason) return;

  try {
    const fn = httpsCallable(functions, 'clockOutEmployee');
    await fn({
      timecardId: tcId,
      attestation: {
        mealCompliant: true,
        restCompliant: true,
        reason: `Manager Punch Out: ${reason}`
      }
    });
    showToast(`Punched out ${tc.employeeName}.`);
  } catch (err) {
    console.error('Manager punch out error:', err);
    showToast(err.message || 'Failed to punch out worker.', true);
  }
}
window.managerPunchOutWorker = managerPunchOutWorker;

export async function deleteTimecard(tcId) {
  const tc = (payrollState.timecards || []).find(t => t.id === tcId);
  if (!tc) return;

  if (!confirm(`Are you sure you want to delete shift for ${tc.employeeName} on ${tc.date}?`)) {
    return;
  }

  try {
    await deleteDoc(doc(db, 'payroll_timecards', tcId));
    showToast('Timecard deleted.');
  } catch (err) {
    console.error('Delete timecard error:', err);
    showToast(err.message || 'Failed to delete timecard.', true);
  }
}
window.deleteTimecard = deleteTimecard;


/* ============================================================================
 * PAYROLL V2: GUIDED Q&A ONBOARDING, ANOMALY AUDITOR, COCKPIT & AUDIT LOGS
 * ========================================================================== */

let currentQARole = 'Lead Charcoal Grill Cook';
let currentQAClassification = 'w2';
let currentQAW4Situation = 'single';

export function setEmployeeModalMode(mode) {
  employeeModalMode = mode === 'all' ? 'expert' : mode;
  const modal = document.getElementById('payroll-employee-modal');
  if (modal) modal.setAttribute('data-mode', employeeModalMode);

  const qaView = document.getElementById('pe-qa-view');
  const expertView = document.getElementById('pe-expert-view');
  const qaBtn = document.getElementById('pe-mode-btn-qa');
  const expertBtn = document.getElementById('pe-mode-btn-expert');

  if (employeeModalMode === 'qa') {
    if (qaView) { qaView.style.display = 'block'; qaView.classList.remove('hidden'); }
    if (expertView) { expertView.style.display = 'none'; expertView.classList.add('hidden'); }
    if (qaBtn) qaBtn.classList.add('active');
    if (expertBtn) expertBtn.classList.remove('active');
    syncFieldsToQA();
  } else {
    if (qaView) { qaView.style.display = 'none'; qaView.classList.add('hidden'); }
    if (expertView) {
      expertView.style.display = 'block';
      expertView.classList.remove('hidden');
      ['pe-step-1', 'pe-step-2', 'pe-step-3'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'block';
      });
    }
    if (qaBtn) qaBtn.classList.remove('active');
    if (expertBtn) expertBtn.classList.add('active');
    syncQAToFields();
  }
}
window.setEmployeeModalMode = setEmployeeModalMode;

function syncFieldsToQA() {
  const name = document.getElementById('pe-full-name')?.value || '';
  const phone = document.getElementById('pe-phone')?.value || '';
  const addr = document.getElementById('pe-city-state-zip')?.value || '';
  let pin = document.getElementById('pe-clock-pin')?.value || '';
  if (!pin) {
    pin = Math.floor(1000 + Math.random() * 9000).toString();
    const pinInput = document.getElementById('pe-clock-pin');
    if (pinInput) pinInput.value = pin;
  }

  const qaName = document.getElementById('pe-qa-name');
  const qaPhone = document.getElementById('pe-qa-phone');
  const qaAddr = document.getElementById('pe-qa-address');
  const qaPin = document.getElementById('pe-qa-pin-display');

  if (qaName) qaName.value = name;
  if (qaPhone) qaPhone.value = phone;
  if (qaAddr) qaAddr.value = addr;
  if (qaPin) qaPin.textContent = pin;

  syncSsnFieldUI();
  updateQAWelcomeText(pin);
}

export function syncQAToFields() {
  const name = document.getElementById('pe-qa-name')?.value || '';
  const phone = document.getElementById('pe-qa-phone')?.value || '';
  const addr = document.getElementById('pe-qa-address')?.value || '';
  const pin = document.getElementById('pe-clock-pin')?.value || '';

  const elName = document.getElementById('pe-full-name');
  const elPhone = document.getElementById('pe-phone');
  const elAddr = document.getElementById('pe-city-state-zip');

  if (elName) elName.value = name;
  if (elPhone) elPhone.value = phone;
  if (elAddr) elAddr.value = addr;

  syncSsnFieldUI();
  updateQAWelcomeText(pin);
}
window.syncQAToFields = syncQAToFields;

function updateQAWelcomeText(pin) {
  const textEl = document.getElementById('pe-qa-welcome-text');
  if (!textEl) return;
  const pinDisplay = pin || '----';
  textEl.textContent = `Welcome to Bigi Awasaana! Your 4-Digit Trailer Time Clock PIN is: ${pinDisplay}. Punch shifts & meal breaks at: https://www.bigiawasaana.com/clock and view your paychecks at: https://www.bigiawasaana.com/employee`;
}

export function selectQARole(roleName, btn) {
  currentQARole = roleName;
  const roleInput = document.getElementById('pe-role');
  if (roleInput) roleInput.value = roleName;
  const ttocSelect = document.getElementById('pe-ttoc');
  if (ttocSelect) ttocSelect.value = inferDefaultTtoc(roleName);

  document.querySelectorAll('.pe-role-chip').forEach(c => c.classList.remove('active'));
  if (btn) btn.classList.add('active');
}
window.selectQARole = selectQARole;

export function selectQAClassification(type) {
  currentQAClassification = type;
  const wtSelect = document.getElementById('pe-worker-type');
  if (wtSelect) {
    wtSelect.value = type;
    handleWorkerTypeChange(type);
  }

  const cardW2 = document.getElementById('pe-qa-card-w2');
  const card1099 = document.getElementById('pe-qa-card-1099');
  const taxesCard = document.getElementById('pe-qa-taxes-card');

  if (cardW2) cardW2.classList.toggle('active', type === 'w2');
  if (card1099) card1099.classList.toggle('active', type === '1099');
  if (taxesCard) taxesCard.style.display = type === '1099' ? 'none' : 'block';
}
window.selectQAClassification = selectQAClassification;

export function setQAPayRate(rate) {
  const rateInput = document.getElementById('pe-hourly-rate');
  const qaRateInput = document.getElementById('pe-qa-rate-input');
  if (rateInput) rateInput.value = Number(rate).toFixed(2);
  if (qaRateInput) qaRateInput.value = Number(rate).toFixed(2);

  document.querySelectorAll('.pe-rate-chip').forEach(btn => {
    btn.classList.toggle('active', Number(btn.textContent.replace(/[^0-9.]/g, '')) === rate);
  });
}
window.setQAPayRate = setQAPayRate;

export function setQACustomRate(val) {
  const num = Math.max(0, Number(val) || 0);
  const rateInput = document.getElementById('pe-hourly-rate');
  if (rateInput) rateInput.value = num.toFixed(2);
  document.querySelectorAll('.pe-rate-chip').forEach(btn => btn.classList.remove('active'));
}
window.setQACustomRate = setQACustomRate;

export function selectQAW4Situation(situation) {
  currentQAW4Situation = situation;
  const cardSingle = document.getElementById('pe-qa-w4-single');
  const cardMarried = document.getElementById('pe-qa-w4-married');
  const cardKids = document.getElementById('pe-qa-w4-kids');
  const kidsStepper = document.getElementById('pe-qa-kids-stepper');

  if (cardSingle) cardSingle.classList.toggle('active', situation === 'single');
  if (cardMarried) cardMarried.classList.toggle('active', situation === 'married');
  if (cardKids) cardKids.classList.toggle('active', situation === 'kids');
  if (kidsStepper) kidsStepper.style.display = situation === 'kids' ? 'flex' : 'none';

  const w4Status = document.getElementById('pe-w4-status');
  const de4Status = document.getElementById('pe-de4-status');
  const w4Step3 = document.getElementById('pe-w4-step3');
  const de4Reg = document.getElementById('pe-de4-reg-allow');

  if (situation === 'single') {
    if (w4Status) w4Status.value = 'single';
    if (de4Status) de4Status.value = 'single';
    if (w4Step3) w4Step3.value = '0';
    if (de4Reg) de4Reg.value = '1';
  } else if (situation === 'married') {
    if (w4Status) w4Status.value = 'married_joint';
    if (de4Status) de4Status.value = 'married';
    if (w4Step3) w4Step3.value = '0';
    if (de4Reg) de4Reg.value = '1';
  } else if (situation === 'kids') {
    updateQAKidsCredit();
  }
}
window.selectQAW4Situation = selectQAW4Situation;

export function updateQAKidsCredit() {
  const kidsCount = Math.max(1, Number(document.getElementById('pe-qa-kids-count')?.value) || 1);
  const credit = kidsCount * 2000;
  const label = document.getElementById('pe-qa-kids-credit-label');
  if (label) label.textContent = `$${credit.toLocaleString()}/yr tax credit`;

  const w4Step3 = document.getElementById('pe-w4-step3');
  if (w4Step3) w4Step3.value = String(credit);

  const w4Status = document.getElementById('pe-w4-status');
  if (w4Status && w4Status.value === 'married_joint') {
    // keep married
  } else if (w4Status) {
    w4Status.value = 'single';
  }
}
window.updateQAKidsCredit = updateQAKidsCredit;

export function copyQAWelcomeSlip() {
  const text = document.getElementById('pe-qa-welcome-text')?.textContent?.trim();
  if (!text) return;
  navigator.clipboard.writeText(text).then(() => {
    showToast('Copied worker welcome message to clipboard!');
  }).catch(() => {
    showToast('Failed to copy. Please highlight and copy manually.', true);
  });
}
window.copyQAWelcomeSlip = copyQAWelcomeSlip;

export function submitQAWizard() {
  syncQAToFields();
  const name = document.getElementById('pe-full-name')?.value?.trim();

  if (!name) {
    showToast('Please enter the worker legal full name.', true);
    document.getElementById('pe-qa-name')?.focus();
    return;
  }
  const ssnCheck = validateModalSsn();
  if (!ssnCheck.ok) {
    showToast(ssnCheck.error, true);
    document.getElementById('pe-qa-ssn')?.focus();
    return;
  }

  // Trigger main form submit
  const form = document.getElementById('payroll-employee-form');
  if (form) {
    form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  }
}
window.submitQAWizard = submitQAWizard;

// Hook into openEmployeeModal to default to QA mode for new workers
const origOpenEmpModal = window.openEmployeeModal;
window.openEmployeeModal = function(empId = null) {
  if (origOpenEmpModal) origOpenEmpModal(empId);
  setEmployeeModalMode(empId ? 'expert' : 'qa');
};

/* ─────────────────────────────────────────────────────────────────
   EXECUTIVE PAYDAY COCKPIT
   ───────────────────────────────────────────────────────────────── */
export function updateExecutivePaydayCockpit(previewItems) {
  const netEl = document.getElementById('pr-cockpit-net-val');
  const taxEl = document.getElementById('pr-cockpit-tax-val');
  const hoursEl = document.getElementById('pr-cockpit-hours-val');
  if (!netEl || !taxEl || !hoursEl) return;

  let totalCashDisb = 0;
  let totalTaxes = 0;
  let totalHours = 0;
  let totalTips = 0;

  for (const { lineItem } of previewItems) {
    totalCashDisb += lineItem.cashDisbursementCents || 0;
    totalTaxes += (lineItem.employeeTaxes?.totalCents || 0) + (lineItem.employerTaxes?.totalCents || 0);
    totalHours += (lineItem.regularHours || 0) + (lineItem.overtimeHours || 0) + (lineItem.doubleTimeHours || 0);
    totalTips += (lineItem.postTaxDeductions?.cashTipsTakenCents || 0) + (lineItem.lineItemTotalEarnings?.cardTipsCents || 0);
  }

  netEl.textContent = formatMoney(totalCashDisb);
  taxEl.textContent = formatMoney(totalTaxes);
  hoursEl.textContent = `${totalHours.toFixed(1)}h · ${formatMoney(payrollState.cardTipPoolCents || totalTips)} tips`;
}

/* ─────────────────────────────────────────────────────────────────
   PRE-PAYROLL TIMECARD ANOMALY AUDITOR
   ───────────────────────────────────────────────────────────────── */
export function auditTimecardsForAnomalies(timecardsList = null) {
  const container = document.getElementById('payroll-tc-anomaly-container');
  if (!container) return;

  const list = timecardsList || payrollState.timecards || [];
  const anomalies = [];

  const now = new Date();
  const todayStr = toLocalYmd(now);

  for (const tc of list) {
    // 1. Missing Clock Out on older shifts
    if (tc.clockIn && !tc.clockOut) {
      const isPastDate = tc.date < todayStr;
      const hoursSinceClockIn = tc.clockIn ? (now - new Date(tc.clockIn)) / (1000 * 60 * 60) : 0;
      if (isPastDate || hoursSinceClockIn > 12) {
        anomalies.push({
          type: 'unclosed_shift',
          timecardId: tc.id,
          employeeName: tc.employeeName,
          date: tc.date,
          clockIn: tc.clockIn,
          message: `${tc.employeeName} clocked in on ${tc.date} but never clocked out.`
        });
      }
    }

    // 2. Shift > 5.0 hours without compliant 30-min meal break (California Labor Code § 512)
    const netHours = Number(tc.netPaidHours) || 0;
    const mealBreaks = (tc.breaks || []).filter(b => b.type === 'meal');
    const validMealBreak = mealBreaks.some(b => Number(b.durationMinutes) >= 28.5);

    if (netHours > 5.0 && !validMealBreak && !tc.compliance?.mealWaived && !tc.compliance?.mealPenaltyOwed) {
      anomalies.push({
        type: 'missing_meal_break',
        timecardId: tc.id,
        employeeName: tc.employeeName,
        date: tc.date,
        netHours: netHours,
        message: `${tc.employeeName} worked ${netHours.toFixed(1)} hrs on ${tc.date} without a recorded 30-min meal break.`
      });
    }
  }

  if (anomalies.length === 0) {
    container.innerHTML = `
      <div class="pr-anomaly-clean">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>
        <span>All ${list.length} shift timecards reconciled and California compliant. Ready for payroll approval.</span>
      </div>
    `;
    return;
  }

  container.innerHTML = `
    <div style="background: rgba(239, 68, 68, 0.08); border: 1px solid rgba(239, 68, 68, 0.3); border-radius: 4px; padding: 14px; margin-bottom: 8px;">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
        <div style="font-size: 13.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.5px; color: #ef4444; display: flex; align-items: center; gap: 6px;">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>
          <span>Timecard Audit: ${anomalies.length} Anomaly / Discrepancy Found</span>
        </div>
        <span style="font-size: 11px; color: var(--text-muted);">Resolve before committing payroll</span>
      </div>
      <div style="display: flex; flex-direction: column; gap: 8px;">
        ${anomalies.map(a => {
          if (a.type === 'unclosed_shift') {
            return `
              <div class="pr-anomaly-card">
                <div class="pr-anomaly-text">
                  <span>• ${escapeHtml(a.message)}</span>
                </div>
                <button type="button" class="pr-anomaly-fix-btn" onclick="window.autoCloseShift('${a.timecardId}')">
                  Auto-Close at 10:30 PM
                </button>
              </div>
            `;
          } else {
            return `
              <div class="pr-anomaly-card">
                <div class="pr-anomaly-text">
                  <span>• ${escapeHtml(a.message)}</span>
                </div>
                <div style="display: flex; gap: 6px;">
                  <button type="button" class="pr-anomaly-fix-btn" onclick="window.resolveMealBreak('${a.timecardId}', 'add_break')">
                    Add 30m Break
                  </button>
                  <button type="button" class="pr-anomaly-fix-btn" onclick="window.resolveMealBreak('${a.timecardId}', 'add_penalty')">
                    +1h Penalty Pay
                  </button>
                </div>
              </div>
            `;
          }
        }).join('')}
      </div>
    </div>
  `;
}
window.auditTimecardsForAnomalies = auditTimecardsForAnomalies;

export async function autoCloseShift(tcId) {
  const tc = (payrollState.timecards || []).find(t => t.id === tcId);
  if (!tc) return;

  try {
    const shiftDate = tc.date || toLocalYmd(new Date());
    const clockOutIso = `${shiftDate}T22:30:00.000`;
    const shiftHours = Math.max(1, (new Date(clockOutIso) - new Date(tc.clockIn)) / (1000 * 60 * 60) - 0.5);

    await updateDoc(doc(db, 'payroll_timecards', tcId), {
      clockOut: clockOutIso,
      netPaidHours: shiftHours,
      regularHours: Math.min(8, shiftHours),
      overtimeHours: Math.max(0, shiftHours - 8),
      updatedAt: new Date().toISOString(),
      closedByAdmin: auth.currentUser?.email || 'admin'
    });

    logPayrollAuditEvent('TIMECARD_AUTO_CLOSED', { timecardId: tcId, employeeName: tc.employeeName, clockOut: clockOutIso });
    showToast(`Auto-closed shift for ${tc.employeeName} at 10:30 PM.`);
    refreshActiveTimecards();
  } catch (err) {
    showToast(err.message || 'Failed to auto-close shift.', true);
  }
}
window.autoCloseShift = autoCloseShift;

export async function resolveMealBreak(tcId, resolutionType) {
  const tc = (payrollState.timecards || []).find(t => t.id === tcId);
  if (!tc) return;

  try {
    if (resolutionType === 'add_break') {
      const shiftDate = tc.date || toLocalYmd(new Date());
      const breaks = tc.breaks || [];
      breaks.push({
        type: 'meal',
        startAt: `${shiftDate}T16:30:00.000`,
        endAt: `${shiftDate}T17:00:00.000`,
        durationMinutes: 30
      });
      await updateDoc(doc(db, 'payroll_timecards', tcId), {
        breaks,
        compliance: { ...(tc.compliance || {}), mealCompliant: true },
        updatedAt: new Date().toISOString()
      });
      showToast(`Recorded 30-min meal break for ${tc.employeeName}.`);
    } else {
      await updateDoc(doc(db, 'payroll_timecards', tcId), {
        compliance: { ...(tc.compliance || {}), mealPenaltyOwed: true },
        mealPenaltyHours: 1.0,
        updatedAt: new Date().toISOString()
      });
      showToast(`Added 1h California statutory meal penalty pay for ${tc.employeeName}.`);
    }

    logPayrollAuditEvent('MEAL_BREAK_RESOLVED', { timecardId: tcId, resolutionType });
    refreshActiveTimecards();
  } catch (err) {
    showToast(err.message || 'Failed to resolve meal break.', true);
  }
}
window.resolveMealBreak = resolveMealBreak;

/* ─────────────────────────────────────────────────────────────────
   MOBILE TEAM CARDS RENDERER (<= 768px)
   ───────────────────────────────────────────────────────────────── */
export function renderMobileTeamCards() {
  const container = document.getElementById('payroll-team-cards-mobile');
  if (!container) return;

  const employees = payrollState.employees || [];
  if (employees.length === 0) {
    container.innerHTML = '<div style="text-align: center; color: var(--text-muted); padding: 18px;">No team members configured yet.</div>';
    return;
  }

  container.innerHTML = employees.map(emp => {
    const is1099 = emp.workerType === '1099';
    const rateText = is1099 ? '$' + Number(emp.hourlyRate || 0).toFixed(2) + '/hr (1099)' : '$' + Number(emp.hourlyRate || 20).toFixed(2) + '/hr';
    const pin = emp.clockPin || '----';
    const hasFullSsn = normalizeSsn(emp.ssn).isFull;
    const maskedSsn = maskSsn(emp.ssnLast4 || emp.ssn);
    const compCheck = validateEmployeeWageCompliance(emp, {
      year: payrollState.config?.taxYear || payrollState.taxYear || 2026,
      jurisdiction: payrollState.config?.jurisdiction || 'la_city'
    });
    const criticalAlert = compCheck.errors[0]?.label || '';
    const pendingCount = compCheck.warnings.length;

    return `
      <div class="pr-team-card">
        <div class="pr-team-card-top">
          <div>
            <div class="pr-team-card-name">${escapeHtml(emp.fullName || 'Team Member')}</div>
            <div class="pr-team-card-role">${escapeHtml(emp.role || 'Kitchen Staff')} &middot; ${is1099 ? '1099' : 'W-2'}${!is1099 && emp.ttoc ? ` &middot; TTOC ${escapeHtml(emp.ttoc)}` : ''}</div>
          </div>
          <span class="emp-status-pill" style="font-size: 10px; ${emp.status === 'inactive' ? 'color: #ef4444;' : ''}">
            ${emp.status === 'inactive' ? 'Inactive' : 'Active'}
          </span>
        </div>
        <div class="pr-team-card-meta">
          <div>Base: ${rateText}</div>
          <div style="display: flex; align-items: center; gap: 4px;">
            <span>PIN:</span>
            <span class="pr-team-card-pin">${pin}</span>
          </div>
        </div>
        <div style="font-size: 11px; font-family: monospace; color: ${hasFullSsn ? 'var(--text-muted)' : '#d97706'}; margin-bottom: ${criticalAlert || pendingCount ? '4px' : '8px'};">
          SSN: ${escapeHtml(maskedSsn)}${hasFullSsn ? '' : ' (Needs full 9-digit SSN)'}
        </div>
        ${criticalAlert ? `<div style="font-size: 10.5px; color: #ef4444; font-weight: 700; margin-bottom: 6px;">${escapeHtml(criticalAlert)}</div>` : ''}
        ${pendingCount > 0 ? `<div style="font-size: 10.5px; color: #d97706; margin-bottom: 8px;">${pendingCount} compliance item${pendingCount > 1 ? 's' : ''} pending</div>` : ''}
        <div class="pr-team-card-actions">
          <button type="button" class="btn-outline btn-sm" onclick="window.openEmployeeModal('${emp.id}')" style="flex: 1;">Edit Worker</button>
          <button type="button" class="btn-outline btn-sm" onclick="window.copyWorkerPinSnippet('${emp.id}')" style="flex: 1;">Copy Slip</button>
        </div>
      </div>
    `;
  }).join('');
}

export function copyWorkerPinSnippet(empId) {
  const emp = (payrollState.employees || []).find(e => e.id === empId);
  if (!emp) return;
  const pin = emp.clockPin || '----';
  const text = `Bigi Awasaana Team: Hi ${emp.fullName}! Your 4-Digit Time Clock PIN is: ${pin}. Clock in at https://www.bigiawasaana.com/clock and view your paychecks at https://www.bigiawasaana.com/employee`;
  navigator.clipboard.writeText(text).then(() => {
    showToast(`Copied PIN & welcome slip for ${emp.fullName}!`);
  }).catch(() => {
    showToast('Failed to copy to clipboard.', true);
  });
}
window.copyWorkerPinSnippet = copyWorkerPinSnippet;

/* ─────────────────────────────────────────────────────────────────
   PAYROLL AUDIT LOGGING
   ───────────────────────────────────────────────────────────────── */
export async function logPayrollAuditEvent(action, details = {}) {
  try {
    const adminUser = auth.currentUser?.email || 'admin@bigiawasaana.com';
    await addDoc(collection(db, 'payroll_audit_logs'), {
      action,
      details,
      adminEmail: adminUser,
      timestamp: new Date().toISOString(),
      timestampEpoch: Date.now()
    });
  } catch (err) {
    console.warn('Audit log write error:', err);
  }
}
window.logPayrollAuditEvent = logPayrollAuditEvent;
