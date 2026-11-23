import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizePhone,
  formatPhoneNumber,
  isAnonymousCustomer,
  extractCardDetails,
  calculateTier,
  processCustomersAndOrders,
  filterAndSortCustomers
} from '../src/admin/customers-engine.js';

test('Customers CRM Engine Tests', async (t) => {
  await t.test('normalizes and formats phone numbers correctly', () => {
    assert.strictEqual(normalizePhone('818-555-0199'), '18185550199');
    assert.strictEqual(normalizePhone('(818) 555-0199'), '18185550199');
    assert.strictEqual(normalizePhone('+1 (818) 555-0199'), '18185550199');
    assert.strictEqual(normalizePhone('18185550199'), '18185550199');
    assert.strictEqual(normalizePhone('123'), '');
    assert.strictEqual(normalizePhone(null), '');
    assert.strictEqual(normalizePhone('Unknown'), '');

    assert.strictEqual(formatPhoneNumber('18185550199'), '(818) 555-0199');
    assert.strictEqual(formatPhoneNumber('8185550199'), '(818) 555-0199');
  });

  await t.test('detects anonymous customer inputs and missing phones', () => {
    assert.strictEqual(isAnonymousCustomer('', 'Guest'), true);
    assert.strictEqual(isAnonymousCustomer('Unknown', 'Unknown'), true);
    assert.strictEqual(isAnonymousCustomer('None', 'Walk-in'), true);
    assert.strictEqual(isAnonymousCustomer('8185550199', 'Ahmad Khan'), false);
  });

  await t.test('extracts card details from orders and tenders', () => {
    const orderWithProps = {
      cardBrand: 'Visa',
      cardLast4: '4242'
    };
    const card1 = extractCardDetails(orderWithProps);
    assert.strictEqual(card1.hasCard, true);
    assert.strictEqual(card1.brand, 'VISA');
    assert.strictEqual(card1.last4, '4242');
    assert.strictEqual(card1.cardLabel, 'VISA •••• 4242');

    const orderWithTenders = {
      tenders: [
        {
          type: 'CARD',
          cardDetails: {
            card: {
              cardBrand: 'Mastercard',
              last4: '9988'
            }
          }
        }
      ]
    };
    const card2 = extractCardDetails(orderWithTenders);
    assert.strictEqual(card2.hasCard, true);
    assert.strictEqual(card2.brand, 'MASTERCARD');
    assert.strictEqual(card2.last4, '9988');
    assert.strictEqual(card2.cardLabel, 'MASTERCARD •••• 9988');
  });

  await t.test('calculates loyalty tiers based on spend thresholds', () => {
    const tiers = { silver: 100, gold: 300 };
    assert.strictEqual(calculateTier(50, tiers), 'Bronze');
    assert.strictEqual(calculateTier(100, tiers), 'Silver');
    assert.strictEqual(calculateTier(250, tiers), 'Silver');
    assert.strictEqual(calculateTier(300, tiers), 'Gold');
    assert.strictEqual(calculateTier(550, tiers), 'Gold');
  });

  await t.test('CRITICAL FIX: Segregates 891 anonymous tap-ins from registered VIPs', () => {
    // Simulate real customer orders
    const orders = [
      {
        id: 'ord_vip_1',
        customerPhone: '818-555-0101',
        customerName: 'Ahmad Khan',
        total: 120.00,
        status: 'completed',
        date: new Date('2026-11-10')
      },
      {
        id: 'ord_vip_2',
        customerPhone: '818-555-0101',
        customerName: 'Ahmad Khan',
        total: 210.00,
        status: 'completed',
        date: new Date('2026-11-14')
      },
      {
        id: 'ord_vip_3',
        customerPhone: '818-555-0202',
        customerName: 'Zalmay Wardak',
        total: 45.00,
        status: 'completed',
        date: new Date('2026-11-12')
      }
    ];

    // Simulate 891 anonymous food trailer tap-in orders (no phone number)
    // 50 of them are from a repeat customer using Visa 4242
    for (let i = 0; i < 50; i++) {
      orders.push({
        id: `ord_tap_repeat_${i}`,
        customerPhone: '',
        customerName: 'Guest',
        cardBrand: 'Visa',
        cardLast4: '4242',
        total: 25.00,
        status: 'completed',
        date: new Date('2026-11-13')
      });
    }

    // Remaining 841 anonymous orders (mix of card taps and cash)
    for (let i = 0; i < 841; i++) {
      orders.push({
        id: `ord_tap_anon_${i}`,
        customerPhone: null,
        customerName: 'Walk-in',
        cardBrand: i % 2 === 0 ? 'Mastercard' : '',
        cardLast4: i % 2 === 0 ? String(1000 + (i % 20)) : '',
        total: 28.09,
        status: 'completed',
        date: new Date('2026-11-13')
      });
    }

    const {
      registeredCustomers,
      cardTapCustomers,
      guestTapSummary,
      pulseMetrics
    } = processCustomersAndOrders({ orders });

    // 1. Registered VIPs must NOT contain 'Unknown' or 'Guest'
    assert.strictEqual(registeredCustomers.length, 2);
    assert.strictEqual(registeredCustomers.some(c => c.name === 'Guest' || c.phone === 'Unknown'), false);

    // Ahmad Khan: 2 orders, $330 spent => Gold Tier
    const ahmad = registeredCustomers.find(c => c.phone === '18185550101');
    assert.ok(ahmad);
    assert.strictEqual(ahmad.name, 'Ahmad Khan');
    assert.strictEqual(ahmad.totalOrders, 2);
    assert.strictEqual(ahmad.totalSpent, 330);
    assert.strictEqual(ahmad.tier, 'Gold');

    // Zalmay Wardak: 1 order, $45 spent => Bronze Tier
    const zalmay = registeredCustomers.find(c => c.phone === '18185550202');
    assert.ok(zalmay);
    assert.strictEqual(zalmay.totalSpent, 45);
    assert.strictEqual(zalmay.tier, 'Bronze');

    // 2. Card Tap Regulars has grouped the repeat Visa 4242
    const repeatVisa = cardTapCustomers.find(c => c.cardKey === 'card_VISA_4242');
    assert.ok(repeatVisa);
    assert.strictEqual(repeatVisa.totalOrders, 50);
    assert.strictEqual(repeatVisa.totalSpent, 1250);

    // 3. Pulse Metrics and Guest Tap Summary accurately capture the 891 walk-in orders
    assert.strictEqual(pulseMetrics.walkInOrdersCount, 891);
    assert.strictEqual(guestTapSummary.totalOrders, 891);
    assert.ok(guestTapSummary.totalSpent > 24000);
    assert.strictEqual(pulseMetrics.totalVipCount, 2);
    assert.strictEqual(pulseMetrics.goldCount, 1);
    assert.strictEqual(pulseMetrics.bronzeCount, 1);
  });

  await t.test('filters and sorts customer lists accurately', () => {
    const list = [
      { name: 'Zalmay Khan', phone: '18185550101', tier: 'Bronze', totalSpent: 45, loyaltyPoints: 45, totalOrders: 1 },
      { name: 'Ahmad Wardak', phone: '18185550202', tier: 'Gold', totalSpent: 500, loyaltyPoints: 500, totalOrders: 12 },
      { name: 'Farhad Reseda', phone: '18185550303', tier: 'Silver', totalSpent: 180, loyaltyPoints: 180, totalOrders: 4 }
    ];

    // Filter by search term
    const searchResult = filterAndSortCustomers(list, { term: 'Ahmad' });
    assert.strictEqual(searchResult.length, 1);
    assert.strictEqual(searchResult[0].name, 'Ahmad Wardak');

    // Filter by tier
    const goldOnly = filterAndSortCustomers(list, { tier: 'Gold' });
    assert.strictEqual(goldOnly.length, 1);
    assert.strictEqual(goldOnly[0].name, 'Ahmad Wardak');

    // Sort by spend desc
    const sorted = filterAndSortCustomers(list, { sortBy: 'spent_desc' });
    assert.strictEqual(sorted[0].name, 'Ahmad Wardak');
    assert.strictEqual(sorted[2].name, 'Zalmay Khan');
  });
});
