package com.bigiawasaana.pos.customer.sdk

import com.bigiawasaana.pos.customer.model.CheckoutSession
import kotlinx.coroutines.delay
import java.util.UUID

/**
 * BIGI AWASAANA POS — SQUARE MOBILE PAYMENTS SDK 2.7.0 INTEGRATION CONTRACT
 *
 * Phase 3B: Architectural Bridge & Simulation Mode
 *
 * Technical Specifications (Verified October 29, 2026):
 * - Target SDK Version: Square Mobile Payments SDK 2.7.0
 * - Gradle Artifact: com.squareup.sdk:mobile-payments-sdk:2.7.0
 * - Mock UI Artifact: com.squareup.sdk:mockreader-ui:2.7.0
 * - Maven Repository: https://sdk.squareup.com/public/android/
 * - Minimum Android API: 28 (Android 9 Pie)
 * - Target Android API: 36
 * - Compile SDK: 37
 * - Java Compatibility: Java 21
 *
 * Exact Payment APIs (Official Square Mobile Payments SDK 2.7.0):
 * - Launching Payment Activity:
 *     paymentManager.startPaymentActivity(
 *         paymentParameters = paymentParams,
 *         promptParameters = promptParams
 *     ) { paymentResult ->
 *         when (paymentResult) {
 *             is PaymentResult.Success -> { ... }
 *             is PaymentResult.Failure -> { ... }
 *             is PaymentResult.Canceled -> { ... }
 *         }
 *     }
 *
 * - Financial & Pre-tax Tip Separation:
 *     In Square SDK 2.7.0, `PaymentParameters.Builder` accepts:
 *       amount: Money(cents = foodSubtotalCents + salesTaxCents, currencyCode = CurrencyCode.USD)
 *       tipMoney: Money(cents = calculatedPretaxTipCents, currencyCode = CurrencyCode.USD)
 *     This ensures Square records the base charge (tax-inclusive) and tip separately,
 *     preventing double-counting and matching California CDTFA rules and Firebase order structure.
 *
 * - Tap to Pay On Android Device Requirements (Pixel 8a):
 *     1. Android 10+ with functional NFC (Pixel 8a runs Android 14+).
 *     2. Hardware attestation (Google Play Services Integrity API).
 *     3. Developer Mode MUST be disabled in production.
 *     4. Contactless NFC antenna is located on upper half of rear glass on Pixel 8a.
 */

sealed class SquarePaymentResult {
    data class Success(
        val paymentId: String,
        val orderId: String,
        val totalMoneyCents: Long,
        val tipMoneyCents: Long,
        val cardBrand: String,
        val lastFour: String,
        val entryMethod: String, // CONTACTLESS, CHIP, SWIPE
        val authorizationCode: String,
        val paymentStatus: String = "COMPLETED" // COMPLETED | APPROVED
    ) : SquarePaymentResult()

    data class Failure(
        val errorCode: String,
        val errorMessage: String,
        val isRetryable: Boolean
    ) : SquarePaymentResult()

    object Canceled : SquarePaymentResult()
}

interface SquarePaymentsSdkBridge {
    /**
     * Initializes SDK and attests device state.
     * In Phase 3B, verifies simulation mode and device readiness.
     */
    suspend fun initializeDeviceAttestation(): Boolean

    /**
     * Executes payment activity.
     * In Phase 3B (Simulation Mode), simulates card tap, authorization, and result.
     */
    suspend fun executePayment(
        session: CheckoutSession,
        simulationShouldSucceed: Boolean = true
    ): SquarePaymentResult
}

/**
 * Phase 3B Simulation Mode Implementation.
 * Strictly simulates payment flows for UI verification without initiating live transactions.
 */
class SimulatedSquarePaymentsSdkBridge : SquarePaymentsSdkBridge {

    override suspend fun initializeDeviceAttestation(): Boolean {
        // Simulates Google Play Integrity & Square MPoC attestation on Pixel 8a
        delay(150)
        return true
    }

    override suspend fun executePayment(
        session: CheckoutSession,
        simulationShouldSucceed: Boolean
    ): SquarePaymentResult {
        val activeSplit = session.paymentLedger?.activeSplitTender
        val foodPlusTaxCents = activeSplit?.principalAmountCents
            ?: (session.financials.discountedSubtotalCents + session.financials.salesTaxCents)
        val tipCents = activeSplit?.tipCents ?: session.calculatedTipCents
        val grandTotalCents = foodPlusTaxCents + tipCents

        // Simulate contactless NFC tap read latency (1.2 seconds)
        delay(1200)

        if (!simulationShouldSucceed) {
            return SquarePaymentResult.Failure(
                errorCode = "CARD_DECLINED_SIMULATED",
                errorMessage = "Card declined. Please try another card or tender type.",
                isRetryable = true
            )
        }

        val mockPaymentId = "sq_sim_${UUID.randomUUID().toString().replace("-", "").substring(0, 16)}"
        val mockAuthCode = "AUTH_${(100000..999999).random()}"

        return SquarePaymentResult.Success(
            paymentId = mockPaymentId,
            orderId = activeSplit?.squareOrderId?.ifBlank { session.sessionId } ?: session.sessionId,
            totalMoneyCents = grandTotalCents,
            tipMoneyCents = tipCents,
            cardBrand = "VISA",
            lastFour = "4242",
            entryMethod = "CONTACTLESS",
            authorizationCode = mockAuthCode,
            paymentStatus = if (activeSplit != null) "APPROVED" else "COMPLETED"
        )
    }
}
