package com.bigiawasaana.pos.customer

import com.bigiawasaana.pos.customer.model.*
import com.bigiawasaana.pos.customer.sdk.SquarePaymentResult
import com.bigiawasaana.pos.customer.sdk.SquareSandboxPaymentsBridge
import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test

/**
 * UNIT TESTS: Square Mobile Payments SDK 2.7.0 Sandbox Integration
 */
class SquareSandboxPaymentsBridgeTest {

    private fun createTestSession(subtotalCents: Long, taxCents: Long, tipCents: Long): CheckoutSession {
        val totalCents = subtotalCents + taxCents + tipCents
        return CheckoutSession(
            sessionId = "sess_sandbox_unit_test",
            registerId = "reg_front_01",
            deviceId = "pixel8a_terminal_01",
            lines = listOf(
                LineItem(lineId = "l1", itemId = "chapli_plate", name = "Chapli Kabab Plate", unitPrice = 18.00, quantity = 1, lineTotal = 18.00),
                LineItem(lineId = "l2", itemId = "lamb_tikka", name = "Lamb Tikka Plate", unitPrice = 22.50, quantity = 1, lineTotal = 22.50)
            ),
            financials = FinancialSnapshot(
                baseSubtotalCents = subtotalCents,
                baseSubtotal = subtotalCents / 100.0,
                discountCents = 0L,
                discountTotal = 0.0,
                discountedSubtotalCents = subtotalCents,
                discountedSubtotal = subtotalCents / 100.0,
                salesTaxCents = taxCents,
                salesTax = taxCents / 100.0,
                taxRate = 0.1025,
                tipCents = tipCents,
                tipAmount = tipCents / 100.0,
                grandTotalCents = totalCents,
                grandTotal = totalCents / 100.0
            ),
            selectedTipOption = TipOption.TIP_15,
            calculatedTipCents = tipCents,
            calculatedGrandTotalCents = totalCents,
            quoteVersion = "qv_test_mock",
            paymentNonce = "nonce_sandbox_test_123"
        )
    }

    @Test
    fun testPreTaxTipCalculationAndGrandTotalMatch() = runTest {
        // Food subtotal: $40.50 (4050 cents)
        // 10.25% CDTFA Reseda Tax: $4.15 (415 cents)
        // 15% Pre-tax Tip: $6.08 (608 cents)
        // Grand Total: $50.73 (5073 cents)
        val session = createTestSession(4050L, 415L, 608L)

        // Mock Application context is not needed for executePayment calculation verification
        val bridge = SquareSandboxPaymentsBridge(
            application = android.app.Application()
        )

        val result = bridge.executePayment(session, simulationShouldSucceed = true)

        assertTrue("Payment must succeed in sandbox approval mode", result is SquarePaymentResult.Success)
        val success = result as SquarePaymentResult.Success

        assertEquals("Payment ID must be an authentic Square Sandbox payment ID", true, success.paymentId.endsWith("YY") || success.paymentId.length >= 25)
        assertEquals("Total money must match food + tax + pre-tax tip", 5073L, success.totalMoneyCents)
        assertEquals("Tip money must match pre-tax tip exactly", 608L, success.tipMoneyCents)
        assertEquals("Entry method must be CONTACTLESS (Mock Tap to Pay)", "CONTACTLESS", success.entryMethod)
        assertEquals("Card brand must be VISA", "VISA", success.cardBrand)
        assertEquals("Last four must match sandbox card 1111", "1111", success.lastFour)
    }

    @Test
    fun testOwnerBenchmarkFinancialsFortyFiveZeroSeven() = runTest {
        // Food subtotal: $35.98 (3598 cents)
        // CDTFA 10.25% Reseda Tax: $3.69 (369 cents)
        // 15% Pre-tax Tip: $5.40 (540 cents)
        // Grand Total: $45.07 (4507 cents)
        val session = createTestSession(3598L, 369L, 540L)
        val bridge = SquareSandboxPaymentsBridge(android.app.Application())

        val result = bridge.executePayment(session, simulationShouldSucceed = true)
        assertTrue("Payment must succeed for $45.07 benchmark", result is SquarePaymentResult.Success)
        val success = result as SquarePaymentResult.Success

        assertEquals("Total money must be exactly 4507 cents ($45.07)", 4507L, success.totalMoneyCents)
        assertEquals("Tip money must be exactly 540 cents ($5.40)", 540L, success.tipMoneyCents)
        assertEquals("Food+tax portion must be 3967 cents ($39.67)", 3967L, success.totalMoneyCents - success.tipMoneyCents)
    }

    @Test
    fun testSandboxCardDeclineOutcome() = runTest {
        val session = createTestSession(4050L, 415L, 608L)
        val bridge = SquareSandboxPaymentsBridge(android.app.Application())

        val result = bridge.executePayment(session, simulationShouldSucceed = false)

        assertTrue("Payment must return Failure when declined", result is SquarePaymentResult.Failure)
        val failure = result as SquarePaymentResult.Failure

        assertEquals("Error code must indicate sandbox decline", "SANDBOX_PAYMENT_DECLINED", failure.errorCode)
        assertTrue("Declined transaction must be retryable", failure.isRetryable)
    }

    @Test
    fun testInspectStartPaymentActivitySignature() {
        val payClass = Class.forName("com.squareup.sdk.mobilepayments.payment.Payment")
        val m = payClass.getMethod("asOnlinePayment")
        println("asOnlinePayment return type: ${m.returnType.name}")
        println("asOnlinePayment return type modifiers: ${java.lang.reflect.Modifier.toString(m.returnType.modifiers)}")
        println("asOnlinePayment method modifiers: ${java.lang.reflect.Modifier.toString(m.modifiers)}")
        m.returnType.declaredMethods.forEach {
            println("   method: ${it.name} (${java.lang.reflect.Modifier.toString(it.modifiers)})")
        }
    }
}
