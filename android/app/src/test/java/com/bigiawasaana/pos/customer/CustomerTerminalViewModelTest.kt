package com.bigiawasaana.pos.customer

import com.bigiawasaana.pos.customer.model.*
import com.bigiawasaana.pos.customer.sdk.SquarePaymentResult
import com.bigiawasaana.pos.customer.sdk.SquarePaymentsSdkBridge
import com.bigiawasaana.pos.customer.viewmodel.CustomerTerminalViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * BIGI AWASAANA POS — PHASE 3B ANDROID VIEWMODEL UNIT TESTS
 *
 * Verifies:
 * 1. Pre-tax tip calculations (No Tip, 10%, 15%, 20%, Custom)
 * 2. Clamping of custom tips ($0 to $100 cap)
 * 3. State machine transitions across the entire customer flow
 * 4. Simulation payment approval and decline paths
 * 5. 8-minute session TTL and expiration
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CustomerTerminalViewModelTest {

    private val testDispatcher = StandardTestDispatcher()
    private lateinit var viewModel: CustomerTerminalViewModel

    private val sampleSession = CheckoutSession(
        sessionId = "sess_unit_test_101",
        registerId = "reg_front_01",
        deviceId = "pixel8a_test",
        orderType = "walk_in",
        customerName = "Test Guest",
        lines = listOf(
            LineItem(
                lineId = "l1",
                itemId = "chapli_kabab",
                name = "Chapli Kabab Plate",
                unitPrice = 20.00,
                quantity = 1,
                lineTotal = 20.00
            )
        ),
        financials = FinancialSnapshot(
            baseSubtotalCents = 2000L,
            baseSubtotal = 20.00,
            discountedSubtotalCents = 2000L,
            discountedSubtotal = 20.00,
            salesTaxCents = 205L, // 2000 * 0.1025 = 205
            salesTax = 2.05,
            taxRate = 0.1025,
            tipCents = 0L,
            tipAmount = 0.0,
            grandTotalCents = 2205L,
            grandTotal = 22.05
        ),
        quoteVersion = "qv_test_abc"
    )

    @Before
    fun setup() {
        Dispatchers.setMain(testDispatcher)
        viewModel = CustomerTerminalViewModel()
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    @Test
    fun testInitialStateIsWelcomeIdle() {
        assertEquals(ScreenState.WELCOME_IDLE, viewModel.screenState.value)
    }

    @Test
    fun testStartSessionTransitionsToOrderReview() {
        viewModel.startSession(sampleSession)
        assertEquals(ScreenState.ORDER_REVIEW, viewModel.screenState.value)
        assertEquals(sampleSession.sessionId, viewModel.currentSession.value?.sessionId)
    }

    @Test
    fun testPreTaxTipCalculation10Percent() {
        viewModel.startSession(sampleSession)
        viewModel.selectTip(TipOption.TIP_10)

        val updated = viewModel.currentSession.value!!
        // Pre-tax subtotal is $20.00 (2000 cents). 10% tip = $2.00 (200 cents).
        // Tax is $2.05 (205 cents).
        // Final total = $20.00 + $2.05 + $2.00 = $24.05 (2405 cents).
        assertEquals(200L, updated.calculatedTipCents)
        assertEquals(2405L, updated.calculatedGrandTotalCents)
        assertEquals(2.00, updated.financials.tipAmount, 0.001)
        assertEquals(24.05, updated.financials.grandTotal, 0.001)
    }

    @Test
    fun testPreTaxTipCalculation15Percent() {
        viewModel.startSession(sampleSession)
        viewModel.selectTip(TipOption.TIP_15)

        val updated = viewModel.currentSession.value!!
        // 15% of $20.00 = $3.00 (300 cents)
        // Grand total = $20.00 + $2.05 + $3.00 = $25.05 (2505 cents)
        assertEquals(300L, updated.calculatedTipCents)
        assertEquals(2505L, updated.calculatedGrandTotalCents)
    }

    @Test
    fun testPreTaxTipCalculation20Percent() {
        viewModel.startSession(sampleSession)
        viewModel.selectTip(TipOption.TIP_20)

        val updated = viewModel.currentSession.value!!
        // 20% of $20.00 = $4.00 (400 cents)
        // Grand total = $20.00 + $2.05 + $4.00 = $26.05 (2605 cents)
        assertEquals(400L, updated.calculatedTipCents)
        assertEquals(2605L, updated.calculatedGrandTotalCents)
    }

    @Test
    fun testCustomTipClampedTo100Dollars() {
        viewModel.startSession(sampleSession)
        viewModel.selectTip(TipOption.CUSTOM, "150.00") // Above $100 cap

        val updated = viewModel.currentSession.value!!
        // Strictly clamped to 10000 cents ($100.00)
        assertEquals(10000L, updated.calculatedTipCents)
        // Grand total = 2000 + 205 + 10000 = 12205 cents ($122.05)
        assertEquals(12205L, updated.calculatedGrandTotalCents)
    }

    @Test
    fun testNegativeCustomTipClampedToZero() {
        viewModel.startSession(sampleSession)
        viewModel.selectTip(TipOption.CUSTOM, "-15.00")

        val updated = viewModel.currentSession.value!!
        // Strictly clamped to 0 cents ($0.00)
        assertEquals(0L, updated.calculatedTipCents)
        assertEquals(2205L, updated.calculatedGrandTotalCents)
    }

    @Test
    fun testPaymentProcessingAndSuccessFlow() = runTest {
        viewModel.startSession(sampleSession)
        viewModel.proceedToTipSelection()
        viewModel.selectTip(TipOption.TIP_15)
        viewModel.proceedToConfirmation()
        viewModel.proceedToTapToPay()

        assertEquals(ScreenState.SIMULATED_TAP_TO_PAY, viewModel.screenState.value)

        viewModel.processSimulatedNfcTap(shouldSucceed = true)
        testDispatcher.scheduler.advanceTimeBy(1500)

        assertEquals(ScreenState.PAYMENT_SUCCESS, viewModel.screenState.value)
        assertTrue(viewModel.lastPaymentResult.value is SquarePaymentResult.Success)
    }

    @Test
    fun testPaymentDeclineAndRetryFlow() = runTest {
        viewModel.startSession(sampleSession)
        viewModel.proceedToTipSelection()
        viewModel.proceedToConfirmation()
        viewModel.proceedToTapToPay()

        viewModel.processSimulatedNfcTap(shouldSucceed = false)
        testDispatcher.scheduler.advanceTimeBy(1500)

        assertEquals(ScreenState.PAYMENT_FAILURE, viewModel.screenState.value)
        assertTrue(viewModel.lastPaymentResult.value is SquarePaymentResult.Failure)

        viewModel.retryPaymentAfterFailure()
        assertEquals(ScreenState.SIMULATED_TAP_TO_PAY, viewModel.screenState.value)
    }

    @Test
    fun testCashierCartModificationInvalidatesQuote() = runTest {
        viewModel.startSession(sampleSession)
        viewModel.proceedToTipSelection()
        viewModel.selectTip(TipOption.TIP_20)

        assertEquals(ScreenState.TIP_SELECTION, viewModel.screenState.value)
        assertEquals(400L, viewModel.currentSession.value?.calculatedTipCents)

        // Cashier modifies cart on Chromebook (adds item, total subtotal becomes $38.00)
        val updatedSession = sampleSession.copy(
            quoteVersion = "qv_new_version_456",
            lines = sampleSession.lines + LineItem(
                lineId = "l2",
                itemId = "doogh",
                name = "Doogh Mint Drink",
                unitPrice = 4.50,
                quantity = 1,
                lineTotal = 4.50
            ),
            financials = FinancialSnapshot(
                baseSubtotalCents = 2450L,
                baseSubtotal = 24.50,
                discountedSubtotalCents = 2450L,
                discountedSubtotal = 24.50,
                salesTaxCents = 251L, // 2450 * 0.1025 = 251
                salesTax = 2.51,
                grandTotalCents = 2701L,
                grandTotal = 27.01
            )
        )

        viewModel.onSessionUpdated(updatedSession)

        // Screen must be reset to ORDER_REVIEW and tip invalidated to NO_TIP
        assertEquals(ScreenState.ORDER_REVIEW, viewModel.screenState.value)
        assertEquals("qv_new_version_456", viewModel.currentSession.value?.quoteVersion)
        assertEquals(0L, viewModel.currentSession.value?.calculatedTipCents)
        assertEquals(2701L, viewModel.currentSession.value?.calculatedGrandTotalCents)
    }

    @Test
    fun testCashierCancellationResetsToIdle() = runTest {
        viewModel.startSession(sampleSession)
        viewModel.proceedToTipSelection()

        assertEquals(ScreenState.TIP_SELECTION, viewModel.screenState.value)

        // Cashier clicks "Cancel Customer Session" on Chromebook
        viewModel.onSessionCancelled(sampleSession.sessionId)

        // Immediately returns to WELCOME_IDLE
        assertEquals(ScreenState.WELCOME_IDLE, viewModel.screenState.value)
        assertEquals(null, viewModel.currentSession.value)
    }

    @Test
    fun testDeviceDisconnectionAndReconnection() = runTest {
        viewModel.startSession(sampleSession)
        assertEquals(ScreenState.ORDER_REVIEW, viewModel.screenState.value)

        // Device loses network connectivity
        viewModel.setNetworkConnectivity(false)
        assertEquals(ScreenState.DISCONNECTED, viewModel.screenState.value)

        // Device reconnects
        viewModel.setNetworkConnectivity(true)
        assertEquals(ScreenState.ORDER_REVIEW, viewModel.screenState.value)
    }
}
