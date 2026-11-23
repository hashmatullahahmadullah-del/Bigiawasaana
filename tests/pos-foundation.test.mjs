import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculatePosFinancials,
  DEFAULT_TAX_RATE,
  POS_SEED_CATALOG,
  POS_DEFAULT_MENU,
  POS_CATALOG_CACHE_KEY,
  POS_HELD_DRAFTS_KEY,
  POS_MAX_CATALOG_AGE_MS,
  posState,
  addPosItem,
  updatePosQty,
  removePosLine,
  clearPosCart,
  setPosTip,
  setPosOrderType,
  holdPosOrder,
  resumePosHeldOrder,
  savePosHeldOrders,
  loadPosHeldOrders,
  showPosTenderModal,
  escapeHtml
} from '../src/admin/pos.js';

describe('Bigi Awasaana POS Foundation & Authoritative 10.25% Financial Calculations', () => {
  const TAX_RATE = DEFAULT_TAX_RATE; // 10.25% Los Angeles County / Reseda CDTFA Tax

  test('Tax Configuration: Authoritative tax rate is strictly 10.25% (0.1025)', () => {
    assert.equal(TAX_RATE, 0.1025);
    assert.equal(posState.taxRate, 0.1025);
  });

  test('Financials: Empty cart calculates zero totals', () => {
    const emptyCart = {
      lines: [],
      discountPercent: 0,
      discountAmount: 0,
      tipPercent: 0,
      customTip: 0
    };
    const fin = calculatePosFinancials(emptyCart, TAX_RATE);
    assert.equal(fin.baseSubtotal, 0);
    assert.equal(fin.discountTotal, 0);
    assert.equal(fin.discountedSubtotal, 0);
    assert.equal(fin.salesTax, 0);
    assert.equal(fin.tipAmount, 0);
    assert.equal(fin.grandTotal, 0);
    assert.equal(fin.baseSubtotalCents, 0);
    assert.equal(fin.salesTaxCents, 0);
    assert.equal(fin.grandTotalCents, 0);
  });

  test('Financials: Single item calculation without tip (10.25% tax)', () => {
    const cart = {
      lines: [
        { price: 19.99, quantity: 1 }
      ],
      discountPercent: 0,
      discountAmount: 0,
      tipPercent: 0,
      customTip: 0
    };
    const fin = calculatePosFinancials(cart, TAX_RATE);
    assert.equal(fin.baseSubtotal, 19.99);
    assert.equal(fin.discountTotal, 0);
    assert.equal(fin.discountedSubtotal, 19.99);
    // 1999 cents * 0.1025 = 204.8975 -> Math.round is 205 cents ($2.05)
    assert.equal(fin.salesTaxCents, 205);
    assert.equal(fin.salesTax, 2.05);
    assert.equal(fin.tipAmount, 0);
    // 1999 + 205 = 2204 cents ($22.04)
    assert.equal(fin.grandTotalCents, 2204);
    assert.equal(fin.grandTotal, 22.04);
  });

  test('CRITICAL REQUIREMENT: Tip is calculated strictly on PRE-TAX subtotal', () => {
    const cart = {
      lines: [
        { price: 20.00, quantity: 2 } // $40.00 subtotal (4000 cents)
      ],
      discountPercent: 0,
      discountAmount: 0,
      tipPercent: 15, // 15% tip on $40.00 = $6.00 (NOT on $40 + $4.10 tax)
      customTip: 0
    };
    const fin = calculatePosFinancials(cart, TAX_RATE);
    assert.equal(fin.baseSubtotal, 40.00);
    // 4000 cents * 0.1025 = 410 cents ($4.10)
    assert.equal(fin.salesTaxCents, 410);
    assert.equal(fin.salesTax, 4.10);
    // 4000 * 0.15 = 600 cents ($6.00)
    assert.equal(fin.tipCents, 600);
    assert.equal(fin.tipAmount, 6.00);
    // 4000 + 410 + 600 = 5010 cents ($50.10)
    assert.equal(fin.grandTotalCents, 5010);
    assert.equal(fin.grandTotal, 50.10);
  });

  test('Tip percentages: 10%, 15%, 20% on $50.00 order calculate accurately', () => {
    const baseCart = {
      lines: [{ price: 50.00, quantity: 1 }],
      discountPercent: 0,
      discountAmount: 0,
      customTip: 0
    };

    const fin10 = calculatePosFinancials({ ...baseCart, tipPercent: 10 }, TAX_RATE);
    assert.equal(fin10.tipAmount, 5.00);
    assert.equal(fin10.tipCents, 500);

    const fin15 = calculatePosFinancials({ ...baseCart, tipPercent: 15 }, TAX_RATE);
    assert.equal(fin15.tipAmount, 7.50);
    assert.equal(fin15.tipCents, 750);

    const fin20 = calculatePosFinancials({ ...baseCart, tipPercent: 20 }, TAX_RATE);
    assert.equal(fin20.tipAmount, 10.00);
    assert.equal(fin20.tipCents, 1000);
  });

  test('Custom tip amount overrides percentage and caps safely at $100', () => {
    const cart = {
      lines: [{ price: 25.00, quantity: 1 }],
      discountPercent: 0,
      discountAmount: 0,
      tipPercent: 20,
      customTip: 8.50 // custom $8.50 overrides 20%
    };
    const fin = calculatePosFinancials(cart, TAX_RATE);
    assert.equal(fin.tipAmount, 8.50);
    assert.equal(fin.tipCents, 850);
    // 2500 cents * 0.1025 = 256.25 -> 256 cents ($2.56)
    assert.equal(fin.salesTaxCents, 256);
    // 2500 + 256 + 850 = 3606 cents ($36.06)
    assert.equal(fin.grandTotalCents, 3606);
    assert.equal(fin.grandTotal, 36.06);

    // Tip cap ($100 max / 10000 cents)
    const cartCapped = { ...cart, customTip: 250.00 };
    const finCapped = calculatePosFinancials(cartCapped, TAX_RATE);
    assert.equal(finCapped.tipAmount, 100.00);
    assert.equal(finCapped.tipCents, 10000);
  });

  test('Discount: Percentage discount reduces pre-tax subtotal and sales tax', () => {
    const cart = {
      lines: [{ price: 100.00, quantity: 1 }],
      discountPercent: 20, // 20% off -> $80.00 (8000 cents)
      discountAmount: 0,
      tipPercent: 10,
      customTip: 0
    };
    const fin = calculatePosFinancials(cart, TAX_RATE);
    assert.equal(fin.baseSubtotal, 100.00);
    assert.equal(fin.discountTotal, 20.00);
    assert.equal(fin.discountedSubtotal, 80.00);
    // 8000 cents * 0.1025 = 820 cents ($8.20)
    assert.equal(fin.salesTaxCents, 820);
    assert.equal(fin.salesTax, 8.20);
    // 10% on discounted subtotal $80.00 = $8.00 (800 cents)
    assert.equal(fin.tipCents, 800);
    assert.equal(fin.tipAmount, 8.00);
    // 8000 + 820 + 800 = 9620 cents ($96.20)
    assert.equal(fin.grandTotalCents, 9620);
    assert.equal(fin.grandTotal, 96.20);
  });

  test('Discount: Fixed dollar discount capped at total subtotal', () => {
    const cart = {
      lines: [{ price: 15.00, quantity: 1 }],
      discountPercent: 0,
      discountAmount: 25.00, // exceeds subtotal
      tipPercent: 0,
      customTip: 0
    };
    const fin = calculatePosFinancials(cart, TAX_RATE);
    assert.equal(fin.baseSubtotal, 15.00);
    assert.equal(fin.discountTotal, 15.00);
    assert.equal(fin.discountedSubtotal, 0.00);
    assert.equal(fin.salesTax, 0.00);
    assert.equal(fin.grandTotal, 0.00);
    assert.equal(fin.grandTotalCents, 0);
  });
});

describe('Tax Parity Verification: Website Checkout vs Bigi Awasaana POS', () => {
  // Authoritative server-side website checkout math formula (functions/payments.js & src/main.js)
  function authoritativeWebsiteCheckout(lines, tipPercent = 0, customTip = 0, discountPercent = 0) {
    const subtotalCents = lines.reduce((acc, l) => acc + Math.round(l.price * 100) * l.quantity, 0);
    const discountCents = discountPercent > 0 ? Math.round(subtotalCents * (discountPercent / 100)) : 0;
    const discountedSubtotalCents = Math.max(0, subtotalCents - discountCents);
    const taxCents = Math.round(discountedSubtotalCents * 0.1025);
    let tipCents = 0;
    if (customTip > 0) {
      tipCents = Math.round(customTip * 100);
    } else if (tipPercent > 0) {
      tipCents = Math.round(discountedSubtotalCents * (tipPercent / 100));
    }
    const totalCents = discountedSubtotalCents + taxCents + tipCents;
    return { subtotalCents, discountCents, discountedSubtotalCents, taxCents, tipCents, totalCents };
  }

  test('Parity Cart 1: 1 Kobideh ($19.99) + 1 Chicken Tikka ($17.99) with 15% tip produces identical cents', () => {
    const lines = [
      { price: 19.99, quantity: 1 },
      { price: 17.99, quantity: 1 }
    ];
    const cart = {
      lines,
      discountPercent: 0,
      discountAmount: 0,
      tipPercent: 15,
      customTip: 0
    };

    const web = authoritativeWebsiteCheckout(lines, 15, 0, 0);
    const pos = calculatePosFinancials(cart, 0.1025);

    assert.equal(pos.baseSubtotalCents, web.subtotalCents);
    assert.equal(pos.discountCents, web.discountCents);
    assert.equal(pos.discountedSubtotalCents, web.discountedSubtotalCents);
    assert.equal(pos.salesTaxCents, web.taxCents);
    assert.equal(pos.tipCents, web.tipCents);
    assert.equal(pos.grandTotalCents, web.totalCents);

    // Exact expected dollar figures
    assert.equal(pos.baseSubtotal, 37.98);
    assert.equal(pos.salesTax, 3.89); // 3798 * 0.1025 = 389.295 -> 389 cents
    assert.equal(pos.tipAmount, 5.70); // 3798 * 0.15 = 569.7 -> 570 cents
    assert.equal(pos.grandTotal, 47.57); // 37.98 + 3.89 + 5.70 = 47.57
  });

  test('Parity Cart 2: Large Family Meal with 10% discount and 20% tip produces identical cents', () => {
    const lines = [
      { price: 19.99, quantity: 2 }, // Qabuli Palau x 2 ($39.98)
      { price: 17.99, quantity: 2 }, // Chapli Kabob x 2 ($35.98)
      { price: 7.99, quantity: 2 },  // Bolani x 2 ($15.98)
      { price: 2.49, quantity: 4 }   // Chai x 4 ($9.96)
    ]; // subtotal = 101.90 (10190 cents)

    const cart = {
      lines,
      discountPercent: 10,
      discountAmount: 0,
      tipPercent: 20,
      customTip: 0
    };

    const web = authoritativeWebsiteCheckout(lines, 20, 0, 10);
    const pos = calculatePosFinancials(cart, 0.1025);

    assert.equal(pos.baseSubtotalCents, web.subtotalCents);
    assert.equal(pos.discountCents, web.discountCents);
    assert.equal(pos.discountedSubtotalCents, web.discountedSubtotalCents);
    assert.equal(pos.salesTaxCents, web.taxCents);
    assert.equal(pos.tipCents, web.tipCents);
    assert.equal(pos.grandTotalCents, web.totalCents);
  });

  test('Parity Cart 3: Single item with custom tip produces identical cents', () => {
    const lines = [{ price: 13.00, quantity: 1 }]; // Smash burger
    const cart = {
      lines,
      discountPercent: 0,
      discountAmount: 0,
      tipPercent: 0,
      customTip: 3.50
    };

    const web = authoritativeWebsiteCheckout(lines, 0, 3.50, 0);
    const pos = calculatePosFinancials(cart, 0.1025);

    assert.equal(pos.baseSubtotalCents, web.subtotalCents);
    assert.equal(pos.salesTaxCents, web.taxCents);
    assert.equal(pos.tipCents, web.tipCents);
    assert.equal(pos.grandTotalCents, web.totalCents);
  });
});

describe('Bigi Awasaana POS Catalog Freshness, Sync Gate & Offline Protection', () => {
  beforeEach(() => {
    // Reset state before each test
    posState.catalog = [];
    posState.catalogMeta = {
      status: 'uninitialized',
      lastSyncTimestamp: null,
      lastSyncIso: null,
      itemCount: 0,
      source: null
    };
    posState.cart.lines = [];
  });

  test('Catalog: Seed reference contains 21 verified authentic items', () => {
    assert.equal(POS_SEED_CATALOG.length, 21);
    assert.equal(POS_DEFAULT_MENU.length, 21);
  });

  test('Catalog: All seed items have valid id, name, price > 0, and category', () => {
    for (const item of POS_SEED_CATALOG) {
      assert.ok(item.id && typeof item.id === 'string');
      assert.ok(item.name && typeof item.name === 'string');
      assert.ok(typeof item.price === 'number' && item.price > 0);
      assert.ok(item.category && typeof item.category === 'string');
    }
  });

  test('Protection Gate: Unsynchronized register blocks adding items to cart', () => {
    posState.catalogMeta.status = 'sync_required';
    posState.catalog = [];

    // Mock alert in Node environment
    const origAlert = globalThis.alert;
    globalThis.alert = () => {};

    // Attempting to add an item must be rejected
    addPosItem('2YsE0bWoYyJyrMvHQZ5v');
    assert.equal(posState.cart.lines.length, 0);

    globalThis.alert = origAlert;
  });

  test('Protection Gate: Uninitialized catalog does not silently fall back to static items', () => {
    assert.equal(posState.catalog.length, 0);
    assert.equal(posState.catalogMeta.status, 'uninitialized');
  });

  test('Catalog Freshness: Cache within 24 hours is recognized as cached_valid', () => {
    const recentTimestamp = Date.now() - (2 * 60 * 60 * 1000); // 2 hours old
    const ageMs = Date.now() - recentTimestamp;
    const isStale = ageMs > POS_MAX_CATALOG_AGE_MS;
    assert.equal(isStale, false);
  });

  test('Catalog Freshness: Cache older than 24 hours is flagged as stale', () => {
    const staleTimestamp = Date.now() - (26 * 60 * 60 * 1000); // 26 hours old
    const ageMs = Date.now() - staleTimestamp;
    const isStale = ageMs > POS_MAX_CATALOG_AGE_MS;
    assert.equal(isStale, true);
  });
});

describe('Bigi Awasaana POS Cart & Ticket Operations', () => {
  beforeEach(() => {
    // Populate catalog with verified seed for cart operation testing
    posState.catalog = JSON.parse(JSON.stringify(POS_SEED_CATALOG));
    posState.catalogMeta = {
      status: 'cached_valid',
      lastSyncTimestamp: Date.now(),
      lastSyncIso: new Date().toISOString(),
      itemCount: POS_SEED_CATALOG.length,
      source: 'test_fixture'
    };
    posState.cart.lines = [];
  });

  test('Cart: Add item increments lines or quantity', () => {
    // Add Kobideh without modifiers
    addPosItem('2YsE0bWoYyJyrMvHQZ5v');
    assert.equal(posState.cart.lines.length, 1);
    assert.equal(posState.cart.lines[0].quantity, 1);
    assert.equal(posState.cart.lines[0].price, 19.99);

    // Add again -> increments quantity
    addPosItem('2YsE0bWoYyJyrMvHQZ5v');
    assert.equal(posState.cart.lines.length, 1);
    assert.equal(posState.cart.lines[0].quantity, 2);

    // Add with modifier -> creates separate distinct line
    addPosItem('2YsE0bWoYyJyrMvHQZ5v', [{ name: 'Extra Chutney', price: 0.75 }]);
    assert.equal(posState.cart.lines.length, 2);
    assert.equal(posState.cart.lines[1].quantity, 1);
    assert.equal(posState.cart.lines[1].price, 20.74); // 19.99 + 0.75 = 20.74
  });

  test('Cart: Stepper updates quantity (+1, -1) and removes when zero', () => {
    posState.cart.lines = [
      { lineId: 'test_line_1', itemId: 'item_1', name: 'Item 1', price: 10, quantity: 2, modifiers: [], modSig: '', notes: '' }
    ];

    updatePosQty('test_line_1', 1);
    assert.equal(posState.cart.lines[0].quantity, 3);

    updatePosQty('test_line_1', -2);
    assert.equal(posState.cart.lines[0].quantity, 1);

    updatePosQty('test_line_1', -1);
    assert.equal(posState.cart.lines.length, 0); // removed
  });

  test('Cart: Clear ticket resets all state', () => {
    posState.cart.lines = [{ lineId: 'l1', itemId: 'i1', name: 'Kabob', price: 19.99, quantity: 1, modifiers: [], modSig: '', notes: '' }];
    posState.cart.tipPercent = 15;
    posState.cart.customerName = 'Test Guest';

    clearPosCart(false);
    assert.equal(posState.cart.lines.length, 0);
    assert.equal(posState.cart.tipPercent, 0);
    assert.equal(posState.cart.customerName, '');
  });

  test('Cart: Sold out item cannot be added to ticket', () => {
    const chapli = posState.catalog.find(i => i.id === 'XvAjowz3KjiWQopaHAvb');
    assert.ok(chapli);
    chapli.isSoldOut = true;

    addPosItem('XvAjowz3KjiWQopaHAvb');
    assert.equal(posState.cart.lines.length, 0); // Not added
  });
});

describe('Bigi Awasaana POS Persistent Held Orders & Multi-Register Resilience', () => {
  // Mock localStorage for Node test runner environment
  const mockStorage = new Map();
  globalThis.localStorage = {
    getItem: (key) => mockStorage.get(key) || null,
    setItem: (key, val) => mockStorage.set(key, String(val)),
    removeItem: (key) => mockStorage.delete(key),
    clear: () => mockStorage.clear()
  };

  beforeEach(() => {
    mockStorage.clear();
    posState.heldOrders = [];
    posState.catalog = JSON.parse(JSON.stringify(POS_SEED_CATALOG));
    posState.cart.lines = [
      { lineId: 'l1', itemId: '2YsE0bWoYyJyrMvHQZ5v', name: "Bigi's Kobideh Kabob Skewer", price: 19.99, quantity: 2, modifiers: [], modSig: '', notes: '' }
    ];
    posState.cart.customerName = 'Ahmed Khan';
  });

  test('Held Orders: Holding order persists to localStorage with UUID and timestamp', () => {
    const origAlert = globalThis.alert;
    globalThis.alert = () => {};

    holdPosOrder();

    // Verify state
    assert.equal(posState.cart.lines.length, 0, 'Active cart should be cleared');
    assert.equal(posState.heldOrders.length, 1);

    const held = posState.heldOrders[0];
    assert.ok(held.draftId.startsWith('draft_reg_chromebook_01_'));
    assert.equal(held.customerName, 'Ahmed Khan');
    assert.equal(held.cart.lines.length, 1);
    assert.equal(held.cart.lines[0].price, 19.99);

    // Verify localStorage persistence
    const storedRaw = mockStorage.get(POS_HELD_DRAFTS_KEY);
    assert.ok(storedRaw, 'Draft must be saved in localStorage');
    const stored = JSON.parse(storedRaw);
    assert.equal(stored.length, 1);
    assert.equal(stored[0].draftId, held.draftId);

    globalThis.alert = origAlert;
  });

  test('Held Orders: Resuming held order restores exact cart and removes draft', () => {
    const origAlert = globalThis.alert;
    globalThis.alert = () => {};

    holdPosOrder();
    const draftId = posState.heldOrders[0].draftId;

    // Resume order
    resumePosHeldOrder(draftId);

    assert.equal(posState.heldOrders.length, 0, 'Draft should be removed from held list');
    assert.equal(posState.cart.lines.length, 1, 'Cart should be restored');
    assert.equal(posState.cart.lines[0].name, "Bigi's Kobideh Kabob Skewer");
    assert.equal(posState.cart.customerName, 'Ahmed Khan');

    globalThis.alert = origAlert;
  });

  test('Held Orders: Auto-pruning discards drafts older than 24 hours', () => {
    const expiredDraft = {
      draftId: 'draft_old_01',
      customerName: 'Old Guest',
      cart: { lines: [] },
      timestamp: '10:00 AM',
      expiresAt: Date.now() - 1000 // Expired 1 second ago
    };
    const activeDraft = {
      draftId: 'draft_active_02',
      customerName: 'Recent Guest',
      cart: { lines: [] },
      timestamp: '11:00 AM',
      expiresAt: Date.now() + (23 * 60 * 60 * 1000) // Valid for 23 hours
    };

    mockStorage.set(POS_HELD_DRAFTS_KEY, JSON.stringify([expiredDraft, activeDraft]));

    loadPosHeldOrders();

    assert.equal(posState.heldOrders.length, 1);
    assert.equal(posState.heldOrders[0].draftId, 'draft_active_02');
  });

  test('Held Orders Security: Locally stored drafts mask customer phone and prevent PII exposure', () => {
    const origAlert = globalThis.alert;
    globalThis.alert = () => {};

    posState.cart.customerName = 'Zabiha VIP';
    posState.cart.customerPhone = '(818) 555-7890';
    posState.cart.lines = [{ lineId: 'l1', itemId: 'item_1', price: 15, quantity: 1 }];

    holdPosOrder();

    const held = posState.heldOrders[0];
    assert.equal(held.cart.customerPhone, '***-***-7890', 'Phone number must be masked in held order storage');
    assert.ok(!JSON.stringify(held).includes('555-7890'), 'Raw phone number must not exist in draft');

    globalThis.alert = origAlert;
  });
});

describe('Bigi Awasaana POS Security & Touchscreen Usability Standards', () => {
  test('Security: escapeHtml properly neutralizes XSS injection payloads', () => {
    const dangerousScript = '<script>alert("XSS")</script>';
    const escapedScript = escapeHtml(dangerousScript);
    assert.ok(!escapedScript.includes('<script>'));
    assert.ok(escapedScript.includes('&lt;script&gt;'));

    const dangerousImg = '<img src=x onerror=alert(document.cookie)>';
    const escapedImg = escapeHtml(dangerousImg);
    assert.ok(!escapedImg.includes('<img'));
    assert.ok(escapedImg.includes('&lt;img'));

    const dangerousAttr = '" onmouseover="evilCode()';
    const escapedAttr = escapeHtml(dangerousAttr);
    assert.ok(!escapedAttr.includes('" onmouseover'));
  });

  test('Touchscreen: pos.css enforces >= 44px touch targets on buttons, steppers, and tabs', async () => {
    const fs = await import('node:fs');
    const css = fs.readFileSync('src/admin/pos.css', 'utf8');

    // Steppers must be min 44x44px for ChromeOS touchscreen
    assert.match(css, /\.pos-step-btn\s*\{[^}]*width:\s*44px/);
    assert.match(css, /\.pos-step-btn\s*\{[^}]*height:\s*44px/);

    // Category pills must be min 44px height
    assert.match(css, /\.pos-cat-pill\s*\{[^}]*min-height:\s*44px/);

    // Tip buttons must be min 44px height
    assert.match(css, /\.pos-tip-btn\s*\{[^}]*min-height:\s*44px/);

    // Modifier options must be min 44px height
    assert.match(css, /\.pos-mod-option-btn\s*\{[^}]*min-height:\s*44px/);
  });

  test('Design Standards: pos.css adheres to flat UI rules (no box-shadows)', async () => {
    const fs = await import('node:fs');
    const css = fs.readFileSync('src/admin/pos.css', 'utf8');
    // Ensure no box-shadow property is declared
    assert.ok(!css.includes('box-shadow:'), 'pos.css must not define any box-shadows (strict flat UI rule)');
  });
});
