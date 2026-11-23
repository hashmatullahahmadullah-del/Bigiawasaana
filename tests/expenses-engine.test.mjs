import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPENSE_CATEGORIES,
  aggregateExpenseMetrics,
  calculateScheduleCReport,
  generateScheduleCPrintableVoucher,
  generateSampleTrailerExpenses
} from '../src/admin/expenses-engine.js';

describe('Expenses Engine V2 Tests', () => {
  const sampleExpenses = [
    {
      id: 'exp-1',
      vendor: 'Restaurant Depot',
      date: '2026-11-01',
      amount: 450.00,
      category: 'food_cogs',
      isDeductible: true,
      notes: 'Zabiha Halal Lamb & Chicken, Basmati Rice'
    },
    {
      id: 'exp-2',
      vendor: 'AmeriGas',
      date: '2026-11-03',
      amount: 120.00,
      category: 'propane_utilities',
      isDeductible: true,
      notes: 'Propane cylinders for grill trailer'
    },
    {
      id: 'exp-3',
      vendor: 'WebstaurantStore',
      date: '2026-11-05',
      amount: 180.00,
      category: 'packaging_supplies',
      isDeductible: true,
      notes: 'Eco food boxes and parchment wraps'
    },
    {
      id: 'exp-4',
      vendor: 'LA County Dept of Public Health',
      date: '2026-11-07',
      amount: 350.00,
      category: 'permits_licenses',
      isDeductible: true,
      notes: 'Mobile Food Facility Health Permit renewal'
    },
    {
      id: 'exp-5',
      vendor: 'Personal Expense Item',
      date: '2026-11-08',
      amount: 50.00,
      category: 'other',
      isDeductible: false,
      notes: 'Non-business personal item'
    }
  ];

  it('aggregates total expenses and counts correctly', () => {
    const metrics = aggregateExpenseMetrics(sampleExpenses);
    assert.equal(metrics.totalExpenses, 1150.00);
    assert.equal(metrics.receiptCount, 5);
  });

  it('separates Food COGS from Operating Overhead accurately', () => {
    const metrics = aggregateExpenseMetrics(sampleExpenses);
    assert.equal(metrics.foodCogsTotal, 450.00);
    // Overhead = 120 (propane) + 180 (supplies) + 350 (permit) + 50 (other) = 700.00
    assert.equal(metrics.operatingOverheadTotal, 700.00);
  });

  it('computes 100% IRS Schedule C tax deductible totals correctly', () => {
    const metrics = aggregateExpenseMetrics(sampleExpenses);
    // Deductible = 450 + 120 + 180 + 350 = 1100.00 (excludes exp-5)
    assert.equal(metrics.irsDeductibleTotal, 1100.00);
    assert.equal(metrics.nonDeductibleTotal, 50.00);
  });

  it('groups expenses by IRS Schedule C lines', () => {
    const report = calculateScheduleCReport(sampleExpenses, '2026');
    assert.equal(report.taxYear, '2026');
    assert.equal(report.lines['LINE_27_COGS'].total, 450.00);
    assert.equal(report.lines['LINE_25_UTILITIES'].total, 120.00);
    assert.equal(report.lines['LINE_22_SUPPLIES'].total, 180.00);
    assert.equal(report.lines['LINE_27_OTHER'].total, 350.00);
    assert.equal(report.totalDeductions, 1100.00);
  });

  it('generates a printable Schedule C tax voucher containing business facts and lines', () => {
    const report = calculateScheduleCReport(sampleExpenses, '2026');
    const voucherHtml = generateScheduleCPrintableVoucher(report);
    assert.ok(voucherHtml.includes('BIGI AWASAANA'));
    assert.ok(voucherHtml.includes('18411 Victory Blvd, Reseda, CA 91335'));
    assert.ok(voucherHtml.includes('IRS Form 1040 Schedule C'));
    assert.ok(voucherHtml.includes('$1,100.00'));
  });

  it('generates valid sample trailer expenses when collection is empty', () => {
    const samples = generateSampleTrailerExpenses();
    assert.ok(Array.isArray(samples));
    assert.ok(samples.length >= 4);
    assert.ok(samples.some(s => s.vendor.includes('Restaurant Depot') || s.vendor.includes('Zabiha')));
  });

  it('normalizes legacy and AI receipt categories and preserves parsed line items', async () => {
    const { normalizeExpense } = await import('../src/admin/expenses-engine.js');
    const raw = {
      id: 'receipt-123',
      vendor: 'Restaurant Depot',
      date: '2026-11-15',
      category: 'protein',
      amount: 250.75,
      rawImageUrl: 'receipts/unsorted/123_receipt.webp',
      items: [
        { name: 'Halal Lamb Leg', quantity: 2, unitPrice: 80, lineTotal: 160, category: 'protein' },
        { name: 'Basmati Rice 50lb', quantity: 3, unitPrice: 30.25, lineTotal: 90.75, category: 'dry goods' }
      ],
      subtotal: 250.75,
      tax: 0,
      total: 250.75
    };
    const norm = normalizeExpense(raw);
    assert.equal(norm.category, 'food_cogs');
    assert.equal(norm.categoryShort, 'Food COGS');
    assert.equal(norm.irsLine, 'LINE_27_COGS');
    assert.equal(norm.items.length, 2);
    assert.equal(norm.items[0].category, 'food_cogs');
    assert.equal(norm.items[1].category, 'food_cogs');
    assert.equal(norm.receiptUrl, 'receipts/unsorted/123_receipt.webp');
    assert.equal(norm.storagePath, 'receipts/unsorted/123_receipt.webp');
  });
});
