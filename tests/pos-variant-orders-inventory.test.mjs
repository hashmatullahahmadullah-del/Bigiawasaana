import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  validateOrderFinancials,
  resolveLinePricingFromMenu,
  synthesizeMenuModifierGroups,
  isGroupVariantType,
  isGroupSurchargeMode,
  resolveMenuImgUrl,
  deductInventoryForPaidOrder
} = require('../functions/pos.js');

describe('Bigi Awasaana POS — Variant Double-Pricing Fix & Server Financial Parity', () => {
  const realWorldCatalog = new Map([
    [
      'item_variant_15_17',
      {
        name: 'Specialty Plate',
        price: 15.00,
        soldOut: false,
        variants: [
          { name: 'Regular Plate', price: 15.00 },
          { name: 'Large Plate', price: 17.00 }
        ],
        addOns: [
          { name: 'Extra White Sauce', price: 0.99 }
        ]
      }
    ],
    [
      'DOPmbJJnWGQdJXE38jTO',
      {
        name: "Bigi's Chicken Soup",
        price: 6.99,
        soldOut: false,
        variants: [
          { name: "Bigi's Chicken Soup - Small", price: 6.99 },
          { name: "Bigi's Chicken Soup - Small", price: 3.99 }
        ]
      }
    ],
    [
      'gyro_bowl_surcharge',
      {
        name: "Bigi's Grilled Chicken Gyro Bowl",
        price: 12.99,
        soldOut: false,
        modifierGroups: [
          {
            name: 'Rice Variant',
            required: true,
            isVariant: true,
            options: [
              { name: 'Basmati White Rice', price: 0.00 },
              { name: 'Qabuli Brown Rice', price: 2.99 }
            ]
          },
          {
            name: 'Add-Ons',
            required: false,
            multi: true,
            options: [
              { name: 'Extra Chicken', price: 4.50 }
            ]
          }
        ]
      }
    ]
  ]);

  test('1. Replacement variant ($17 on $15 base) qty=1 charges $17.00, NOT $32.00 or $34.00', async () => {
    const fin = await validateOrderFinancials(
      [
        {
          itemId: 'item_variant_15_17',
          quantity: 1,
          basePrice: 15.00,
          modifiers: [{ groupName: 'Size / Variant', name: 'Large Plate', price: 17.00 }]
        }
      ],
      0,
      0,
      0,
      0,
      realWorldCatalog
    );

    assert.equal(fin.verifiedLines[0].price, 17.00);
    assert.equal(fin.verifiedLines[0].lineTotalCents, 1700);
    assert.equal(fin.baseSubtotal, 17.00);
    assert.equal(fin.salesTaxCents, 174); // 1700 * 0.1025 = 174.25 -> 174
    assert.equal(fin.grandTotalCents, 1874);
  });

  test('2. Replacement variant ($17 on $15 base) qty=2 charges $34.00 cleanly', async () => {
    const fin = await validateOrderFinancials(
      [
        {
          itemId: 'item_variant_15_17',
          quantity: 2,
          basePrice: 15.00,
          modifiers: [{ groupName: 'Size / Variant', name: 'Large Plate', price: 17.00 }]
        }
      ],
      0,
      0,
      0,
      0,
      realWorldCatalog
    );

    assert.equal(fin.verifiedLines[0].unitPriceCents, 1700);
    assert.equal(fin.verifiedLines[0].lineTotalCents, 3400);
    assert.equal(fin.baseSubtotal, 34.00);
  });

  test('3. Replacement variant ($17) + surcharge add-on ($0.99) qty=3 calculates $17.99 x 3 = $53.97', async () => {
    const fin = await validateOrderFinancials(
      [
        {
          itemId: 'item_variant_15_17',
          quantity: 3,
          modifiers: [
            { groupName: 'Size / Variant', name: 'Large Plate', price: 17.00 },
            { groupName: 'Add-Ons', name: 'Extra White Sauce', price: 0.99 }
          ]
        }
      ],
      0,
      0,
      15,
      0,
      realWorldCatalog
    );

    assert.equal(fin.verifiedLines[0].unitPriceCents, 1799);
    assert.equal(fin.verifiedLines[0].lineTotalCents, 5397);
    assert.equal(fin.baseSubtotal, 53.97);
    // 5397 * 0.1025 = 553.19 -> 553 tax cents
    assert.equal(fin.salesTaxCents, 553);
    // 5397 * 0.15 = 809.55 -> 810 tip cents (pre-tax)
    assert.equal(fin.tipCents, 810);
    assert.equal(fin.grandTotalCents, 5397 + 553 + 810);
  });

  test('4. Duplicate option names (Chicken Soup Small $6.99 vs $3.99) resolve exact option by index and price', async () => {
    const fin = await validateOrderFinancials(
      [
        {
          itemId: 'DOPmbJJnWGQdJXE38jTO',
          quantity: 2,
          modifiers: [{ groupName: 'Size / Variant', name: "Bigi's Chicken Soup - Small", optionIndex: 1, price: 3.99 }]
        }
      ],
      0,
      0,
      0,
      0,
      realWorldCatalog
    );

    assert.equal(fin.verifiedLines[0].price, 3.99);
    assert.equal(fin.verifiedLines[0].lineTotalCents, 798);
    assert.equal(fin.baseSubtotal, 7.98);
  });

  test('5. Surcharge variant with $0.00 baseline adds surcharge onto basePrice ($12.99 + $2.99 = $15.98)', async () => {
    const fin = await validateOrderFinancials(
      [
        {
          itemId: 'gyro_bowl_surcharge',
          quantity: 1,
          modifiers: [
            { groupName: 'Rice Variant', name: 'Qabuli Brown Rice', price: 2.99 },
            { groupName: 'Add-Ons', name: 'Extra Chicken', price: 4.50 }
          ]
        }
      ],
      0,
      0,
      0,
      0,
      realWorldCatalog
    );

    // 12.99 + 2.99 + 4.50 = 20.48
    assert.equal(fin.verifiedLines[0].unitPriceCents, 2048);
    assert.equal(fin.baseSubtotal, 20.48);
  });

  test('6. Server rejects client price tampering on variants and enforces Firestore catalog price', async () => {
    const fin = await validateOrderFinancials(
      [
        {
          itemId: 'item_variant_15_17',
          quantity: 1,
          basePrice: 1.00,
          price: 1.00,
          modifiers: [{ groupName: 'Size / Variant', name: 'Large Plate', price: 0.50 }]
        }
      ],
      0,
      0,
      0,
      0,
      realWorldCatalog
    );

    assert.equal(fin.verifiedLines[0].unitPriceCents, 1700);
    assert.equal(fin.baseSubtotal, 17.00);
  });

  test('7. Offline/synthetic fallback line with replacement variant also avoids double-charging', () => {
    const resolved = resolveLinePricingFromMenu(
      {
        itemId: 'synthetic_test_item',
        name: 'Test Item',
        basePrice: 15.00,
        quantity: 2,
        modifiers: [{ groupName: 'Size / Variant', name: 'Large', price: 17.00, isVariant: true, priceMode: 'replacement' }]
      },
      null
    );

    assert.equal(resolved.unitPriceCents, 1700);
    assert.equal(resolved.lineTotalCents, 3400);
  });

  test('8. Promotional free drink reward stays strictly $0.00 across server recalculation', () => {
    const resolved = resolveLinePricingFromMenu(
      {
        itemId: 'kXWoq1hkNx4azjZcuuf0',
        name: "FREE Bigi's Doogh",
        basePrice: 4.99,
        quantity: 1,
        isPromotionalReward: true,
        img: '/img/doogh.webp'
      },
      null
    );

    assert.equal(resolved.unitPriceCents, 0);
    assert.equal(resolved.lineTotalCents, 0);
    assert.equal(resolved.img, 'https://www.bigiawasaana.com/img/doogh.webp');
  });

  test('9. Modifier group synthesis and URL resolution handle all formats cleanly', () => {
    const synthesized = synthesizeMenuModifierGroups(realWorldCatalog.get('item_variant_15_17'));
    assert.equal(synthesized.length, 2);
    assert.equal(isGroupVariantType(synthesized[0]), true);
    assert.equal(isGroupSurchargeMode(synthesized[0]), false);
    assert.equal(isGroupVariantType(synthesized[1]), false);
    assert.equal(isGroupSurchargeMode(synthesized[1]), true);

    assert.equal(
      resolveMenuImgUrl('https://firebasestorage.googleapis.com/v0/b/x/o/menu-images%2Fbolani.webp?alt=media'),
      'https://www.bigiawasaana.com/m-img/bolani.webp?cb=2'
    );
  });

  test('10. Transactional inventory deduction decrements recipe stock ONCE and prevents duplicate deduction on retry', async () => {
    const store = {
      orders: new Map([['ord_inv_01', { orderId: 'ord_inv_01', paymentStatus: 'PAID' }]]),
      menu: new Map([
        [
          'dish_lamb',
          {
            name: 'Lamb Chops',
            dailyStock: 10,
            trackStock: true,
            economics: { ingredients: [{ ingredientId: 'ing_lamb', quantity: 2 }] }
          }
        ]
      ]),
      inventory: new Map([['inv_lamb', { name: 'Fresh Lamb Chops', stockQuantity: 24 }]]),
      unitEconomics_ingredients: new Map([['ing_lamb', { name: 'Fresh Lamb Chops' }]])
    };

    const makeRef = (colName, id) => ({
      id,
      _col: colName,
      path: `${colName}/${id}`
    });
    const fakeDb = {
      collection(colName) {
        return {
          doc: id => makeRef(colName, id),
          get: async () => {
            const map = store[colName] || new Map();
            const docs = [...map.entries()].map(([id, data]) => ({
              id,
              exists: true,
              ref: makeRef(colName, id),
              data: () => ({ ...data })
            }));
            return { forEach: fn => docs.forEach(fn) };
          }
        };
      },
      async runTransaction(fn) {
        const tx = {
          get: async target => {
            if (!target._col) {
              return target.get();
            }
            const map = store[target._col] || new Map();
            const data = map.get(target.id);
            return {
              id: target.id,
              exists: Boolean(data),
              ref: target,
              data: () => (data ? { ...data } : undefined)
            };
          },
          update: (ref, patch) => {
            const prev = store[ref._col].get(ref.id) || {};
            store[ref._col].set(ref.id, { ...prev, ...patch });
          },
          set: (ref, patch, opts) => {
            const prev = opts?.merge ? (store[ref._col].get(ref.id) || {}) : {};
            store[ref._col].set(ref.id, { ...prev, ...patch });
          }
        };
        return fn(tx);
      }
    };

    const orderDoc = {
      orderId: 'ord_inv_01',
      lines: [
        { itemId: 'dish_lamb', quantity: 3 },
        { itemId: 'free_drink', quantity: 1, isPromotionalReward: true }
      ]
    };

    const first = await deductInventoryForPaidOrder('ord_inv_01', orderDoc, fakeDb);
    assert.equal(first.deducted, true);
    assert.equal(store.inventory.get('inv_lamb').stockQuantity, 18); // 24 - (3 * 2) = 18
    assert.equal(store.menu.get('dish_lamb').dailyStock, 7); // 10 - 3 = 7
    assert.equal(store.orders.get('ord_inv_01').inventoryDeducted, true);

    // Second invocation (simulating reconciliation or duplicate webhook/tender retry)
    const second = await deductInventoryForPaidOrder('ord_inv_01', orderDoc, fakeDb);
    assert.equal(second.deducted, false);
    assert.equal(second.reason, 'ALREADY_DEDUCTED');
    assert.equal(store.inventory.get('inv_lamb').stockQuantity, 18); // unchanged!
    assert.equal(store.menu.get('dish_lamb').dailyStock, 7); // unchanged!
  });
});
