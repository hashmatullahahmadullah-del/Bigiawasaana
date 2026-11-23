/**
 * Pure function to evaluate active deals against a cart.
 * Runs on both front-end (main.js) and back-end Cloud Functions.
 * 
 * @param {Array} cart - [{ id: string, name: string, price: number, qty: number }]
 * @param {Array} activeDeals - Array of Firestore deal documents
 * @param {Array} menuItems - Array of menu items [{ id, name, price, category }]
 * @param {Array} appliedPromoCodes - Array of promo code strings
 * @returns {Object} { discountCents: number, appliedDeals: Array, itemDiscounts: Object, units: Array }
 */
export function evaluateDeals(cart, activeDeals = [], menuItems = [], appliedPromoCodes = []) {
  // 1. Flatten the cart into individual units for precise per-unit tracking
  const units = [];
  (cart || []).forEach(item => {
    if (!item) return;
    const menuInfo = (menuItems || []).find(m => m.id === item.id) || {};
    const category = (menuInfo.category || item.category || '').toLowerCase();
    const itemPrice = typeof item.price === 'number' ? item.price : (typeof menuInfo.price === 'number' ? menuInfo.price : 0);
    const originalPriceCents = Math.round(itemPrice * 100);
    const qty = parseInt(item.qty, 10) || 1;
    
    for (let i = 0; i < qty; i++) {
      units.push({
        itemId: item.id,
        name: item.name || menuInfo.name || 'Unknown Item',
        category: category,
        originalPriceCents: originalPriceCents,
        priceCents: originalPriceCents,
        discountCents: 0,
        consumedBy: null, // dealId
        selectedVariant: item.selectedVariant || '',
        selectedAddOns: Array.isArray(item.selectedAddOns) ? item.selectedAddOns : [],
        isMeal: !!item.isMeal,
        mealUpgradeId: item.mealUpgradeId || null,
        mealUpgradeCost: item.mealUpgradeCost || 0,
        spiceLevel: item.spiceLevel || '',
        specialInstructions: item.specialInstructions || item.notes || ''
      });
    }
  });

  // 2. Filter active and scheduled deals
  const now = new Date();
  const validDeals = (activeDeals || []).filter(deal => {
    if (!deal || deal.active === false) return false;
    
    // Promo code deals only qualify if customer entered the promo code
    if (deal.promoCode) {
      const codeMatches = (appliedPromoCodes || []).some(
        c => c && c.trim().toLowerCase() === deal.promoCode.trim().toLowerCase()
      );
      if (!codeMatches) return false;
    }

    // Date checks
    if (deal.startDate) {
      const start = deal.startDate.toDate ? deal.startDate.toDate() : new Date(deal.startDate);
      if (now < start) return false;
    }
    if (deal.endDate) {
      const end = deal.endDate.toDate ? deal.endDate.toDate() : new Date(deal.endDate);
      if (now > end) return false;
    }
    return true;
  });

  // 3. Sort by priority descending (higher priority deals apply first)
  validDeals.sort((a, b) => (b.priority || 0) - (a.priority || 0));

  const appliedDeals = [];
  const dealUsageCount = {};

  // 4. Evaluate each deal
  for (const deal of validDeals) {
    const limit = (typeof deal.usageLimitPerOrder === 'number' && deal.usageLimitPerOrder > 0)
      ? deal.usageLimitPerOrder
      : (deal.conditions?.appliesToWholeOrder ? 1 : 10);
    dealUsageCount[deal.id] = 0;

    let matchesFound = true;
    while (matchesFound && dealUsageCount[deal.id] < limit) {
      // Check conditions
      const condResult = matchConditions(units, deal.conditions, deal.type);
      if (!condResult.qualified) {
        matchesFound = false;
        break;
      }

      // Apply reward
      const rewardResult = applyReward(units, condResult.matchedUnitIndexes, deal);
      if (rewardResult.applied && rewardResult.discountCents > 0) {
        // Mark consumed units
        const allTouched = [...condResult.matchedUnitIndexes, ...rewardResult.rewardUnitIndexes];
        allTouched.forEach(idx => {
          if (!deal.stackable && !deal.conditions?.appliesToWholeOrder) {
            units[idx].consumedBy = deal.id;
          }
        });

        dealUsageCount[deal.id]++;

        const existing = appliedDeals.find(ad => ad.dealId === deal.id);
        if (existing) {
          existing.discountCents += rewardResult.discountCents;
          existing.timesApplied += 1;
        } else {
          appliedDeals.push({
            dealId: deal.id,
            title: deal.title,
            discountCents: rewardResult.discountCents,
            type: deal.type,
            timesApplied: 1
          });
        }
      } else {
        matchesFound = false;
        break;
      }
    }
  }

  // Calculate totals
  const totalDiscountCents = units.reduce((sum, u) => sum + u.discountCents, 0);

  // Group item discounts by itemId for UI rendering
  const itemDiscounts = {};
  units.forEach(u => {
    if (u.discountCents > 0) {
      itemDiscounts[u.itemId] = (itemDiscounts[u.itemId] || 0) + u.discountCents;
    }
  });

  return {
    discountCents: totalDiscountCents,
    appliedDeals,
    itemDiscounts,
    units
  };
}

/**
 * Helper to match deal conditions against available units.
 */
function matchConditions(units, conditions, dealType) {
  if (!conditions) return { qualified: false };

  // 1. Order-wide deals
  if (conditions.appliesToWholeOrder) {
    const minSpendCents = Math.round((conditions.minSpend || conditions.minQty || 0) * 100);
    // Evaluates order total against spend threshold
    const orderTotalCents = units.reduce((sum, u) => sum + u.originalPriceCents, 0);
    const payableUnits = units
      .map((u, idx) => ({ u, idx }))
      .filter(x => x.u.priceCents > 0);
    const payableSubtotal = payableUnits.reduce((sum, x) => sum + x.u.priceCents, 0);
    
    if (orderTotalCents >= minSpendCents && payableSubtotal > 0 && payableUnits.length > 0) {
      return {
        qualified: true,
        matchedUnitIndexes: payableUnits.map(x => x.idx)
      };
    }
    return { qualified: false };
  }

  // 2. Combo / Bundle Deals (exact sets of items/categories required)
  if (dealType === 'bundle_price' || dealType === 'combo') {
    const tempMatchedIndexes = [];
    let matchedAll = true;

    // Match exact item ids
    if (conditions.itemIds && conditions.itemIds.length > 0) {
      for (const reqItemId of conditions.itemIds) {
        const foundIdx = units.findIndex((u, idx) => 
          u.itemId === reqItemId && 
          u.consumedBy === null && 
          !tempMatchedIndexes.includes(idx)
        );
        if (foundIdx !== -1) {
          tempMatchedIndexes.push(foundIdx);
        } else {
          matchedAll = false;
          break;
        }
      }
    }

    // Match exact category ids
    if (matchedAll && conditions.categoryIds && conditions.categoryIds.length > 0) {
      for (const reqCat of conditions.categoryIds) {
        const lowerReq = reqCat.toLowerCase();
        const foundIdx = units.findIndex((u, idx) => 
          (u.category === lowerReq || (u.category && u.category.includes(lowerReq))) && 
          u.consumedBy === null && 
          !tempMatchedIndexes.includes(idx)
        );
        if (foundIdx !== -1) {
          tempMatchedIndexes.push(foundIdx);
        } else {
          matchedAll = false;
          break;
        }
      }
    }

    if (matchedAll && tempMatchedIndexes.length > 0) {
      return { qualified: true, matchedUnitIndexes: tempMatchedIndexes };
    }
    return { qualified: false };
  }

  // 3. Category / Item Specific Deals (requires at least minQty of matching items)
  const matchingUnits = [];
  units.forEach((u, idx) => {
    if (u.consumedBy !== null) return;
    
    const matchesItem = Array.isArray(conditions.itemIds) && conditions.itemIds.includes(u.itemId);
    const matchesCat = Array.isArray(conditions.categoryIds) && conditions.categoryIds.some(cat => {
      const lowerCat = cat.toLowerCase();
      return u.category === lowerCat || (u.category && u.category.includes(lowerCat));
    });
    
    const hasItems = Array.isArray(conditions.itemIds) && conditions.itemIds.length > 0;
    const hasCats = Array.isArray(conditions.categoryIds) && conditions.categoryIds.length > 0;

    if (hasItems) {
      if (matchesItem) matchingUnits.push({ index: idx, price: u.priceCents });
    } else if (hasCats) {
      if (matchesCat) matchingUnits.push({ index: idx, price: u.priceCents });
    } else {
      const cat = (u.category || '').toLowerCase();
      if (cat.includes('plate') || cat.includes('platter') || cat.includes('gyro') || cat.includes('kabob')) {
        matchingUnits.push({ index: idx, price: u.priceCents });
      }
    }
  });

  const requiredQty = conditions.minQty || 1;
  if (matchingUnits.length >= requiredQty) {
    return {
      qualified: true,
      matchedUnitIndexes: matchingUnits.slice(0, requiredQty).map(mu => mu.index)
    };
  }

  return { qualified: false };
}

/**
 * Helper to apply reward and calculate discount amount.
 */
function applyReward(units, matchedUnitIndexes, deal) {
  const reward = deal.reward;
  if (!reward) return { applied: false };

  // 1. Bundle Package Price (Combo / Bundle)
  if (reward.discountType === 'fixedBundlePrice') {
    const currentSubtotal = matchedUnitIndexes.reduce((sum, idx) => sum + units[idx].priceCents, 0);
    const targetBundleCents = Math.round((reward.value || 0) * 100);
    const discountCents = currentSubtotal - targetBundleCents;

    if (discountCents > 0) {
      let appliedDiscount = 0;
      matchedUnitIndexes.forEach((idx, i) => {
        let unitDiscount = 0;
        if (i === matchedUnitIndexes.length - 1) {
          unitDiscount = discountCents - appliedDiscount;
        } else {
          unitDiscount = Math.round(discountCents * (units[idx].priceCents / currentSubtotal));
        }
        units[idx].priceCents -= unitDiscount;
        units[idx].discountCents += unitDiscount;
        appliedDiscount += unitDiscount;
      });
      return { applied: true, discountCents, rewardUnitIndexes: [] };
    }
    return { applied: false };
  }

  // 2. Free Item (BOGO / Free Gift)
  const isFreeItem = reward.discountType === 'freeItem' || 
                     reward.discountType === 'free_item' || 
                     deal.type === 'free_item' || 
                     reward.discountPercent === 100;

  if (isFreeItem) {
    // Find unconsumed reward items in cart
    const eligibleRewardUnitIndexes = [];
    units.forEach((u, idx) => {
      if (u.consumedBy !== null) return;
      if (matchedUnitIndexes.includes(idx)) return; // Can't be a trigger unit
      
      const hasSpecificRewardItems = Array.isArray(reward.rewardItemIds) && reward.rewardItemIds.length > 0;
      if (hasSpecificRewardItems) {
        if (reward.rewardItemIds.includes(u.itemId)) {
          eligibleRewardUnitIndexes.push(idx);
        }
      } else {
        const cat = (u.category || '').toLowerCase();
        const name = (u.name || '').toLowerCase();
        if (cat.includes('beverage') || cat.includes('drink') || name.includes('drink') || name.includes('soda')) {
          eligibleRewardUnitIndexes.push(idx);
        }
      }
    });

    if (eligibleRewardUnitIndexes.length > 0) {
      const rewardUnitIndexes = eligibleRewardUnitIndexes.slice(0, reward.rewardQty || 1);
      let totalDiscount = 0;
      rewardUnitIndexes.forEach(idx => {
        const unitDiscount = units[idx].priceCents;
        units[idx].priceCents = 0;
        units[idx].discountCents += unitDiscount;
        totalDiscount += unitDiscount;
      });
      return { applied: true, discountCents: totalDiscount, rewardUnitIndexes };
    }
    return { applied: false };
  }

  // 3. Percent Off
  const isPercent = reward.discountType === 'percent' || deal.type === 'percent_off';
  if (isPercent) {
    let totalDiscount = 0;
    const pct = Number(reward.value || reward.discountPercent) || 0;
    matchedUnitIndexes.forEach(idx => {
      const unitDiscount = Math.round(units[idx].priceCents * (pct / 100));
      units[idx].priceCents -= unitDiscount;
      units[idx].discountCents += unitDiscount;
      totalDiscount += unitDiscount;
    });
    return { applied: totalDiscount > 0, discountCents: totalDiscount, rewardUnitIndexes: [] };
  }

  // 4. Fixed Amount Off
  const isFixed = reward.discountType === 'fixed' || deal.type === 'fixed_off';
  if (isFixed) {
    const val = Number(reward.value) || 0;
    if (deal.conditions?.appliesToWholeOrder) {
      // Order-level fixed off
      const currentSubtotal = matchedUnitIndexes.reduce((sum, idx) => sum + units[idx].priceCents, 0);
      const discountCents = Math.min(Math.round(val * 100), currentSubtotal);
      
      if (discountCents > 0) {
        let appliedDiscount = 0;
        matchedUnitIndexes.forEach((idx, i) => {
          let unitDiscount = 0;
          if (i === matchedUnitIndexes.length - 1) {
            unitDiscount = discountCents - appliedDiscount;
          } else {
            unitDiscount = Math.round(discountCents * (units[idx].priceCents / currentSubtotal));
          }
          units[idx].priceCents -= unitDiscount;
          units[idx].discountCents += unitDiscount;
          appliedDiscount += unitDiscount;
        });
        return { applied: true, discountCents, rewardUnitIndexes: [] };
      }
      return { applied: false };
    } else {
      // Item-level fixed off
      let totalDiscount = 0;
      matchedUnitIndexes.forEach(idx => {
        const unitDiscount = Math.min(Math.round(val * 100), units[idx].priceCents);
        units[idx].priceCents -= unitDiscount;
        units[idx].discountCents += unitDiscount;
        totalDiscount += unitDiscount;
      });
      return { applied: totalDiscount > 0, discountCents: totalDiscount, rewardUnitIndexes: [] };
    }
  }

  return { applied: false };
}
