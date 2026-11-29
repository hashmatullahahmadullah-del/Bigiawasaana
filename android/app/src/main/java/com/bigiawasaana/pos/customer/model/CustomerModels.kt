package com.bigiawasaana.pos.customer.model

/**
 * BIGI AWASAANA CUSTOMER TERMINAL — DOMAIN MODELS
 * Build 11: Promotional Pre-Payment Offer, In-Place Tip Selection, and One-Screen Checkout
 */

enum class ScreenState {
    WELCOME_IDLE,
    PAIRING_CODE_ENTRY,
    WAITING_FOR_CASHIER,
    PROMOTION,
    ORDER_REVIEW,
    TIP_SELECTION,
    CUSTOMER_CONFIRMATION,
    SIMULATED_TAP_TO_PAY,
    PAYMENT_PROCESSING,
    PARTIAL_PAYMENT_APPROVED,
    PAYMENT_SUCCESS,
    PAYMENT_FAILURE,
    RECEIPT_SELECTION,
    DISCONNECTED,
    SESSION_EXPIRED
}

enum class TipOption(val label: String, val percentage: Double?) {
    NOT_SELECTED("Tip Not Selected", null),
    NO_TIP("No Tip", 0.0),
    TIP_10("10%", 0.10),
    TIP_15("15%", 0.15),
    TIP_18("18%", 0.18),
    TIP_20("20%", 0.20),
    CUSTOM("Custom", null)
}

enum class ReceiptChoice {
    NONE,
    SMS,
    EMAIL,
    PRINT
}

enum class PromotionRewardType(val code: String, val label: String) {
    NONE("none", "No Thanks"),
    DISCOUNT_2("discount_2", "$2 OFF"),
    FREE_DRINK("free_drink", "FREE DRINK")
}

enum class PromotionApprovalStatus {
    IDLE,
    PENDING_APPROVAL,
    APPROVED,
    REJECTED
}

data class EligibleDrink(
    val id: String,
    val name: String,
    val price: Double,
    val imageUrl: String = ""
)

data class PromotionState(
    val selectedType: PromotionRewardType = PromotionRewardType.NONE,
    val selectedDrinkId: String = "",
    val selectedDrinkName: String = "",
    val selectedDrinkPrice: Double = 0.0,
    val approvalStatus: PromotionApprovalStatus = PromotionApprovalStatus.IDLE,
    val rejectionMessage: String = "",
    val eligibleDrinks: List<EligibleDrink> = emptyList()
)

data class ModifierItem(
    val groupName: String,
    val name: String,
    val price: Double
)

data class LineItem(
    val lineId: String,
    val itemId: String,
    val name: String,
    val unitPrice: Double,
    val quantity: Int,
    val lineTotal: Double,
    val modifiers: List<ModifierItem> = emptyList(),
    val notes: String = "",
    val imageUrl: String = "",
    val isPromotionalReward: Boolean = false,
    val isCustomItem: Boolean = false,
    val taxable: Boolean = true
)

/**
 * Validated custom tip input parser (caps at $100.00, 2 decimals max, rejects negative/malformed strings).
 */
object CustomTipValidator {
    const val MAX_TIP_CENTS = 10000L // $100.00

    data class ParseResult(
        val sanitizedText: String,
        val tipCents: Long,
        val warningMessage: String? = null
    )

    fun sanitizeInput(rawInput: String): ParseResult {
        val trimmed = rawInput.trim()
        if (trimmed.startsWith("-")) {
            return ParseResult(
                sanitizedText = "",
                tipCents = 0L,
                warningMessage = "Negative tip is not allowed"
            )
        }
        val cleaned = buildString {
            var seenDot = false
            var decimals = 0
            for (ch in trimmed) {
                when {
                    ch.isDigit() -> {
                        if (seenDot) {
                            if (decimals < 2) {
                                append(ch)
                                decimals++
                            }
                        } else {
                            if (length == 1 && this[0] == '0') {
                                clear()
                            }
                            if (length < 4) append(ch)
                        }
                    }
                    ch == '.' && !seenDot -> {
                        if (isEmpty()) append('0')
                        append('.')
                        seenDot = true
                    }
                }
            }
        }
        val parsed = if (cleaned.isEmpty() || cleaned == ".") 0.0 else (cleaned.toDoubleOrNull() ?: 0.0)
        val rawCents = Math.round(parsed * 100.0)
        val clamped = rawCents.coerceIn(0L, MAX_TIP_CENTS)
        val warning = if (rawCents > MAX_TIP_CENTS) "Maximum custom tip is \$100.00" else null
        return ParseResult(
            sanitizedText = if (rawCents > MAX_TIP_CENTS) "100.00" else cleaned,
            tipCents = clamped,
            warningMessage = warning
        )
    }
}

data class FinancialSnapshot(
    val baseSubtotalCents: Long = 0L,
    val baseSubtotal: Double = 0.0,
    val discountCents: Long = 0L,
    val discountTotal: Double = 0.0,
    val discountedSubtotalCents: Long = 0L,
    val discountedSubtotal: Double = 0.0,
    val salesTaxCents: Long = 0L,
    val salesTax: Double = 0.0,
    val taxRate: Double = 0.1025, // CDTFA Reseda Base + County Measures
    val tipCents: Long = 0L,
    val tipAmount: Double = 0.0,
    val grandTotalCents: Long = 0L,
    val grandTotal: Double = 0.0
)

data class CheckoutSession(
    val sessionId: String,
    val registerId: String,
    val deviceId: String,
    val status: String = "ORDER_REVIEW",
    val orderType: String = "walk_in",
    val customerName: String = "Walk-in Guest",
    val lines: List<LineItem> = emptyList(),
    val financials: FinancialSnapshot = FinancialSnapshot(),
    val quoteVersion: String = "",
    val cartRevision: Long = 0L,
    val selectedTipOption: TipOption = TipOption.NOT_SELECTED,
    val customTipInput: String = "",
    val tipRevision: Int = 0,
    val calculatedTipCents: Long = 0L,
    val calculatedGrandTotalCents: Long = 0L,
    val promotionState: PromotionState = PromotionState(),
    val appliedRewardLabel: String = "",
    val editRequested: Boolean = false,
    val paymentNonce: String = "",
    val paymentAttemptId: String = "",
    val paymentErrorReason: String = "",
    val paymentVerificationPending: Boolean = false,
    val completedOrderId: String = "",
    val receiptChoice: ReceiptChoice = ReceiptChoice.NONE,
    val receiptContact: String = "",
    val expiresAt: Long = 0L,
    val paymentStatus: String = "UNPAID",
    val paymentLedger: CustomerPaymentLedger? = null,
    val lastPartialTenderApproved: CustomerSplitTenderSummary? = null
)

data class CustomerActiveSplitTender(
    val tenderId: String,
    val sequence: Int = 1,
    val method: String = "CARD_PIXEL",
    val squareOrderId: String = "",
    val amountCents: Long = 0L,
    val principalAmountCents: Long = 0L,
    val frozenTipShareCents: Long = 0L,
    val allocatedPreTaxBasisCents: Long = 0L,
    val allowCustomerTip: Boolean = true,
    val selectedTipType: String = "no_tip",
    val tipCents: Long = 0L,
    val tipRevision: Int = 0,
    val totalToTapCents: Long = 0L,
    val paymentAttemptId: String = "",
    val paymentNonce: String = "",
    val status: String = "READY_FOR_PAYMENT"
)

data class CustomerSplitTenderSummary(
    val tenderId: String,
    val sequence: Int = 1,
    val method: String = "CARD_PIXEL",
    val appliedAmountCents: Long = 0L,
    val tipAmountCents: Long = 0L,
    val totalChargedCents: Long = 0L,
    val status: String = "AUTHORIZED",
    val cardBrand: String = "",
    val last4: String = ""
)

data class CustomerPaymentLedger(
    val baseTotalCents: Long = 0L,
    val tipMode: String = "PER_TENDER",
    val frozenTipCents: Long = 0L,
    val splitTargetCents: Long = 0L,
    val squareOrderId: String = "",
    val settled: Boolean = false,
    val ledgerStatus: String = "UNPAID",
    val collectedCashCents: Long = 0L,
    val authorizedCardPrincipalCents: Long = 0L,
    val capturedCardPrincipalCents: Long = 0L,
    val totalTipCents: Long = 0L,
    val remainingBalanceCents: Long = 0L,
    val tenders: List<CustomerSplitTenderSummary> = emptyList(),
    val activeSplitTender: CustomerActiveSplitTender? = null
)

data class ReconcileSessionOutcome(
    val status: String,
    val unlocked: Boolean = false,
    val completedOrderId: String = "",
    val inFlight: Boolean = false,
    val verified: Boolean = true,
    val message: String = ""
)

sealed class SdkAuthResult {
    data class Success(
        val appId: String,
        val locationId: String,
        val accessToken: String
    ) : SdkAuthResult()

    data class Failure(val error: String) : SdkAuthResult()
}

sealed class SessionPollResult {
    data class Active(val session: CheckoutSession) : SessionPollResult()
    object Idle : SessionPollResult()
    data class Error(val message: String) : SessionPollResult()
}
