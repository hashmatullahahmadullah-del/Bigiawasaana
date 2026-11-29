package com.bigiawasaana.pos.cashier.data.model

import kotlin.math.roundToLong

/**
 * BIGI AWASAANA NATIVE PIXEL 8A CASHIER POS — DOMAIN MODELS & PRICING ENGINE
 * Strict Server Parity • Integer Cents Arithmetic • 100% Zabiha Halal
 */

enum class PosRegisterTab {
    REGISTER,
    ORDERS,
    HELD_ORDERS,
    DEVICES,
    DIAGNOSTICS
}

enum class OrderType(val code: String, val label: String) {
    WALK_IN("walk_in", "Walk-in"),
    PICKUP("pickup", "Pickup"),
    PHONE("phone", "Phone Order"),
    DELIVERY("delivery", "Delivery"),
    SCHEDULED("scheduled", "Scheduled"),
    CATERING("catering", "Catering")
}

enum class PaymentState(val label: String) {
    UNPAID("Ready to Charge"),
    WAITING_FOR_CUSTOMER("Waiting for Tip / Customer"),
    PAYMENT_PROCESSING("Tap / Card Processing..."),
    PAID("Paid"),
    FAILED("Payment Declined / Failed"),
    CANCELED("Checkout Canceled"),
    RECONCILING("Reconciling Payment...")
}

enum class SyncConnectionState(val label: String) {
    CONNECTED("Pixel 8a Linked"),
    CONNECTING("Connecting Pixel..."),
    SYNCHRONIZING("Syncing Cart..."),
    PAYMENT_PROCESSING("Payment In Progress"),
    RECONCILING("Verifying Payment..."),
    DISCONNECTED("Pixel Offline")
}

data class ModifierOption(
    val name: String,
    val price: Double = 0.0,
    val optionIndex: Int = -1
)

data class ModifierGroup(
    val name: String,
    val required: Boolean = false,
    val minSelections: Int = 0,
    val maxSelections: Int = 1,
    val multi: Boolean = false,
    val isVariant: Boolean = false,
    val priceMode: String = "", // "replacement" | "surcharge" | "" (auto-inferred)
    val options: List<ModifierOption> = emptyList()
) {
    /**
     * Variant groups where EVERY option has price > 0 carry replacement unit pricing
     * (never added on top of basePrice). Variant groups with a $0.00 baseline option
     * apply positive options as surcharges on top of basePrice.
     */
    fun usesReplacementPricing(): Boolean {
        if (priceMode.equals("surcharge", ignoreCase = true)) return false
        if (priceMode.equals("replacement", ignoreCase = true)) return true
        if (!isVariant) return false
        if (options.isEmpty()) return false
        return options.none { (it.price * 100.0).roundToLong() == 0L }
    }
}

data class CatalogItem(
    val id: String,
    val name: String,
    val category: String = "General",
    val rawCategory: String = category,
    val price: Double,
    val img: String = "",
    val desc: String = "",
    val isSoldOut: Boolean = false,
    val hasModifiers: Boolean = false,
    val modifiers: List<ModifierGroup> = emptyList(),
    val variants: List<ModifierOption> = emptyList(),
    val addOns: List<ModifierOption> = emptyList()
)

data class SelectedModifier(
    val groupName: String,
    val name: String,
    val price: Double,
    val isVariant: Boolean = false,
    val priceMode: String = "surcharge", // "replacement" | "surcharge"
    val optionIndex: Int = -1
)

data class CartLineItem(
    val lineId: String,
    val itemId: String,
    val name: String,
    val basePrice: Double,
    val unitPrice: Double,
    val quantity: Int = 1,
    val lineTotal: Double = unitPrice * quantity,
    val img: String = "",
    val modifiers: List<SelectedModifier> = emptyList(),
    val notes: String = "",
    val isPromotionalReward: Boolean = false
)

data class FinancialSnapshot(
    val baseSubtotal: Double = 0.0,
    val discountPercent: Double = 0.0,
    val discountAmount: Double = 0.0,
    val discountedSubtotal: Double = 0.0,
    val salesTax: Double = 0.0,
    val taxRate: Double = 0.1025, // CDTFA Los Angeles / Reseda 10.25%
    val tipAmount: Double = 0.0,
    val grandTotal: Double = 0.0
)

data class PromotionRequest(
    val type: String = "none", // discount_2 | free_drink | none
    val drinkId: String = "",
    val drinkName: String = "",
    val drinkPrice: Double = 0.0,
    val drinkImg: String = "",
    val status: String = "IDLE", // PENDING_APPROVAL | APPROVED | REJECTED | IDLE
    val reason: String = ""
)

data class CustomerDisplayState(
    val deviceId: String = "pixel8a_terminal_01",
    val isDeviceConnected: Boolean = false,
    val sessionId: String = "",
    val status: String = "WELCOME_IDLE",
    val paymentStatus: String? = null,
    val tipAmount: Double = 0.0,
    val tipPercent: String = "",
    val tipRevision: Long = 0L,
    val cartRevision: Long = 0L,
    val quoteVersion: String = "",
    val baseSubtotal: Double = 0.0,
    val discountTotal: Double = 0.0,
    val salesTax: Double = 0.0,
    val finalTotal: Double = 0.0,
    val completedOrderId: String? = null,
    val editRequested: Boolean = false,
    val lastError: String? = null,
    val appliedRewardLabel: String = "",
    val lines: List<CartLineItem> = emptyList(),
    val paymentDetails: PaymentDetails? = null,
    val promotionRequest: PromotionRequest? = null,
    val lastHeartbeatMs: Long = 0L,
    val boundDeviceId: String = "",
    val boundAtMs: Long = 0L,
    val isExpired: Boolean = false,
    val paymentAttemptId: String? = null
)

data class PaymentDetails(
    val method: String = "Card",
    val cashReceived: Double? = null,
    val changeDue: Double? = null
)

data class HeldTicket(
    val draftId: String,
    val customerName: String = "Held Order",
    val orderType: String = "walk_in",
    val itemCount: Int = 0,
    val grandTotal: Double = 0.0,
    val lines: List<CartLineItem> = emptyList(),
    val discountPercent: Double = 0.0,
    val discountAmount: Double = 0.0,
    val notes: String = "",
    val createdAt: Long = System.currentTimeMillis()
)

data class PosOrder(
    val orderId: String,
    val displayNumber: String = "",
    val collectionName: String = "orders",
    val orderType: String = "walk_in",
    val source: String = "walk_in",
    val isCatering: Boolean = false,
    val isScheduled: Boolean = false,
    val customerName: String = "Walk-in Guest",
    val customerPhone: String = "",
    val customerEmail: String = "",
    val deliveryAddress: String = "",
    val driverNote: String = "",
    val baseSubtotal: Double = 0.0,
    val discountTotal: Double = 0.0,
    val salesTax: Double = 0.0,
    val tipAmount: Double = 0.0,
    val grandTotal: Double = 0.0,
    val depositPaid: Double = 0.0,
    val balanceDue: Double = 0.0,
    val paymentStatus: String = "PAID",
    val tenderType: String = "Cash",
    val status: String = "pending",
    val rawStatus: String = "pending",
    val itemCount: Int = 0,
    val scheduledTime: String = "",
    val lines: List<CartLineItem> = emptyList(),
    val notes: String = "",
    val createdAt: Long = System.currentTimeMillis()
)

data class CashTenderResult(
    val success: Boolean,
    val orderId: String,
    val sessionId: String = "",
    val grandTotal: Double,
    val cashReceived: Double,
    val changeDue: Double
)

data class ModifierModalState(
    val item: CatalogItem,
    val editingLineId: String? = null,
    val quantity: Int = 1,
    val selectedOptions: Map<String, List<ModifierOption>> = emptyMap(),
    val notes: String = ""
)

/**
 * Shared integer-cents variant pricing and CDTFA 10.25% financial calculation engine.
 * Used identically across ModifierDialog, CashierRegisterViewModel, and unit tests.
 */
object PosPricingEngine {
    const val CDTFA_TAX_RATE = 0.1025

    data class LinePriceResolution(
        val configuredBasePrice: Double,
        val unitPrice: Double,
        val lineTotal: Double,
        val resolvedModifiers: List<SelectedModifier>
    )

    fun resolveConfiguredLine(
        item: CatalogItem,
        selectedOptionsByGroup: Map<String, List<ModifierOption>>,
        quantity: Int
    ): LinePriceResolution {
        val safeQty = quantity.coerceIn(1, 100)
        var configuredBaseCents = (item.price * 100.0).roundToLong()
        var modSurchargeCents = 0L
        val modifiers = mutableListOf<SelectedModifier>()

        val orderedGroups = item.modifiers.ifEmpty {
            buildList {
                if (item.variants.isNotEmpty()) {
                    add(
                        ModifierGroup(
                            name = "Size / Variant",
                            required = true,
                            minSelections = 1,
                            maxSelections = 1,
                            multi = false,
                            isVariant = true,
                            options = item.variants.mapIndexed { idx, opt -> opt.copy(optionIndex = if (opt.optionIndex >= 0) opt.optionIndex else idx) }
                        )
                    )
                }
                if (item.addOns.isNotEmpty()) {
                    add(
                        ModifierGroup(
                            name = "Add-Ons",
                            required = false,
                            minSelections = 0,
                            maxSelections = 10,
                            multi = true,
                            isVariant = false,
                            options = item.addOns.mapIndexed { idx, opt -> opt.copy(optionIndex = if (opt.optionIndex >= 0) opt.optionIndex else idx) }
                        )
                    )
                }
            }
        }

        selectedOptionsByGroup.forEach { (groupName, opts) ->
            val groupDef = orderedGroups.find { it.name == groupName }
            val isVariantGroup = groupDef?.isVariant ?: (
                groupName.contains("variant", ignoreCase = true) ||
                    groupName.contains("size", ignoreCase = true)
                )
            val isReplacement = groupDef?.usesReplacementPricing()
                ?: (isVariantGroup && opts.isNotEmpty() && opts.none { (it.price * 100.0).roundToLong() == 0L })

            opts.forEach { opt ->
                val optCents = (opt.price * 100.0).roundToLong()
                if (isVariantGroup && isReplacement && optCents > 0L) {
                    configuredBaseCents = optCents
                } else {
                    modSurchargeCents += optCents
                }
                modifiers.add(
                    SelectedModifier(
                        groupName = groupName,
                        name = opt.name,
                        price = optCents / 100.0,
                        isVariant = isVariantGroup,
                        priceMode = if (isVariantGroup && isReplacement) "replacement" else "surcharge",
                        optionIndex = opt.optionIndex
                    )
                )
            }
        }

        val unitPriceCents = configuredBaseCents + modSurchargeCents
        val lineTotalCents = unitPriceCents * safeQty
        return LinePriceResolution(
            configuredBasePrice = configuredBaseCents / 100.0,
            unitPrice = unitPriceCents / 100.0,
            lineTotal = lineTotalCents / 100.0,
            resolvedModifiers = modifiers
        )
    }

    fun calculateFinancials(
        lines: List<CartLineItem>,
        discountPercent: Double = 0.0,
        discountAmount: Double = 0.0,
        tipAmount: Double = 0.0
    ): FinancialSnapshot {
        if (lines.isEmpty()) {
            return FinancialSnapshot(taxRate = CDTFA_TAX_RATE)
        }
        val baseSubtotalCents = lines.sumOf { line ->
            if (line.isPromotionalReward) 0L
            else (line.unitPrice * 100.0).roundToLong() * line.quantity.coerceAtLeast(1)
        }

        val discountCents = when {
            discountPercent > 0.0 -> {
                val capped = discountPercent.coerceIn(0.0, 100.0)
                (baseSubtotalCents * (capped / 100.0)).roundToLong()
            }
            discountAmount > 0.0 -> {
                minOf(baseSubtotalCents, (discountAmount * 100.0).roundToLong())
            }
            else -> 0L
        }

        val discountedSubtotalCents = (baseSubtotalCents - discountCents).coerceAtLeast(0L)
        val taxCents = (discountedSubtotalCents * CDTFA_TAX_RATE).roundToLong()
        val tipCents = (tipAmount * 100.0).roundToLong().coerceIn(0L, 10000L)
        val grandTotalCents = discountedSubtotalCents + taxCents + tipCents

        return FinancialSnapshot(
            baseSubtotal = baseSubtotalCents / 100.0,
            discountPercent = discountPercent,
            discountAmount = discountCents / 100.0,
            discountedSubtotal = discountedSubtotalCents / 100.0,
            salesTax = taxCents / 100.0,
            taxRate = CDTFA_TAX_RATE,
            tipAmount = tipCents / 100.0,
            grandTotal = grandTotalCents / 100.0
        )
    }
}
