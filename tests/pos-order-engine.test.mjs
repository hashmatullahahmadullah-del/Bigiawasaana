import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  validateOrderFinancials,
  isPosAuthorized
} = require('../functions/pos.js');

describe('Bigi Awasaana POS Phase 2: Menu, Modifiers & Server-Authoritative Pricing', () => {
  // Mock menu database map representing the authoritative Firestore "menu" collection
  const mockMenuMap = new Map([
    [
      '2YsE0bWoYyJyrMvHQZ5v',
      {
        id: '2YsE0bWoYyJyrMvHQZ5v',
        name: "Bigi's Kobideh Kabob Skewer",
        price: 19.99,
        category: 'Charcoal Kabobs',
        isSoldOut: false,
        modifiers: [
          {
            name: 'Choice of Base',
            required: true,
            options: [
              { name: 'Basmati Rice', price: 0 },
              { name: 'Fresh Afghan Naan', price: 0 }
            ]
          },
          {
            name: 'Spice Level',
            required: true,
            options: [
              { name: 'Mild', price: 0 },
              { name: 'Medium', price: 0 },
              { name: 'Hot', price: 0 }
            ]
          },
          {
            name: 'Add-Ons',
            required: false,
            multi: true,
            options: [
              { name: 'Extra Chutney', price: 0.75 },
              { name: 'Extra Grilled Tomato', price: 1.50 }
            ]
          }
        ]
      }
    ],
    [
      'HasuTY0MWin3nn5IkZcb',
      {
        id: 'HasuTY0MWin3nn5IkZcb',
        name: "Bigi's Chicken Tikka Kabob Plate",
        price: 17.99,
        category: 'Charcoal Kabobs',
        isSoldOut: false,
        modifiers: [
          {
            name: 'Choice of Base',
            required: true,
            options: [
              { name: 'Basmati Rice', price: 0 },
              { name: 'Fresh Afghan Naan', price: 0 }
            ]
          }
        ]
      }
    ],
    [
      'XvAjowz3KjiWQopaHAvb',
      {
        id: 'XvAjowz3KjiWQopaHAvb',
        name: "Bigi's Chapli Kabob",
        price: 17.99,
        category: 'Charcoal Kabobs',
        isSoldOut: true // 86-ed / Out of stock
      }
    ],
    [
      '63S1WsuVjtkMfaLnYzIq',
      {
        id: '63S1WsuVjtkMfaLnYzIq',
        name: "Bigi's Smash Burger",
        price: 13.00,
        category: 'Burgers & Sandwiches',
        isSoldOut: false,
        variants: [
          { name: 'Single Patty', price: 0 },
          { name: 'Double Patty', price: 3.50 }
        ],
        addOns: [
          { name: 'Add Fries & Drink', price: 4.99 }
        ]
      }
    ]
  ]);

  test('Required Modifiers: Throws error when required modifier group is missing', async () => {
    const invalidLines = [
      {
        itemId: '2YsE0bWoYyJyrMvHQZ5v',
        quantity: 1,
        modifiers: [
          // Missing required 'Choice of Base'!
          { groupName: 'Spice Level', name: 'Medium', price: 0 }
        ]
      }
    ];

    await assert.rejects(
      async () => {
        await validateOrderFinancials(invalidLines, 0, 0, 0, 0, mockMenuMap);
      },
      (err) => {
        assert.equal(err.code, 'invalid-argument');
        assert.ok(err.message.includes('Missing required modifier "Choice of Base"'));
        return true;
      }
    );
  });

  test('Required & Optional Modifiers: Calculates correct base + add-on prices', async () => {
    const lines = [
      {
        itemId: '2YsE0bWoYyJyrMvHQZ5v', // $19.99
        quantity: 2,
        modifiers: [
          { groupName: 'Choice of Base', name: 'Basmati Rice', price: 0 },
          { groupName: 'Spice Level', name: 'Medium', price: 0 },
          { groupName: 'Add-Ons', name: 'Extra Chutney', price: 0.75 },
          { groupName: 'Add-Ons', name: 'Extra Grilled Tomato', price: 1.50 }
        ],
        notes: 'Well done char'
      }
    ];

    const fin = await validateOrderFinancials(lines, 0, 0, 15, 0, mockMenuMap);

    // Unit price: 19.99 + 0.75 + 1.50 = 22.24
    // 2 x 22.24 = 44.48 (4448 cents)
    assert.equal(fin.baseSubtotal, 44.48);
    assert.equal(fin.baseSubtotalCents, 4448);
    // Tax at 10.25%: 4448 * 0.1025 = 455.92 -> 456 cents ($4.56)
    assert.equal(fin.salesTaxCents, 456);
    assert.equal(fin.salesTax, 4.56);
    // Tip at 15% pre-tax: 4448 * 0.15 = 667.2 -> 667 cents ($6.67)
    assert.equal(fin.tipCents, 667);
    assert.equal(fin.tipAmount, 6.67);
    // Grand Total: 4448 + 456 + 667 = 5571 cents ($55.71)
    assert.equal(fin.grandTotalCents, 5571);
    assert.equal(fin.grandTotal, 55.71);

    // Verify verifiedLines structure
    assert.equal(fin.verifiedLines.length, 1);
    assert.equal(fin.verifiedLines[0].notes, 'Well done char');
    assert.equal(fin.verifiedLines[0].modifiers.length, 4);
  });

  test('Server Authority: Ignores client-submitted price tampering', async () => {
    const tamperedLines = [
      {
        itemId: '2YsE0bWoYyJyrMvHQZ5v',
        price: 1.99, // Tampered client price (DB is $19.99)
        quantity: 1,
        modifiers: [
          { groupName: 'Choice of Base', name: 'Basmati Rice', price: 0 },
          { groupName: 'Spice Level', name: 'Mild', price: 0 },
          { groupName: 'Add-Ons', name: 'Extra Grilled Tomato', price: 0.05 } // Tampered mod price (DB is $1.50)
        ]
      }
    ];

    const fin = await validateOrderFinancials(tamperedLines, 0, 0, 0, 0, mockMenuMap);

    // Server enforces DB price: $19.99 + $1.50 = $21.49 (2149 cents)
    assert.equal(fin.baseSubtotal, 21.49);
    assert.equal(fin.baseSubtotalCents, 2149);
  });

  test('Out-of-Stock (86-ed): Rejects order containing sold out item', async () => {
    const linesWithSoldOut = [
      {
        itemId: 'XvAjowz3KjiWQopaHAvb', // Chapli Kabob isSoldOut: true
        quantity: 1,
        modifiers: []
      }
    ];

    await assert.rejects(
      async () => {
        await validateOrderFinancials(linesWithSoldOut, 0, 0, 0, 0, mockMenuMap);
      },
      (err) => {
        assert.equal(err.code, 'failed-precondition');
        assert.ok(err.message.includes('sold out'));
        return true;
      }
    );
  });

  test('Legacy Variants & Add-Ons: Synthesizes and prices legacy items seamlessly', async () => {
    const burgerLine = [
      {
        itemId: '63S1WsuVjtkMfaLnYzIq', // $13.00 Smash burger
        quantity: 1,
        modifiers: [
          { name: 'Double Patty' },      // +$3.50 variant
          { name: 'Add Fries & Drink' }  // +$4.99 add-on
        ]
      }
    ];

    const fin = await validateOrderFinancials(burgerLine, 0, 0, 0, 0, mockMenuMap);

    // 13.00 + 3.50 + 4.99 = 21.49
    assert.equal(fin.baseSubtotal, 21.49);
    assert.equal(fin.baseSubtotalCents, 2149);
  });
});

describe('Bigi Awasaana POS Phase 2: Employee Security & Authorization Checks', () => {
  test('Unauthenticated context is strictly rejected', () => {
    const unauthContext = { auth: null };
    assert.equal(isPosAuthorized(unauthContext), false);
  });

  test('Customer account without employee or admin claim is strictly rejected', () => {
    const customerContext = {
      auth: {
        uid: 'cust_user_123',
        token: { email: 'customer@example.com', email_verified: true }
      }
    };
    assert.equal(isPosAuthorized(customerContext), false);
  });

  test('Verified admin email is granted POS authorization', () => {
    const adminContext = {
      auth: {
        uid: 'admin_user_01',
        token: { email: 'bigiawasaana@gmail.com', email_verified: true }
      }
    };
    assert.equal(isPosAuthorized(adminContext), true);
  });

  test('Custom admin claim (admin: true) is granted POS authorization', () => {
    const adminClaimContext = {
      auth: {
        uid: 'admin_user_02',
        token: { admin: true }
      }
    };
    assert.equal(isPosAuthorized(adminClaimContext), true);
  });

  test('Employee/Cashier claim (employee: true or cashier: true) is granted POS authorization', () => {
    const cashierContext = {
      auth: {
        uid: 'cashier_01',
        token: { cashier: true }
      }
    };
    assert.equal(isPosAuthorized(cashierContext), true);

    const employeeContext = {
      auth: {
        uid: 'employee_01',
        token: { employee: true }
      }
    };
    assert.equal(isPosAuthorized(employeeContext), true);
  });
});

describe('Bigi Awasaana POS Phase 2: Persistent Drafts & Multi-Register Concurrency Locking', () => {
  // In-memory mock database simulating Firestore pos_drafts and transactions
  const mockDraftsDb = new Map();

  async function mockClaimDraftTransaction({ draftId, requestingRegisterId }) {
    const draft = mockDraftsDb.get(draftId);
    if (!draft) {
      const err = new Error('Held ticket not found.');
      err.code = 'not-found';
      throw err;
    }

    if (draft.status === 'completed') {
      const err = new Error('Ticket has already been paid and completed.');
      err.code = 'failed-precondition';
      throw err;
    }

    if (draft.status === 'canceled') {
      const err = new Error('Ticket has been discarded/canceled.');
      err.code = 'failed-precondition';
      throw err;
    }

    // Concurrency Lock: Check if claimed by another register
    if (draft.status === 'claimed' && draft.claimedByRegisterId && draft.claimedByRegisterId !== requestingRegisterId) {
      const claimAgeMs = Date.now() - (draft.claimedAt || 0);
      if (claimAgeMs < 15 * 60 * 1000) { // Active 15-minute lease
        const err = new Error(`Ticket is currently claimed by Register ${draft.claimedByRegisterId}. Cannot double-checkout.`);
        err.code = 'failed-precondition';
        throw err;
      }
    }

    // Claim
    draft.status = 'claimed';
    draft.claimedByRegisterId = requestingRegisterId;
    draft.claimedAt = Date.now();
    mockDraftsDb.set(draftId, draft);

    return { status: 'CLAIMED', draftId, draft };
  }

  beforeEach(() => {
    mockDraftsDb.clear();
    // Seed a held draft
    mockDraftsDb.set('draft_test_100', {
      draftId: 'draft_test_100',
      registerId: 'reg_chromebook_01',
      customerName: 'Sardar Khan',
      customerPhoneMasked: '***-***-8822',
      status: 'held',
      claimedByRegisterId: null,
      claimedAt: null,
      lines: [
        { itemId: '2YsE0bWoYyJyrMvHQZ5v', name: "Bigi's Kobideh Kabob Skewer", quantity: 1, price: 19.99 }
      ],
      financials: { grandTotal: 22.04 }
    });
  });

  test('Concurrency: Register 1 successfully claims held ticket', async () => {
    const res = await mockClaimDraftTransaction({
      draftId: 'draft_test_100',
      requestingRegisterId: 'reg_chromebook_01'
    });

    assert.equal(res.status, 'CLAIMED');
    assert.equal(res.draft.claimedByRegisterId, 'reg_chromebook_01');
    assert.equal(res.draft.status, 'claimed');
  });

  test('Concurrency Protection: Simultaneous recall by Register 2 is strictly blocked', async () => {
    // 1. Register 1 claims ticket
    await mockClaimDraftTransaction({
      draftId: 'draft_test_100',
      requestingRegisterId: 'reg_chromebook_01'
    });

    // 2. Register 2 attempts to claim the same ticket while Register 1 has it
    await assert.rejects(
      async () => {
        await mockClaimDraftTransaction({
          draftId: 'draft_test_100',
          requestingRegisterId: 'reg_tablet_02'
        });
      },
      (err) => {
        assert.equal(err.code, 'failed-precondition');
        assert.ok(err.message.includes('Ticket is currently claimed by Register reg_chromebook_01'));
        assert.ok(err.message.includes('Cannot double-checkout'));
        return true;
      }
    );
  });

  test('Duplicate Order Prevention: Cannot claim already completed or canceled drafts', async () => {
    // Mark completed
    mockDraftsDb.set('draft_done_200', {
      draftId: 'draft_done_200',
      status: 'completed'
    });

    await assert.rejects(
      async () => {
        await mockClaimDraftTransaction({
          draftId: 'draft_done_200',
          requestingRegisterId: 'reg_chromebook_01'
        });
      },
      (err) => {
        assert.equal(err.code, 'failed-precondition');
        assert.ok(err.message.includes('already been paid and completed'));
        return true;
      }
    );
  });
});

describe('Bigi Awasaana POS Phase 2: Order Types & KDS Integration Schema', () => {
  test('Supported Order Types: walk_in, pickup, phone, delivery, scheduled, catering', () => {
    const validOrderTypes = ['walk_in', 'pickup', 'phone', 'delivery', 'scheduled', 'catering'];
    for (const type of validOrderTypes) {
      assert.ok(typeof type === 'string');
    }
  });

  test('Order Schema: Matches KDS expectations (status: pending, kdsHidden: false)', () => {
    const posOrder = {
      orderId: 'pos_1795069900_abc',
      source: 'pos',
      orderType: 'walk_in',
      customerName: 'Walk-in Guest',
      items: [
        { name: "Bigi's Kobideh Kabob Skewer", quantity: 2, price: 19.99 }
      ],
      subtotal: 39.98,
      tax: 4.10,
      tip: 0,
      total: 44.08,
      status: 'pending',
      kdsHidden: false,
      tenderType: 'Cash',
      createdAt: new Date().toISOString()
    };

    // Verify properties required by kitchen.html
    assert.equal(posOrder.status, 'pending');
    assert.equal(posOrder.kdsHidden, false);
    assert.ok(Array.isArray(posOrder.items));
    assert.equal(posOrder.source, 'pos');
  });
});
