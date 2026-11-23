package com.bigiawasaana.pos.cashier.data.model

/**
 * BIGI AWASAANA NATIVE CHROMEOS CASHIER POS — DOMAIN MODELS
 * Strict Server Authority • 100% Zabiha Halal • Modern Flat Architecture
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

data class ModifierOption(
    val name: String,
    val price: Double = 0.0
)

data class ModifierGroup(
    val name: String,
    val required: Boolean = false,
    val minSelections: Int = 0,
    val maxSelections: Int = 1,
    val multi: Boolean = false,
    val options: List<ModifierOption> = emptyList()
)

data class CatalogItem(
    val id: String,
    val name: String,
    val category: String,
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
    val price: Double
)

data class CartLineItem(
    val lineId: String,
    val itemId: String,
    val name: String,
    val basePrice: Double,
    val unitPrice: Double,
    val quantity: Int = 1,
    val lineTotal: Double = unitPrice * quantity,
    val modifiers: List<SelectedModifier> = emptyList(),
    val notes: String = ""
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
    val finalTotal: Double = 0.0,
    val completedOrderId: String? = null,
    val paymentDetails: PaymentDetails? = null,
    val promotionRequest: PromotionRequest? = null,
    val lastHeartbeatMs: Long = 0L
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
    val notes: String = "",
    val createdAt: Long = System.currentTimeMillis()
)

data class PosOrder(
    val orderId: String,
    val orderType: String = "walk_in",
    val customerName: String = "Walk-in Guest",
    val grandTotal: Double = 0.0,
    val paymentStatus: String = "PAID",
    val tenderType: String = "Cash",
    val status: String = "pending",
    val itemCount: Int = 0,
    val lines: List<CartLineItem> = emptyList(),
    val createdAt: Long = System.currentTimeMillis()
)

data class CashTenderResult(
    val success: Boolean,
    val orderId: String,
    val grandTotal: Double,
    val cashReceived: Double,
    val changeDue: Double
)

data class ModifierModalState(
    val item: CatalogItem,
    val quantity: Int = 1,
    val selectedOptions: Map<String, List<ModifierOption>> = emptyMap(), // groupName -> list of selected options
    val notes: String = ""
)
