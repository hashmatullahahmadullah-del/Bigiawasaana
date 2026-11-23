import test from 'node:test';
import assert from 'node:assert/strict';
import { 
  normalizeChannel, 
  normalizeFulfillmentType, 
  calculateOrderFinancials, 
  aggregateRevenueBreakdown,
  aggregateDailySales,
  calculateCdtfaTaxReport,
  generateCdtfaPrintableVoucher
} from '../src/admin/revenue-engine.js';

test('Channel normalization', () => {
  assert.equal(normalizeChannel('pos'), 'cards');
  assert.equal(normalizeChannel('website'), 'cards');
  assert.equal(normalizeChannel('DoorDash'), 'doordash');
  assert.equal(normalizeChannel('door dash'), 'doordash');
  assert.equal(normalizeChannel('UberEats'), 'ubereats');
  assert.equal(normalizeChannel('GrubHub'), 'grubhub');
  assert.equal(normalizeChannel('pos', '', [{ type: 'CASH' }]), 'cash');
  assert.equal(normalizeChannel('pos', '', [{ type: 'CARD' }]), 'cards');
});

test('Fulfillment type normalization', () => {
  assert.equal(normalizeFulfillmentType({ fulfillmentType: 'delivery' }), 'delivery');
  assert.equal(normalizeFulfillmentType({ fulfillmentType: 'pickup' }), 'pickup');
  assert.equal(normalizeFulfillmentType({ pickup: { type: 'asap' } }), 'pickup');
  assert.equal(normalizeFulfillmentType({ fulfillments: [{ type: 'DELIVERY' }] }), 'delivery');
  assert.equal(normalizeFulfillmentType({ fulfillments: [{ type: 'PICKUP' }] }), 'pickup');
  
  // Real-world Delivery Identification cases
  // Case A: DoorDash order with Square courier pickup fulfillment (Dasher pickup) -> MUST BE DELIVERY
  assert.equal(normalizeFulfillmentType({ source: 'doordash', fulfillments: [{ type: 'PICKUP' }] }), 'delivery');
  // Case B: DoorDash order with courier note -> MUST BE DELIVERY
  assert.equal(normalizeFulfillmentType({ fulfillments: [{ type: 'PICKUP', pickupDetails: { note: 'DoorDash Delivery Driver collection' } }] }), 'delivery');
  // Case C: Uber Eats order with courier name -> MUST BE DELIVERY
  assert.equal(normalizeFulfillmentType({ fulfillments: [{ type: 'PICKUP', pickupDetails: { recipient: { displayName: 'Uber Driver Alex' } } }] }), 'delivery');
  // Case D: Ticket says Delivery -> MUST BE DELIVERY
  assert.equal(normalizeFulfillmentType({ ticketName: 'Delivery #882', fulfillments: [{ type: 'PICKUP' }] }), 'delivery');
  // Case E: Explicit DoorDash Pickup (Customer Picked Up via App) -> MUST BE PICKUP
  assert.equal(normalizeFulfillmentType({ source: 'doordash', sourceName: 'DoorDash Pickup', fulfillments: [{ type: 'PICKUP' }] }), 'pickup');
  // Case F: Explicit Customer Pickup note -> MUST BE PICKUP
  assert.equal(normalizeFulfillmentType({ source: 'doordash', fulfillments: [{ type: 'PICKUP', pickupDetails: { note: 'Customer pickup order' } }] }), 'pickup');
  // Case G: Order with explicit delivery address -> MUST BE DELIVERY even if fulfillmentType was defaulted to pickup
  assert.equal(normalizeFulfillmentType({ fulfillmentType: 'pickup', deliveryAddress: '7233 Reseda Blvd, Reseda CA 91335' }), 'delivery');
  // Case H: Trailer address (18411 Victory Blvd) does not trigger delivery
  assert.equal(normalizeFulfillmentType({ fulfillmentType: 'pickup', address: '18411 Victory Blvd, Reseda, CA 91335' }), 'pickup');
  // Case I: Ticket Name contains DoorDash with POS source -> Channel MUST be DoorDash, Fulfillment MUST be Delivery
  const ddTicketOrder = { source: 'pos', ticketName: 'DoorDash #42' };
  assert.equal(normalizeChannel(ddTicketOrder), 'doordash');
  assert.equal(normalizeFulfillmentType(ddTicketOrder), 'delivery');
  // Case J: Reference ID contains DD -> Channel MUST be DoorDash
  assert.equal(normalizeChannel({ referenceId: 'DD-88192' }), 'doordash');
});

test('Trailer POS card payment: Qabuli at $20', () => {
  // Qabuli $20 at trailer. LA sales tax ~10.25% ($2.05), total $22.05
  const order = {
    id: 'pos_1',
    source: 'pos',
    subtotalCents: 2000, // $20.00
    taxCents: 205,       // $2.05 sales tax (remitted to CDTFA)
    totalCents: 2205,    // $22.05
    discountCents: 0,
    tipCents: 0,
    tenders: [{ type: 'CARD' }]
  };

  const fin = calculateOrderFinancials(order);
  assert.equal(fin.channel, 'cards');
  assert.equal(fin.subtotal, 20.00);
  assert.equal(fin.tax, 2.05);
  assert.equal(fin.commission, 0); // No app commission
  // Square standard card fee on $22.05: 2205 * 0.026 + 10 = 57 + 10 = 67 cents ($0.67)
  assert.equal(fin.processingFeeCents, 67);
  // Real Net Made = $20.00 - $0.67 = $19.33
  assert.equal(fin.realNetPayout, 19.33);
});

test('DoorDash Delivery: Qabuli marked up to $23 with $2 coupon', () => {
  // Qabuli is $23 on delivery app. $2 coupon applied.
  // Delivery commission is 30%. Delivery tax is $2.36.
  const order = {
    id: 'dd_delivery_1',
    source: 'doordash',
    fulfillmentType: 'delivery',
    subtotalCents: 2300,  // $23.00
    discountCents: 200,   // $2.00 coupon
    taxCents: 215,        // $2.15 sales tax
    totalCents: 2315,
    tipCents: 0
  };

  const fin = calculateOrderFinancials(order);
  assert.equal(fin.channel, 'doordash');
  assert.equal(fin.fulfillmentType, 'delivery');
  assert.equal(fin.commissionRate, 0.30);
  // 30% of $23.00 subtotal = $6.90
  assert.equal(fin.commission, 6.90);
  // Real Net Made = Subtotal ($23.00) - Coupon ($2.00) - Commission ($6.90) = $14.10
  assert.equal(fin.realNetPayout, 14.10);
});

test('DoorDash Pickup: Qabuli marked up to $23 (Customer Picked Up via App)', () => {
  // For pickup on delivery apps, commission is 6%
  const order = {
    id: 'dd_pickup_1',
    source: 'doordash',
    fulfillmentType: 'pickup',
    subtotalCents: 2300, // $23.00
    discountCents: 0,
    taxCents: 236,
    totalCents: 2536,
    tipCents: 0
  };

  const fin = calculateOrderFinancials(order);
  assert.equal(fin.channel, 'doordash');
  assert.equal(fin.fulfillmentType, 'pickup');
  assert.equal(fin.commissionRate, 0.06);
  // 6% of $23.00 subtotal = $1.38
  assert.equal(fin.commission, 1.38);
  // Real Net Made = Subtotal ($23.00) - Commission ($1.38) = $21.62
  assert.equal(fin.realNetPayout, 21.62);
});

test('Grubhub & Uber Eats: Delivery (30%) vs Pickup (6%)', () => {
  const ghDelivery = calculateOrderFinancials({
    id: 'gh_1',
    source: 'grubhub',
    fulfillmentType: 'delivery',
    subtotalCents: 3000,
    taxCents: 308,
    discountCents: 0
  });
  assert.equal(ghDelivery.channel, 'grubhub');
  assert.equal(ghDelivery.commission, 9.00); // 30% of $30
  assert.equal(ghDelivery.realNetPayout, 21.00);

  const uePickup = calculateOrderFinancials({
    id: 'ue_1',
    source: 'ubereats',
    fulfillmentType: 'pickup',
    subtotalCents: 5000, // $50
    taxCents: 513,
    discountCents: 500  // $5 coupon
  });
  assert.equal(uePickup.channel, 'ubereats');
  assert.equal(uePickup.commission, 3.00); // 6% of $50
  // Real Net = $50 - $5 coupon - $3 commission = $42.00
  assert.equal(uePickup.realNetPayout, 42.00);
});

test('Aggregate today revenue across all 4 channels', () => {
  const orders = [
    // 1. Trailer card: $20 subtotal
    {
      id: 'o1',
      source: 'pos',
      subtotalCents: 2000,
      taxCents: 205,
      totalCents: 2205,
      discountCents: 0,
      tenders: [{ type: 'CARD' }]
    },
    // 2. DoorDash delivery: $23 subtotal, 30% cut
    {
      id: 'o2',
      source: 'doordash',
      fulfillmentType: 'delivery',
      subtotalCents: 2300,
      taxCents: 236,
      totalCents: 2536,
      discountCents: 0
    },
    // 3. DoorDash pickup: $23 subtotal, 6% cut
    {
      id: 'o3',
      source: 'doordash',
      fulfillmentType: 'pickup',
      subtotalCents: 2300,
      taxCents: 236,
      totalCents: 2536,
      discountCents: 0
    },
    // 4. Grubhub delivery: $30 subtotal, 30% cut
    {
      id: 'o4',
      source: 'grubhub',
      fulfillmentType: 'delivery',
      subtotalCents: 3000,
      taxCents: 308,
      totalCents: 3308,
      discountCents: 0
    },
    // 5. Uber Eats pickup: $50 subtotal, 6% cut, $5 coupon
    {
      id: 'o5',
      source: 'ubereats',
      fulfillmentType: 'pickup',
      subtotalCents: 5000,
      taxCents: 513,
      totalCents: 5513,
      discountCents: 500
    }
  ];

  const report = aggregateRevenueBreakdown(orders);
  assert.equal(report.totalOrders, 5);

  // Cards: subtotal $20.00, fee $0.67, net $19.33
  assert.equal(report.channels.cards.orderCount, 1);
  assert.equal(report.channels.cards.realNet, 19.33);

  // DoorDash: 1 delivery ($23 -> $6.90 cut), 1 pickup ($23 -> $1.38 cut)
  // DD total net = ($23 - $6.90) + ($23 - $1.38) = $16.10 + $21.62 = $37.72
  assert.equal(report.channels.doordash.orderCount, 2);
  assert.equal(report.channels.doordash.deliveryOrders, 1);
  assert.equal(report.channels.doordash.pickupOrders, 1);
  assert.equal(report.channels.doordash.commission, 8.28);
  assert.equal(report.channels.doordash.realNet, 37.72);

  // Grubhub: 1 delivery ($30 -> $9.00 cut, net $21.00)
  assert.equal(report.channels.grubhub.realNet, 21.00);

  // Uber Eats: 1 pickup ($50 - $5 coupon - $3 cut = $42.00)
  assert.equal(report.channels.ubereats.realNet, 42.00);

  // Grand real net take-home = 19.33 + 37.72 + 21.00 + 42.00 = 120.05
  assert.equal(report.realNetTakeHome, 120.05);
});

test('aggregateDailySales: Groups orders by day and calculates stats', () => {
  const multiDayOrders = [
    // Day 1: 2026-11-12
    {
      id: 'd1_1',
      date: new Date('2026-11-12T19:00:00-08:00'),
      source: 'pos',
      subtotalCents: 4000,
      taxCents: 380,
      totalCents: 4380,
      tenders: [{ type: 'CARD' }],
      status: 'completed'
    },
    // Day 2: 2026-11-13 (Two orders)
    {
      id: 'd2_1',
      date: new Date('2026-11-13T14:30:00-08:00'),
      source: 'doordash',
      fulfillmentType: 'delivery',
      subtotalCents: 5000,
      taxCents: 475,
      totalCents: 5475,
      status: 'completed'
    },
    {
      id: 'd2_2',
      date: new Date('2026-11-13T20:00:00-08:00'),
      source: 'pos',
      subtotalCents: 6000,
      taxCents: 570,
      totalCents: 6570,
      tenders: [{ type: 'CARD' }],
      status: 'completed'
    },
    // Day 3: 2026-11-14
    {
      id: 'd3_1',
      date: new Date('2026-11-14T18:15:00-08:00'),
      source: 'grubhub',
      fulfillmentType: 'delivery',
      subtotalCents: 3000,
      taxCents: 285,
      totalCents: 3285,
      status: 'completed'
    }
  ];

  const dailyReport = aggregateDailySales(multiDayOrders);
  assert.equal(dailyReport.activeDayCount, 3);
  assert.equal(dailyReport.totalOrders, 4);

  // Day 1: Nov 12 - 1 order, subtotal $40
  const day1 = dailyReport.days.find(d => d.dateKey === '2026-11-12');
  assert.ok(day1);
  assert.equal(day1.orderCount, 1);
  assert.equal(day1.subtotal, 40.00);

  // Day 2: Nov 13 - 2 orders, subtotal $50 + $60 = $110
  const day2 = dailyReport.days.find(d => d.dateKey === '2026-11-13');
  assert.ok(day2);
  assert.equal(day2.orderCount, 2);
  assert.equal(day2.subtotal, 110.00);
  assert.equal(day2.channels.doordash.count, 1);
  assert.equal(day2.channels.cards.count, 1);

  // Best day should be Nov 13 (highest take-home)
  assert.equal(dailyReport.bestDay.dateKey, '2026-11-13');

  // Test date filtering: only Nov 13 to Nov 14
  const filtered = aggregateDailySales(multiDayOrders, { startDate: '2026-11-13', endDate: '2026-11-14' });
  assert.equal(filtered.activeDayCount, 2);
  assert.equal(filtered.days.some(d => d.dateKey === '2026-11-12'), false);
});

test('calculateCdtfaTaxReport: Quarterly filing with AB 147 Marketplace Facilitator deductions', () => {
  const q3Orders = [
    // 1. Direct Trailer Card Sale: $100 food subtotal, 9.5% tax = $9.50. Total $109.50
    {
      id: 'q3_direct_1',
      date: new Date('2026-08-15T15:00:00-08:00'),
      source: 'pos',
      subtotalCents: 10000,
      taxCents: 950,
      totalCents: 10950,
      status: 'completed',
      tenders: [{ type: 'CARD' }]
    },
    // 2. Direct Cash Sale: $50 food subtotal, 9.5% tax = $4.75. Total $54.75
    {
      id: 'q3_direct_2',
      date: new Date('2026-08-20T17:00:00-08:00'),
      source: 'pos',
      subtotalCents: 5000,
      taxCents: 475,
      totalCents: 5475,
      status: 'completed',
      tenders: [{ type: 'CASH' }]
    },
    // 3. DoorDash Marketplace Sale: $200 food subtotal, tax $19.00. Total $219.00
    // Under AB 147, DoorDash remits the tax directly to CDTFA!
    {
      id: 'q3_dd_1',
      date: new Date('2026-09-10T19:00:00-08:00'),
      source: 'doordash',
      fulfillmentType: 'delivery',
      subtotalCents: 20000,
      taxCents: 1900,
      totalCents: 21900,
      status: 'completed'
    },
    // 4. Grubhub Marketplace Sale: $100 food subtotal, tax $9.50. Total $109.50
    {
      id: 'q3_gh_1',
      date: new Date('2026-09-12T18:00:00-08:00'),
      source: 'grubhub',
      fulfillmentType: 'delivery',
      subtotalCents: 10000,
      taxCents: 950,
      totalCents: 10950,
      status: 'completed'
    },
    // 5. Order outside Q3 (Oct 5 = Q4) -> MUST BE EXCLUDED from Q3 return
    {
      id: 'q4_order',
      date: new Date('2026-10-05T18:00:00-08:00'),
      source: 'pos',
      subtotalCents: 10000,
      taxCents: 950,
      totalCents: 10950,
      status: 'completed'
    }
  ];

  const report = calculateCdtfaTaxReport(q3Orders, {
    periodType: 'quarterly',
    year: 2026,
    quarter: 'Q3',
    prepayments: 10.00 // $10 advance prepayment
  });

  // Verify Period Details
  assert.equal(report.periodLabel, 'Quarter 3 (Jul 1 – Sep 30, 2026)');
  assert.equal(report.dueDateLabel, 'October 31, 2026');
  assert.equal(report.totalOrders, 4); // Excludes Q4 order
  assert.equal(report.directOrderCount, 2);
  assert.equal(report.marketplaceOrderCount, 2);

  // Line 1: Total Gross Receipts = $109.50 + $54.75 + $219.00 + $109.50 = $492.75
  assert.equal(report.line1_grossSales, 492.75);

  // Line 2: Marketplace Facilitator Deductions (DoorDash $219 + Grubhub $109.50 = $328.50)
  assert.equal(report.line2_marketplaceDeductions, 328.50);

  // Line 4: Taxable Transactions (Direct Food Sales = $100 + $50 = $150.00)
  assert.equal(report.line4_taxableSales, 150.00);

  // Line 5: State & County Base Tax @ 7.25% of $150.00 = $10.88
  assert.equal(report.line5_stateLocalTax, 10.88);

  // Line 6: Los Angeles District Taxes @ 2.25% of $150.00 = $3.38
  assert.equal(report.line6_districtTax, 3.38);

  // Line 7: Combined Sales Tax Liability @ 9.50% of $150.00 = $14.25
  assert.equal(report.line7_totalTaxLiability, 14.25);

  // Line 8: Prepayments ($10.00)
  assert.equal(report.line8_prepayments, 10.00);

  // Line 9: Remaining Net Tax Due to CDTFA ($14.25 - $10.00 = $4.25)
  assert.equal(report.line9_remainingTaxDue, 4.25);

  // Printable Voucher HTML Generation
  const voucherHtml = generateCdtfaPrintableVoucher(report);
  assert.ok(voucherHtml.includes('Bigi Awasaana'));
  assert.ok(voucherHtml.includes('18411 Victory Blvd, Reseda, CA 91335'));
  assert.ok(voucherHtml.includes('CDTFA-401-A'));
  assert.ok(voucherHtml.includes('$492.75'));
  assert.ok(voucherHtml.includes('$4.25'));
});

test('calculateCdtfaTaxReport: Monthly and Yearly periods', () => {
  const orders = [
    {
      id: 'nov_1',
      date: new Date('2026-11-10T12:00:00-08:00'),
      source: 'pos',
      subtotalCents: 20000,
      taxCents: 1900,
      totalCents: 21900,
      status: 'completed'
    }
  ];

  // Monthly: November 2026
  const monthly = calculateCdtfaTaxReport(orders, { periodType: 'monthly', year: 2026, month: 11 });
  assert.equal(monthly.periodLabel, 'November 2026');
  assert.equal(monthly.dueDateLabel, 'December 31, 2026');
  assert.equal(monthly.line4_taxableSales, 200.00);
  assert.equal(monthly.line7_totalTaxLiability, 19.00);

  // Yearly: 2026
  const yearly = calculateCdtfaTaxReport(orders, { periodType: 'yearly', year: 2026 });
  assert.equal(yearly.periodLabel, 'Annual Full Year 2026');
  assert.equal(yearly.dueDateLabel, 'January 31, 2027');
  assert.equal(yearly.line4_taxableSales, 200.00);
  assert.equal(yearly.line7_totalTaxLiability, 19.00);
});

