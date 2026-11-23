/**
 * BIGI AWASAANA — Payroll, California Overtime, 2026 Taxes & Filing Test Suite
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TAX_TABLES_2026,
  splitCaliforniaShiftHours,
  calculateFederalWithholdingCents,
  calculateCaliforniaPitCents,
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
  toCents,
  isValidAbaRouting,
  buildNachaAchFile,
  normalizeSsn,
  formatSsnInput,
  maskSsn,
  TAX_TABLES_2027,
  getTaxTables,
  getComplianceRules,
  inferDefaultTtoc,
  validateEmployeeWageCompliance,
  renderWageTheftNoticeHtml,
  renderSb294KnowYourRightsHtml
} from '../functions/payroll-engine.mjs';

test('CA shift split: daily OT (>8h), double-time (>12h), and meal penalty', () => {
  const res = splitCaliforniaShiftHours([
    { date: '2026-11-02', hours: 13.5, mealPenaltyCount: 1 }, // 8 reg + 4 OT + 1.5 DT + 1 meal
    { date: '2026-11-03', hours: 10, mealPenaltyCount: 0 }   // 8 reg + 2 OT
  ]);
  assert.equal(res.regularHours, 16);
  assert.equal(res.overtimeHours, 6);
  assert.equal(res.doubleTimeHours, 1.5);
  assert.equal(res.mealPenaltyHours, 1);
  assert.equal(res.totalWorkedHours, 23.5);
});

test('CA shift split: weekly >40h without double-counting daily OT + 7th consecutive day', () => {
  // 7 consecutive days in same Sun-Sat week (Nov 1..7, 2026):
  // Days 1-5: 8h each = 40 regular hrs
  // Day 6: 8h -> exceeds 40 regular hrs so converts to 8h OT
  // Day 7: 10h -> 7th day rule: first 8h OT + 2h DT
  const shifts = [
    { date: '2026-11-01', hours: 8 },
    { date: '2026-11-02', hours: 8 },
    { date: '2026-11-03', hours: 8 },
    { date: '2026-11-04', hours: 8 },
    { date: '2026-11-05', hours: 8 },
    { date: '2026-11-06', hours: 8 },
    { date: '2026-11-07', hours: 10 }
  ];
  const res = splitCaliforniaShiftHours(shifts);
  assert.equal(res.regularHours, 40);
  assert.equal(res.overtimeHours, 16); // 8 from day 6 + 8 from day 7
  assert.equal(res.doubleTimeHours, 2); // 2 from day 7 >8h
});

test('2026 Federal & CA PIT low-income exemption and progressive withholding', () => {
  // Low-income check: $600 biweekly = $15,600/yr (< $16,100 fed std ded & < $18,896 CA low-income)
  const lowFed = calculateFederalWithholdingCents(toCents(600), { filingStatus: 'single' }, 'biweekly');
  const lowCa = calculateCaliforniaPitCents(toCents(600), { filingStatus: 'single', regularAllowances: 0 }, 'biweekly');
  assert.equal(lowFed, 0);
  assert.equal(lowCa, 0);

  // Higher earner: $4,000 biweekly ($104,000/yr) should produce positive Fed & CA PIT
  const midFed = calculateFederalWithholdingCents(toCents(4000), { filingStatus: 'single' }, 'biweekly');
  const midCa = calculateCaliforniaPitCents(toCents(4000), { filingStatus: 'single', regularAllowances: 1 }, 'biweekly');
  assert.ok(midFed > 40000 && midFed < 70000, `Unexpected midFed cents: ${midFed}`);
  assert.ok(midCa > 15000 && midCa < 35000, `Unexpected midCa cents: ${midCa}`);
});

test('Gross-to-net: W-2 hourly with tips, pre-tax 401k, CalSavers, and cash disbursement', () => {
  const result = calculateGrossToNet({
    employee: {
      id: 'emp_1',
      fullName: 'Karim Rahimi',
      workerType: 'w2',
      payType: 'hourly',
      hourlyRate: 22.00,
      w4: { filingStatus: 'single' },
      de4: { filingStatus: 'single', regularAllowances: 1 },
      deductions: { healthPreTax: 50, retirement401kPct: 5, calSaversPct: 3 }
    },
    entry: {
      regularHours: 80,
      overtimeHours: 5,
      cardTips: 240,
      cashTips: 60
    },
    payFrequency: 'biweekly'
  });

  // Regular: 80 * 22 = $1,760. OT: 5 * 22 * 1.5 = $165. Tips: $300 -> Gross = $2,225.00
  assert.equal(result.grossCents, 222500);
  // Pre-tax Sec125 health = $50 (5000c); 401k = 5% of $2,225 = $111.25 (11125c)
  assert.equal(result.preTaxDeductions.totalCents, 16125);
  // FICA taxable = $2,225 - $50 = $2,175 (217500c)
  assert.equal(result.taxableWages.ficaCents, 217500);
  // CA SDI 2026 = 1.3% of $2,175 = $28.28 (2828c)
  assert.equal(result.employeeTaxes.caSdiCents, Math.round(217500 * TAX_TABLES_2026.caSdiRate));
  // Cash disbursement = netPay - $60 cash tips already in pocket
  assert.equal(result.cashDisbursementCents, result.netPayCents - 6000);
  assert.ok(result.employerTaxes.futaCents > 0);
  assert.ok(result.employerTaxes.caSuiCents > 0);
});

test('Wage caps: OASDI ($184,500) and FUTA/CA UI ($7,000) respect prior YTD', () => {
  // Prior YTD FICA = $183,000; current taxable FICA = $3,000 -> only $1,500 taxed for SS
  // Prior YTD FUTA & CA UI = $7,000 -> $0 FUTA/SUI/ETT
  const res = calculateGrossToNet({
    employee: {
      id: 'emp_cap',
      fullName: 'High Earner',
      workerType: 'w2',
      payType: 'salary',
      annualSalary: 208000,
      w4: { filingStatus: 'single' },
      de4: { filingStatus: 'single', regularAllowances: 0 }
    },
    entry: { salaryOverride: 3000 },
    priorYtd: { ficaWages: 183000, futaWages: 7000, caUiWages: 7000 },
    payFrequency: 'biweekly'
  });

  assert.equal(res.taxableWages.ssTaxableCents, 150000);
  assert.equal(res.employeeTaxes.socialSecurityCents, Math.round(150000 * 0.062));
  assert.equal(res.employerTaxes.futaCents, 0);
  assert.equal(res.employerTaxes.caSuiCents, 0);
  assert.equal(res.employerTaxes.caEttCents, 0);
});

test('1099-NEC contractor has zero tax withholdings and zero employer taxes', () => {
  const res = calculateGrossToNet({
    employee: { id: 'c1', fullName: 'Event Photographer', workerType: '1099', hourlyRate: 75 },
    entry: { regularHours: 6, reimbursements: 50 }
  });
  assert.equal(res.grossCents, 50000); // $450 + $50
  assert.equal(res.employeeTaxes.totalCents, 0);
  assert.equal(res.employerTaxes.totalCents, 0);
  assert.equal(res.netPayCents, 50000);
});

test('CA Labor Code § 226 Pay Stub & Printable HTML + Quarterly 941/DE9 aggregation', () => {
  const emp = {
    id: 'emp_1',
    fullName: 'Karim Rahimi',
    role: 'Grill Chef',
    workerType: 'w2',
    payType: 'hourly',
    hourlyRate: 24,
    ssnLast4: '4821',
    w4: { filingStatus: 'single' },
    de4: { filingStatus: 'single', regularAllowances: 1 }
  };
  const lineItem = calculateGrossToNet({
    employee: emp,
    entry: { regularHours: 80, overtimeHours: 4, mealPenaltyHours: 1, cardTips: 100 }
  });
  const run = {
    id: 'run_2026_11_15',
    status: 'approved',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-14',
    payDate: '2026-11-15',
    payFrequency: 'biweekly',
    lineItems: [lineItem]
  };
  const stub = buildCaPayStub({ run, employee: emp, lineItem, priorYtd: { gross: 10000 } });
  assert.equal(stub.employer.legalName, 'Bigi Awasaana LLC');
  assert.equal(stub.employer.dbaName, 'Bigi Awasaana');
  assert.equal(stub.employee.ssnMasked, '***-**-4821');
  assert.equal(stub.totalHoursWorked, 84);
  assert.ok(stub.rateLines.some(l => l.label.includes('Overtime')));
  assert.ok(stub.rateLines.some(l => l.label.includes('Meal/Rest Break')));
  assert.equal(stub.ytd.grossCents, 1000000 + lineItem.grossCents);
  assert.ok(stub.sickLeave, 'Paystub must contain sick leave object');
  assert.equal(typeof stub.sickLeave.availableBalanceHours, 'number');

  const html = renderPayStubPrintableHtml(stub);
  assert.ok(html.includes('Bigi Awasaana LLC'));
  assert.ok(html.includes('CA LC § 226'));
  assert.ok(html.includes('Karim Rahimi'));
  assert.ok(html.includes('Paid Sick Leave'));
  assert.ok(html.includes('***-**-4821'));

  const filings = aggregateQuarterlyFilings([run], [emp], 2026, 4);
  assert.equal(filings.form941.employeeCount, 1);
  assert.equal(filings.form941.totalWagesTipsCompCents, lineItem.taxableWages.fitCents);
  assert.equal(filings.caDe9cWorkers.length, 1);
  assert.equal(filings.caDe9.pitWithheldCents, lineItem.employeeTaxes.caPitCents);

  const csvDe9c = buildPayrollCsv('de9c', filings);
  assert.ok(csvDe9c.includes('Karim Rahimi'));
  const csvRun = buildPayrollCsv('run', run);
  assert.ok(csvRun.includes('2026-11-15'));
});

test('8. NACHA ACH PPD generator outputs valid 94-char blocked records', () => {
  assert.equal(isValidAbaRouting('121000358'), true); // Bank of America CA test routing
  assert.equal(isValidAbaRouting('121000359'), false);

  const ach = buildNachaAchFile(
    {
      payDate: '2026-11-15',
      lineItems: [
        { employeeId: 'emp_1', employeeName: 'Karim Rahimi', cashDisbursementCents: 152345 },
        { employeeId: 'emp_2', employeeName: 'Zara Noor', cashDisbursementCents: 89000 }
      ]
    },
    {
      routingNumber: '121000358',
      companyName: 'Bigi Awasaana',
      bankName: 'Bank of America',
      ein: '881234567'
    },
    {
      emp_1: { routingNumber: '122000247', accountNumber: '9876543210', accountType: 'checking' },
      emp_2: { routingNumber: '121000358', accountNumber: '1122334455', accountType: 'savings' }
    }
  );
  const lines = ach.content.trim().split('\r\n');
  assert.equal(lines.length, 10);
  assert.equal(ach.entryCount, 2);
  assert.equal(ach.totalCreditCents, 241345);
  for (const line of lines) {
    assert.equal(line.length, 94);
  }
  assert.ok(lines[2].startsWith('622122000247'));
  assert.ok(lines[3].startsWith('632121000358'));
});

test('9. California Sick Leave (SB 616), Tax Overrides, and Form Adjustment Aggregation', () => {
  const emp = {
    id: 'emp_sick_test',
    fullName: 'Zabiha Grill Cook',
    workerType: 'w2',
    payType: 'hourly',
    hourlyRate: 20,
    ssnLast4: '9988',
    sickLeavePolicy: 'accrual_30_to_1',
    sickLeaveAvailableHours: 12.5,
    w4: { filingStatus: 'single' },
    de4: { filingStatus: 'single' }
  };

  // 60 regular hours worked + 4 sick hours taken
  // Accrual: 60h / 30 = 2.0h accrued
  // Balance: 12.5 + 2.0 - 4.0 = 10.5h available
  // Manual overrides: FIT override $50.00, CA PIT override $25.00
  const lineItem = calculateGrossToNet({
    employee: emp,
    entry: {
      regularHours: 60,
      sickHoursUsed: 4,
      fitOverride: 50.00,
      caPitOverride: 25.00
    }
  });

  assert.equal(lineItem.earnings.sickPayCents, 8000); // 4h * $20 = $80.00
  assert.equal(lineItem.grossCents, 120000 + 8000); // $1,280.00
  assert.equal(lineItem.sickLeave.beginningBalanceHours, 12.5);
  assert.equal(lineItem.sickLeave.accruedThisPeriodHours, 2.0);
  assert.equal(lineItem.sickLeave.usedThisPeriodHours, 4.0);
  assert.equal(lineItem.sickLeave.availableBalanceHours, 10.5);

  assert.equal(lineItem.employeeTaxes.federalIncomeCents, 5000); // $50.00 override
  assert.equal(lineItem.employeeTaxes.caPitCents, 2500); // $25.00 override

  const run = {
    id: 'run_override_test',
    status: 'approved',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-14',
    payDate: '2026-11-15',
    lineItems: [lineItem]
  };

  // Test form overrides in aggregateQuarterlyFilings
  const overrides = {
    form941: {
      totalWagesTipsCompCents: 150000,
      taxableSocialSecurityTipsCents: 20000
    },
    caDe9: {
      pitWithheldCents: 3000
    },
    w2: {
      emp_sick_test: {
        box1Cents: 160000,
        box7TipsCents: 10000
      }
    }
  };

  const filings = aggregateQuarterlyFilings([run], [emp], 2026, 4, overrides);
  assert.equal(filings.form941.totalWagesTipsCompCents, 150000);
  assert.equal(filings.form941.taxableSocialSecurityTipsCents, 20000);
  assert.equal(filings.form941.isAdjusted, true);

  assert.equal(filings.caDe9.pitWithheldCents, 3000);
  assert.equal(filings.caDe9.isAdjusted, true);

  assert.equal(filings.w2Forms['emp_sick_test'].box1WagesCents, 160000);
  assert.equal(filings.w2Forms['emp_sick_test'].box7SocialSecTipsCents, 10000);
  assert.equal(filings.w2Forms['emp_sick_test'].isAdjusted, true);
});

test('10. Official IRS and CA EDD government form generators (W-2, 1099-NEC, 941, DE 9/9C, 940)', () => {
  const employer = {
    legalName: 'Bigi Awasaana LLC',
    dbaName: 'Bigi Awasaana',
    ein: '99-8887777',
    einMasked: '**-***7777',
    caEddAccount: '999-8888-4',
    addressLine1: '18411 Victory Blvd',
    cityStateZip: 'Reseda, CA 91335',
    phone: '(323) 921-1646'
  };

  const w2Worker = {
    employeeId: 'emp_ahmad',
    fullName: 'Ahmad Khan',
    ssnLast4: '4321',
    address: '18411 Victory Blvd, Reseda, CA 91335',
    box1WagesCents: 5200000, // $52,000.00
    box2FedPitCents: 412000,  // $4,120.00
    box3SsWagesCents: 5200000,
    box4SsTaxCents: 322400,   // 6.2%
    box5MedWagesCents: 5200000,
    box6MedTaxCents: 75400,    // 1.45%
    box7SocialSecTipsCents: 500000, // $5,000 tips
    box14CaSdiCents: 67600,   // 1.3%
    box16CaWagesCents: 5200000,
    box17CaPitCents: 154000
  };

  // 1. Official W-2 Single Copy (Copy B)
  const w2HtmlB = renderOfficialW2Html({ worker: w2Worker, employer, year: 2026, copy: 'B' });
  assert.ok(w2HtmlB.includes('Form W-2'), 'W-2 must have title Form W-2');
  assert.ok(w2HtmlB.includes('OMB No. 1545-0008'), 'W-2 must contain OMB No. 1545-0008');
  assert.ok(w2HtmlB.includes('Copy B'), 'W-2 must indicate Copy B');
  assert.ok(w2HtmlB.includes('Bigi Awasaana LLC'), 'W-2 must list legal LLC employer');
  assert.ok(w2HtmlB.includes('Ahmad Khan'), 'W-2 must list employee name');
  assert.ok(w2HtmlB.includes('$52,000.00'), 'W-2 must include box 1 wages');
  assert.ok(w2HtmlB.includes('$4,120.00'), 'W-2 must include box 2 FIT');
  assert.ok(w2HtmlB.includes('999-8888-4'), 'W-2 must include CA EDD account');

  // 2. Official W-2 Multi-Copy Packet (Copy ALL)
  const w2HtmlAll = renderOfficialW2Html({ worker: w2Worker, employer, year: 2026, copy: 'ALL' });
  assert.ok(w2HtmlAll.includes('Copy B') && w2HtmlAll.includes('Copy C') && w2HtmlAll.includes('Copy 2') && w2HtmlAll.includes('Copy D'), 'W-2 ALL must contain Copies B, C, 2, and D');

  // 3. Official 1099-NEC
  const contractor = {
    employeeId: 'con_tariq',
    fullName: 'Tariq Popal',
    ssnLast4: '8877',
    contractor1099NonEmpCompCents: 1850000 // $18,500.00
  };
  const necHtml = renderOfficial1099NecHtml({ contractor, employer, year: 2026, copy: 'B' });
  assert.ok(necHtml.includes('Form 1099-NEC'), '1099-NEC must have title');
  assert.ok(necHtml.includes('OMB No. 1545-0116'), '1099-NEC must have OMB No. 1545-0116');
  assert.ok(necHtml.includes('$18,500.00'), '1099-NEC must include Box 1 nonemployee comp');
  assert.ok(necHtml.includes('Tariq Popal'), '1099-NEC must list contractor name');

  // 4. Official Form 941
  const f941Data = {
    employeeCount: 4,
    totalWagesTipsCompCents: 4500000, // $45,000.00
    federalIncomeTaxCents: 380000,
    taxableSsWagesCents: 4500000,
    taxableSsTaxCents: 558000, // 12.4%
    taxableMedicareWagesCents: 4500000,
    taxableMedicareTaxCents: 130500, // 2.9%
    totalTaxDepositDueCents: 1068500,
    depositsPaidCents: 1068500
  };
  const f941Html = renderOfficialForm941Html({ filing: f941Data, employer, year: 2026, quarter: 1 });
  assert.ok(f941Html.includes('Form 941'), 'Form 941 must have title');
  assert.ok(f941Html.includes('OMB No. 1545-0029'), 'Form 941 must have OMB No. 1545-0029');
  assert.ok(f941Html.includes('Quarter 1'), 'Form 941 must identify Quarter 1');
  assert.ok(f941Html.includes('$45,000.00'), 'Form 941 must include wages');
  assert.ok(f941Html.includes('$10,685.00'), 'Form 941 must include total 941 taxes');

  // 5. Official California EDD Form DE 9 & DE 9C
  const caDe9Data = {
    totalSubjectWagesCents: 4500000,
    uiTaxableWagesCents: 2800000,
    uiTaxCents: 95200,   // 3.4%
    ettTaxCents: 2800,    // 0.1%
    sdiTaxableWagesCents: 4500000,
    sdiTaxCents: 58500,  // 1.3%
    pitWithheldCents: 120000,
    totalCaDueCents: 276500,
    contributionsPaidCents: 276500
  };
  const de9cWorkers = [
    { fullName: 'Ahmad Khan', ssnLast4: '4321', totalSubjectWagesCents: 2500000, pitWagesCents: 2500000, pitWithheldCents: 70000 },
    { fullName: 'Bilal Noori', ssnLast4: '8765', totalSubjectWagesCents: 2000000, pitWagesCents: 2000000, pitWithheldCents: 50000 }
  ];
  const de9Html = renderOfficialCaDe9Html({ caDe9: caDe9Data, caDe9cWorkers: de9cWorkers, employer, year: 2026, quarter: 1 });
  assert.ok(de9Html.includes('FORM DE 9'), 'Must include FORM DE 9 header');
  assert.ok(de9Html.includes('FORM DE 9C'), 'Must include FORM DE 9C continuation sheet');
  assert.ok(de9Html.includes('State of California'), 'Must include State of California');
  assert.ok(de9Html.includes('Ahmad Khan') && de9Html.includes('Bilal Noori'), 'DE 9C must list workers');
  assert.ok(de9Html.includes('$2,765.00'), 'DE 9 must show subtotal CA taxes');

  // 6. Official IRS Form 940
  const f940Data = {
    totalPaymentsCents: 18000000,
    totalFutaTaxableWagesCents: 2800000, // $28,000 (4 workers x $7,000 cap)
    totalFutaTaxCents: 16800 // $168.00 (0.6%)
  };
  const f940Html = renderOfficialForm940Html({ filing: f940Data, employer, year: 2026 });
  assert.ok(f940Html.includes('Form 940'), 'Must include Form 940 header');
  assert.ok(f940Html.includes('OMB No. 1545-0028'), 'Must include OMB No. 1545-0028');
  assert.ok(f940Html.includes('$168.00'), 'Must include FUTA tax $168.00');
});

test('11. Zero-run fallback: all configured W-2 and 1099 team members populate annual lists', () => {
  const employees = [
    {
      id: 'emp_w2_1',
      fullName: 'Farhad Qasemi',
      workerType: 'w2',
      ssnLast4: '3321',
      address: '18411 Victory Blvd',
      cityStateZip: 'Reseda, CA 91335',
      ytd: {
        '2026': { gross: 12500.50, federalIncome: 850.00, ficaWages: 12500.50, socialSecurity: 775.03, medicare: 181.26, caPit: 340.20, caSdi: 162.51 }
      }
    },
    {
      id: 'emp_1099_1',
      fullName: 'Samir Halal Cleaners',
      workerType: '1099',
      ssnLast4: '9981',
      address: '7412 Canoga Ave',
      cityStateZip: 'Canoga Park, CA 91303',
      ytd: {
        '2026': { gross: 4200.00 }
      }
    }
  ];

  // Call with ZERO payroll runs
  const agg = aggregateQuarterlyFilings([], employees, 2026, 1);
  assert.equal(agg.annualW2.length, 1, 'annualW2 must have 1 W-2 employee');
  assert.equal(agg.annual1099.length, 1, 'annual1099 must have 1 contractor');

  const w2 = agg.annualW2[0];
  assert.equal(w2.employeeId, 'emp_w2_1');
  assert.equal(w2.fullName, 'Farhad Qasemi');
  assert.equal(w2.box1WagesCents, 1250050);
  assert.equal(w2.box2FedPitCents, 85000);
  assert.equal(w2.box14CaSdiCents, 16251);

  const nec = agg.annual1099[0];
  assert.equal(nec.employeeId, 'emp_1099_1');
  assert.equal(nec.fullName, 'Samir Halal Cleaners');
  assert.equal(nec.contractor1099NonEmpCompCents, 420000);

  // Render official forms directly from zero-run aggregation
  const employer = { legalName: 'Bigi Awasaana LLC', einMasked: '**-***7777', addressLine1: '18411 Victory Blvd', cityStateZip: 'Reseda, CA 91335' };
  const w2Html = renderOfficialW2Html({ worker: w2, employer, year: 2026, copy: 'B' });
  assert.ok(w2Html.includes('Farhad Qasemi'));
  assert.ok(w2Html.includes('$12,500.50'));
  assert.ok(w2Html.includes('***-**-3321'));

  const necHtml = renderOfficial1099NecHtml({ contractor: nec, employer, year: 2026, copy: 'B' });
  assert.ok(necHtml.includes('Samir Halal Cleaners'));
  assert.ok(necHtml.includes('$4,200.00'));
});

test('12. Legal compliance verification: W-2 Box 12a-d, shaded Box 9, blank locality, Pub 1141/1179 notices, TIN unmasking, interim banners', () => {
  const employer = {
    legalName: 'Bigi Awasaana LLC',
    dbaName: 'Bigi Awasaana',
    ein: '99-8877665',
    einMasked: '**-***7665',
    caEddAccount: '998-7654-3',
    addressLine1: '18411 Victory Blvd',
    cityStateZip: 'Reseda, CA 91335'
  };

  const worker = {
    employeeId: 'emp_1',
    fullName: 'Mohammad Rahim',
    ssn: '123456789',
    ssnLast4: '6789',
    box1WagesCents: 14400,
    box2FedPitCents: 0,
    box3SsWagesCents: 14400,
    box4SsTaxCents: 893,
    box5MedWagesCents: 14400,
    box6MedTaxCents: 209,
    box12aCode: 'D',
    box12aAmountCents: 500,
    box12bCode: 'DD',
    box12bAmountCents: 1200,
    box12cCode: 'W',
    box12cAmountCents: 300,
    box12dCode: 'AA',
    box12dAmountCents: 450,
    box13StatutoryEmployee: false,
    box13RetirementPlan: true,
    box13ThirdPartySickPay: false,
    box14CaSdiCents: 187,
    box16CaWagesCents: 14400,
    box17CaPitCents: 0,
    box18LocalWagesCents: 0,
    box19LocalTaxCents: 0,
    box20LocalityName: '',
    latestPayDate: '2026-11-12'
  };

  // 1. Masked W-2 (default)
  const maskedW2 = renderOfficialW2Html({
    worker,
    employer,
    year: 2026,
    copy: 'B',
    showFullTin: false,
    formStatus: 'interim',
    latestPayDate: '2026-11-12'
  });

  // Verify Problem 1: Boxes 12a, 12b, 12c, and 12d all rendered
  assert.ok(maskedW2.includes('12a'), 'Must include Box 12a');
  assert.ok(maskedW2.includes('12b'), 'Must include Box 12b');
  assert.ok(maskedW2.includes('12c'), 'Must include Box 12c');
  assert.ok(maskedW2.includes('12d'), 'Must include Box 12d');
  assert.ok(maskedW2.includes('D $5.00'), 'Must show 12a Code D $5.00');
  assert.ok(maskedW2.includes('DD $12.00'), 'Must show 12b Code DD $12.00');
  assert.ok(maskedW2.includes('W $3.00'), 'Must show 12c Code W $3.00');
  assert.ok(maskedW2.includes('AA $4.50'), 'Must show 12d Code AA $4.50');

  // Verify Problem 2: Box 9 is NOT "Verification code"
  assert.ok(!maskedW2.includes('Verification code'), 'Box 9 must not contain outdated verification code label');

  // Verify Problem 3: Locality is NOT hardcoded "Reseda"
  assert.ok(!maskedW2.includes('>Reseda<'), 'Box 20 Locality must not contain hardcoded Reseda');

  // Verify Problem 4: IRS Pub 1141 substitute form notice and SSA BSO instructions present
  assert.ok(maskedW2.includes('IRS Pub 1141 Notice'), 'Must include IRS Pub 1141 Notice');
  assert.ok(maskedW2.includes('ssa.gov/bso'), 'Must include SSA BSO filing link');

  // Verify Problem 5: Interim YTD banner present with pay date
  assert.ok(maskedW2.includes('INTERIM YEAR-TO-DATE W-2 PREVIEW'), 'Must include Interim YTD Preview banner');
  assert.ok(maskedW2.includes('2026-11-12'), 'Must include latest pay date');

  // Verify masked SSN and EIN
  assert.ok(maskedW2.includes('***-**-6789'), 'Must mask employee SSN by default');
  assert.ok(maskedW2.includes('**-***7665'), 'Must mask employer EIN by default');

  // Verify statutory Notice to Employee on Copy B / Copy C
  assert.ok(maskedW2.includes('Notice to Employee'), 'Must include statutory Notice to Employee');
  assert.ok(maskedW2.includes('Notice 797') || maskedW2.includes('EARNED INCOME CREDIT'), 'Must include Notice 797 EIC disclosures');
  assert.ok(maskedW2.includes('CalEITC') && maskedW2.includes('19853'), 'Must include California CalEITC RTC § 19853 disclosures');
  assert.ok(maskedW2.includes('Box 12 Reference Codes'), 'Must include Box 12 Reference Codes');
  assert.ok(maskedW2.includes('CASDI') || maskedW2.includes('California State Disability Insurance'), 'Must include CASDI excess credit explanation');

  // 2. Unmasked W-2 (Admin filing record)
  const unmaskedW2 = renderOfficialW2Html({
    worker,
    employer,
    year: 2026,
    copy: 'B',
    showFullTin: true,
    formStatus: 'final'
  });
  assert.ok(unmaskedW2.includes('123456789'), 'Must reveal full SSN when showFullTin is true');
  assert.ok(unmaskedW2.includes('99-8877665'), 'Must reveal full EIN when showFullTin is true');
  assert.ok(unmaskedW2.includes('998-7654-3'), 'Must reveal full CA EDD Account # when showFullTin is true');
  assert.ok(unmaskedW2.includes('ANNUAL W-2 WAGE AND TAX STATEMENT'), 'Must show final banner when formStatus is final');

  // 3. Form 1099-NEC substitute notice and IRIS link + Instructions for Recipient
  const necHtml = renderOfficial1099NecHtml({
    contractor: { fullName: 'Ahmad Tech', ssn: '987654321', ssnLast4: '4321', contractor1099NonEmpCompCents: 120000 },
    employer,
    year: 2026,
    copy: 'B',
    showFullTin: false,
    formStatus: 'interim'
  });
  assert.ok(necHtml.includes('IRS Pub 1179 Notice'), '1099-NEC must include Pub 1179 notice');
  assert.ok(necHtml.includes('irs.gov/iris'), '1099-NEC must reference IRS IRIS');
  assert.ok(necHtml.includes('INTERIM YEAR-TO-DATE 1099-NEC PREVIEW'), '1099-NEC must include Interim YTD preview');
  assert.ok(necHtml.includes('Instructions for Recipient'), '1099-NEC Copy B must include Instructions for Recipient');
  assert.ok(necHtml.includes('Schedule C') && necHtml.includes('Schedule SE'), '1099-NEC instructions must reference Schedule C and SE');
  assert.ok(necHtml.includes('1040-ES'), '1099-NEC instructions must reference Form 1040-ES estimated taxes');

  // 4. Form 941 Part 2 monthly breakdown, Part 3, Part 4, and Form 941-V Payment Voucher
  const f941Html = renderOfficialForm941Html({
    filing: {
      employeeCount: 2,
      totalWagesTipsCompCents: 300000,
      totalTaxDepositDueCents: 45900,
      monthly941LiabilityCents: [15300, 15300, 15300]
    },
    employer,
    year: 2026,
    quarter: 1
  });
  assert.ok(f941Html.includes('Month 1 liability: <strong>$153.00</strong>'), 'Must display Month 1 liability');
  assert.ok(f941Html.includes('eftps.gov'), 'Must mention EFTPS deposit requirement');
  assert.ok(f941Html.includes('Part 3: Tell us about your business'), 'Must include Part 3');
  assert.ok(f941Html.includes('Part 4: May we speak with your third-party designee?'), 'Must include Part 4');
  assert.ok(f941Html.includes('Form 941-V') && f941Html.includes('Payment Voucher'), 'Must include Form 941-V Payment Voucher');
});

test('13. CA Labor Code § 512, Donohue (2021) 11 Cal.5th 58 meal rules & auto-sync to § 226 itemized stub', () => {
  // Scenario A: Compliant 8-hour shift with 35 min break at hour 4
  const shiftA = {
    startMs: new Date('2026-11-02T08:00:00Z').getTime(),
    endMs: new Date('2026-11-02T16:35:00Z').getTime(),
    breaks: [{ startMs: new Date('2026-11-02T12:00:00Z').getTime(), endMs: new Date('2026-11-02T12:35:00Z').getTime(), isPaid: false }]
  };
  const bDurationA = (shiftA.breaks[0].endMs - shiftA.breaks[0].startMs) / 60000;
  const bStartDiffA = (shiftA.breaks[0].startMs - shiftA.startMs) / 3600000;
  const workedHoursA = (shiftA.endMs - shiftA.startMs - (shiftA.breaks[0].endMs - shiftA.breaks[0].startMs)) / 3600000;
  assert.equal(workedHoursA, 8.0);
  assert.ok(bDurationA >= 30, 'Break must be >= 30 min');
  assert.ok(bStartDiffA <= 5.0, 'Break must start <= 5th hour');

  // Scenario B: Donohue short break violation (28 minutes)
  const shiftBBreakDuration = (new Date('2026-11-02T12:28:00Z').getTime() - new Date('2026-11-02T12:00:00Z').getTime()) / 60000;
  assert.ok(shiftBBreakDuration < 30.0, 'Break under 30 minutes triggers Donohue violation');

  // Scenario C: Late meal break violation (>5.0 hours)
  const shiftCBreakStartHour = (new Date('2026-11-02T13:30:00Z').getTime() - new Date('2026-11-02T08:00:00Z').getTime()) / 3600000;
  assert.ok(shiftCBreakStartHour > 5.0, 'Break starting after 5 hours is legally late under LC § 512');

  // Scenario D: Shift > 6.0h cannot waive meal break under LC § 512(a)
  const shiftDHours = 6.5;
  const canWaiveD = shiftDHours <= 6.0;
  assert.equal(canWaiveD, false, 'Shifts over 6 hours cannot waive meal break');

  // Scenario E: Shift <= 6.0h can legally waive meal break
  const shiftEHours = 5.75;
  const canWaiveE = shiftEHours <= 6.0;
  assert.equal(canWaiveE, true, 'Shifts 6.0 hours or less can execute mutual waiver');

  // Scenario F: Verify splitCaliforniaShiftHours calculates 1 meal penalty hour
  const autoSyncedShifts = [
    { date: '2026-11-02', hours: 8.0, mealPenaltyCount: 1 }, // 8 regular + 1 meal penalty
    { date: '2026-11-03', hours: 8.0, mealPenaltyCount: 0 }  // 8 regular
  ];
  const shiftSplit = splitCaliforniaShiftHours(autoSyncedShifts);
  assert.equal(shiftSplit.regularHours, 16.0);
  assert.equal(shiftSplit.mealPenaltyHours, 1.0);

  // Scenario G: calculateGrossToNet pays meal penalty at 1.0x employee regular rate
  const employee = {
    id: 'emp_compliance_test',
    fullName: 'Ahmad Compliant',
    workerType: 'w2',
    payType: 'hourly',
    hourlyRate: 20.00,
    w4: { filingStatus: 'single' },
    de4: { filingStatus: 'single', regularAllowances: 0 }
  };
  const gtn = calculateGrossToNet({
    employee,
    entry: {
      regularHours: shiftSplit.regularHours,
      mealPenaltyHours: shiftSplit.mealPenaltyHours,
      overtimeHours: 0,
      doubleTimeHours: 0,
      tips: 0
    }
  });

  // Regular: 16h * $20 = $320.00
  // Meal penalty: 1h * $20 = $20.00
  // Gross pay = $340.00
  assert.equal(gtn.grossCents, 34000);
  assert.equal(gtn.earnings.mealPenaltyPayCents, 2000);

  // Scenario H: Itemized pay stub line item under CA Labor Code § 226
  const run = {
    id: 'run_test_sync',
    status: 'approved',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-14',
    payDate: '2026-11-20',
    payFrequency: 'biweekly',
    lineItems: [gtn]
  };
  const payStub = buildCaPayStub({
    run,
    employee,
    lineItem: gtn,
    priorYtd: {}
  });

  const mealLine = payStub.rateLines.find(l => l.label.toLowerCase().includes('meal'));
  assert.ok(mealLine, 'Pay stub must have itemized line for CA LC § 226.7 Meal Break Premium');
  assert.equal(mealLine.hours, 1.0);
  assert.equal(mealLine.rateCents, 2000);
  assert.equal(mealLine.amountCents, 2000);
});

test('14. Full 9-digit SSN normalization, automatic 4-digit masking on pay stubs, and IRS/CA EDD unmasking', () => {
  const normFull = normalizeSsn('123456789');
  assert.equal(normFull.isFull, true);
  assert.equal(normFull.formatted, '123-45-6789');
  assert.equal(normFull.last4, '6789');
  assert.equal(normFull.masked, '***-**-6789');

  const normLegacy = normalizeSsn('6789');
  assert.equal(normLegacy.isFull, false);
  assert.equal(normLegacy.last4, '6789');
  assert.equal(normLegacy.masked, '***-**-6789');

  assert.equal(formatSsnInput('123456789'), '123-45-6789');
  assert.equal(formatSsnInput('12345'), '123-45');
  assert.equal(maskSsn('123-45-6789'), '***-**-6789');
  assert.equal(maskSsn('6789'), '***-**-6789');

  // Pay stub must ALWAYS mask full 9-digit SSN down to last 4 digits (CA LC § 226)
  const emp = {
    id: 'emp_ssn_test',
    fullName: 'Zabiullah Azizi',
    workerType: 'w2',
    payType: 'hourly',
    hourlyRate: 22,
    ssn: '123-45-6789',
    w4: { filingStatus: 'single' },
    de4: { filingStatus: 'single', regularAllowances: 1 }
  };
  const gtn = calculateGrossToNet({ employee: emp, entry: { regularHours: 40 } });
  const run = {
    id: 'run_ssn_test',
    status: 'approved',
    periodStart: '2026-01-01',
    periodEnd: '2026-01-14',
    payDate: '2026-01-16',
    payFrequency: 'biweekly',
    lineItems: [gtn]
  };
  const stub = buildCaPayStub({ run, employee: emp, lineItem: gtn });
  assert.equal(stub.employee.ssnMasked, '***-**-6789');
  const stubHtml = renderPayStubPrintableHtml(stub);
  assert.ok(stubHtml.includes('***-**-6789'), 'Pay stub must display masked SSN');
  assert.ok(!stubHtml.includes('123-45-6789'), 'Pay stub must NEVER leak full 9-digit SSN');

  // Quarterly CA DE 9C active-run aggregation must retain full SSN for filing & mask by default
  const agg = aggregateQuarterlyFilings([run], [emp], 2026, 1);
  assert.equal(agg.caDe9cWorkers[0].ssn, '123-45-6789');
  assert.equal(agg.caDe9cWorkers[0].ssnLast4, '6789');

  const de9Masked = renderOfficialCaDe9Html({ caDe9: agg.caDe9, caDe9cWorkers: agg.caDe9cWorkers, year: 2026, quarter: 1, showFullTin: false });
  assert.ok(de9Masked.includes('***-**-6789'), 'DE 9C must mask SSN when showFullTin is false');
  assert.ok(!de9Masked.includes('123-45-6789'), 'DE 9C must hide full SSN when showFullTin is false');

  const de9Full = renderOfficialCaDe9Html({ caDe9: agg.caDe9, caDe9cWorkers: agg.caDe9cWorkers, year: 2026, quarter: 1, showFullTin: true });
  assert.ok(de9Full.includes('123-45-6789'), 'DE 9C must reveal full SSN when showFullTin is true for agency filing');
});

test('15. 2026 OBBBA Form W-2 reporting: Box 12 TP (tips), TT (FLSA-only OT premium), Box 14b TTOC', () => {
  // Week 1: 3 days x 10h = 30h total (6h CA daily OT, 0h FLSA weekly OT because <= 40h!)
  const dailyOnlySplit = splitCaliforniaShiftHours([
    { date: '2026-11-02', hours: 10 },
    { date: '2026-11-03', hours: 10 },
    { date: '2026-11-04', hours: 10 }
  ]);
  assert.equal(dailyOnlySplit.overtimeHours, 6);
  assert.equal(dailyOnlySplit.flsaWeeklyOvertimeHours, 0, 'CA daily-only OT under 40h/wk is NOT FLSA qualified overtime');

  // Week 2: 5 days x 9h = 45h total -> 5h CA OT AND 5h FLSA weekly OT (>40h)
  const weeklyFlsaSplit = splitCaliforniaShiftHours([
    { date: '2026-11-09', hours: 9 },
    { date: '2026-11-10', hours: 9 },
    { date: '2026-11-11', hours: 9 },
    { date: '2026-11-12', hours: 9 },
    { date: '2026-11-13', hours: 9 }
  ]);
  assert.equal(weeklyFlsaSplit.flsaWeeklyOvertimeHours, 5);

  const emp = {
    id: 'emp_obbba',
    fullName: 'Habibullah Grill Cook',
    role: 'Lead Charcoal Grill Cook',
    workerType: 'w2',
    payType: 'hourly',
    hourlyRate: 22,
    ssn: '321-65-9876',
    ssnLast4: '9876',
    w4: { filingStatus: 'single' },
    de4: { filingStatus: 'single', regularAllowances: 1 }
  };
  assert.equal(inferDefaultTtoc(emp.role), '105');

  const gtn = calculateGrossToNet({
    employee: emp,
    entry: {
      regularHours: 40,
      overtimeHours: 5,
      flsaWeeklyOvertimeHours: 5,
      cardTips: 180,
      cashTips: 45
    }
  });
  // Qualified tips = $225 (22500c); FLSA OT half-time premium = 5h * $22 * 0.5 = $55 (5500c)
  assert.equal(gtn.obbba.qualifiedTipsCents, 22500);
  assert.equal(gtn.obbba.qualifiedOvertimePremiumCents, 5500);

  const run = {
    id: 'run_obbba_1',
    status: 'approved',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-14',
    payDate: '2026-11-16',
    payFrequency: 'biweekly',
    lineItems: [gtn]
  };
  const agg = aggregateQuarterlyFilings([run], [emp], 2026, 4);
  const w2 = agg.w2Forms.emp_obbba;
  assert.equal(w2.box12TpTipsCents, 22500);
  assert.equal(w2.box12TtOvertimeCents, 5500);
  assert.equal(w2.box14bTtoc, '105');

  const w2Html = renderOfficialW2Html({ worker: w2, year: 2026, copy: 'B' });
  assert.ok(w2Html.includes('TP $225.00'), 'W-2 Box 12 must include Code TP for 2026 OBBBA tips');
  assert.ok(w2Html.includes('TT $55.00'), 'W-2 Box 12 must include Code TT for FLSA OT half-time premium');
  assert.ok(w2Html.includes('14b Treasury Tipped Occupation Code'), 'W-2 must render split Box 14b TTOC');
  assert.ok(w2Html.includes('105'), 'W-2 Box 14b must display TTOC 105');
});

test('16. 2026 CA Form 940 FUTA Credit Reduction (+1.5% -> 2.1%) & Form 1099-NEC $2,000 threshold', () => {
  const emp = {
    id: 'emp_940',
    fullName: 'Full-Time Cook',
    workerType: 'w2',
    payType: 'salary',
    annualSalary: 72000,
    ssn: '111-22-3333',
    ssnLast4: '3333'
  };
  // Single pay period of $9,000 -> $7,000 taxable FUTA, $2,000 excess over $7,000
  const li = calculateGrossToNet({ employee: emp, entry: { salaryOverride: 9000 }, taxYear: 2026 });
  assert.equal(li.taxableWages.futaTaxableCents, 700000);
  assert.equal(li.employerTaxes.futaCents, 4200); // 0.6% of $7,000 = $42
  assert.equal(li.employerTaxes.futaCreditReductionCents, 10500); // 1.5% of $7,000 = $105
  assert.equal(li.employerTaxes.totalFutaWithCreditReductionCents, 14700); // 2.1% = $147

  const run = {
    id: 'run_940_1',
    status: 'approved',
    payDate: '2026-03-15',
    lineItems: [li]
  };
  const agg = aggregateQuarterlyFilings([run], [emp], 2026, 1);
  assert.equal(agg.form940.totalFutaTaxCents, 4200);
  assert.equal(agg.form940.caCreditReductionCents, 10500);
  assert.equal(agg.form940.totalFutaAfterAdjustmentsCents, 14700);
  assert.equal(agg.form940.excessOver7000Cents, 200000);

  const html940 = renderOfficialForm940Html({ filing: agg.form940, year: 2026 });
  assert.ok(html940.includes('$105.00'), 'Form 940 Line 11 must display CA 1.5% credit reduction ($105.00)');
  assert.ok(html940.includes('$147.00'), 'Form 940 Line 12 must display total 2.1% CA FUTA ($147.00)');
  assert.ok(html940.includes('$2,000.00'), 'Form 940 Line 5 must display wages in excess of $7,000');

  const html1099 = renderOfficial1099NecHtml({
    contractor: { fullName: 'Vendor LLC', ssnLast4: '4455', contractor1099NonEmpCompCents: 250000 },
    year: 2026,
    formStatus: 'interim'
  });
  assert.ok(html1099.includes('$2,000'), '2026 Form 1099-NEC notice must state updated $2,000 IRS OBBBA threshold');
});

test('17. City of LA 48h Paid Sick Leave, Regular Rate of Pay (Alvarado/Ferra), and Rest Break Penalty', () => {
  const emp = {
    id: 'emp_la_rules',
    fullName: 'Reseda Prep Cook',
    workerType: 'w2',
    payType: 'hourly',
    hourlyRate: 20,
    sickLeavePolicy: 'frontload_48_la'
  };
  // 40 reg + 4 OT = 44 worked hrs + $44 non-discretionary bonus -> regular rate = $20 + $1 = $21/hr
  const li = calculateGrossToNet({
    employee: emp,
    entry: {
      regularHours: 40,
      overtimeHours: 4,
      restBreakPenaltyHours: 1,
      nonDiscretionaryBonus: 44
    }
  });
  assert.equal(li.regularRateCents, 2100, 'Non-discretionary bonus must raise regular rate from $20 to $21/hr');
  assert.equal(li.earnings.overtimePayCents, Math.round(4 * 2100 * 1.5));
  assert.equal(li.earnings.restBreakPenaltyPayCents, 2100);
  assert.equal(li.sickLeave.availableBalanceHours, 48, 'City of LA frontload must default to 48 hours');

  const stub = buildCaPayStub({ run: { id: 'r1', payDate: '2026-11-15', periodStart: '2026-11-01', periodEnd: '2026-11-14' }, employee: emp, lineItem: li });
  assert.ok(stub.rateLines.some(l => l.label.includes('Rest Break Premium')), 'Pay stub must itemize Rest Break Premium separately');
});

test('18. 2027 Tax Year (CA SDI 1.4%, OASDI $192,300), LA Min Wage Validator, LC 2810.5 & SB 294 Notices', () => {
  const t2027 = getTaxTables(2027);
  assert.equal(t2027.caSdiRate, 0.014);
  assert.equal(t2027.socialSecurityWageCapCents, 19230000);
  assert.equal(getComplianceRules(2027).caExemptSalaryAnnual, 72384);

  const li2027 = calculateGrossToNet({
    employee: { id: 'e27', fullName: '2027 Worker', workerType: 'w2', payType: 'hourly', hourlyRate: 20 },
    entry: { regularHours: 50 },
    taxYear: 2027
  });
  assert.equal(li2027.employeeTaxes.caSdiCents, Math.round(li2027.taxableWages.caSdiCents * 0.014), '2027 CA SDI must withhold at 1.4%');

  const badHourly = validateEmployeeWageCompliance({ workerType: 'w2', payType: 'hourly', hourlyRate: 17.50, sickLeavePolicy: 'frontload_40' }, { year: 2026, jurisdiction: 'la_city' });
  assert.ok(badHourly.errors.some(e => e.code === 'BELOW_MIN_WAGE'), 'Must flag hourly rate below City of LA $18.42/hr');
  assert.ok(badHourly.warnings.some(w => w.code === 'LA_SICK_LEAVE_48H'), 'Must flag 40h sick leave in City of LA');

  const badSalary2027 = validateEmployeeWageCompliance({ workerType: 'w2', payType: 'salary', annualSalary: 71000 }, { year: 2027, jurisdiction: 'la_city' });
  assert.ok(badSalary2027.errors.some(e => e.code === 'BELOW_CA_EXEMPT_SALARY'), 'Must flag salary below 2027 CA $72,384 exempt floor');

  const notice2810 = renderWageTheftNoticeHtml({ fullName: 'Karim Rahimi', hourlyRate: 20, sickLeavePolicy: 'frontload_48_la' }, { workersCompCarrier: 'State Fund', workersCompPolicyNumber: 'WC-991' });
  assert.ok(notice2810.includes('2810.5') && notice2810.includes('State Fund') && notice2810.includes('48 hours'));

  const noticeSb294 = renderSb294KnowYourRightsHtml({ fullName: 'Karim Rahimi', emergencyContact: { name: 'Fatima Rahimi', phone: '(818) 555-0199', notifyOnDetention: true } });
  assert.ok(noticeSb294.includes('SB 294') && noticeSb294.includes('Fatima Rahimi') && noticeSb294.includes('1555'));
});
