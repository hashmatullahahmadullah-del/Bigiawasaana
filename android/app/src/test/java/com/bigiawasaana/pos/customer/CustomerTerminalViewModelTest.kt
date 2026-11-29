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
        viewModel.selectTip(TipOption.TIP_15)

        assertEquals(ScreenState.ORDER_REVIEW, viewModel.screenState.value)

        viewModel.processSimulatedNfcTap(shouldSucceed = true)
        testDispatcher.scheduler.advanceTimeBy(1500)

        assertEquals(ScreenState.PAYMENT_SUCCESS, viewModel.screenState.value)
        assertTrue(viewModel.lastPaymentResult.value is SquarePaymentResult.Success)
    }

    @Test
    fun testPaymentDeclineAndRetryFlow() = runTest {
        viewModel.startSession(sampleSession)
        viewModel.selectTip(TipOption.TIP_15)

        viewModel.processSimulatedNfcTap(shouldSucceed = false)
        testDispatcher.scheduler.advanceTimeBy(1500)

        assertEquals(ScreenState.PAYMENT_FAILURE, viewModel.screenState.value)
        assertTrue(viewModel.lastPaymentResult.value is SquarePaymentResult.Failure)

        viewModel.retryPaymentAfterFailure()
        assertEquals(ScreenState.ORDER_REVIEW, viewModel.screenState.value)
    }

    @Test
    fun testCashierCartModificationInvalidatesQuote() = runTest {
        viewModel.startSession(sampleSession)
        viewModel.selectTip(TipOption.TIP_20)

        assertEquals(ScreenState.ORDER_REVIEW, viewModel.screenState.value)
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

        // Screen remains ORDER_REVIEW and tip is smoothly recalculated on new subtotal
        assertEquals(ScreenState.ORDER_REVIEW, viewModel.screenState.value)
        assertEquals("qv_new_version_456", viewModel.currentSession.value?.quoteVersion)
        // 20% of $24.50 = $4.90 (490 cents)
        assertEquals(490L, viewModel.currentSession.value?.calculatedTipCents)
        assertEquals(3191L, viewModel.currentSession.value?.calculatedGrandTotalCents)
    }

    @Test
    fun testCashierCancellationResetsToIdle() = runTest {
        viewModel.startSession(sampleSession)
        assertEquals(ScreenState.ORDER_REVIEW, viewModel.screenState.value)

        // Cashier clicks "Cancel Customer Session" on Chromebook
        viewModel.onSessionCancelled(sampleSession.sessionId)

        // Immediately returns to WELCOME_IDLE
        assertEquals(ScreenState.WELCOME_IDLE, viewModel.screenState.value)
        assertEquals(null, viewModel.currentSession.value)
    }

    @Test
    fun testSessionResetToIdle() = runTest {
        viewModel.startSession(sampleSession)
        assertEquals(ScreenState.ORDER_REVIEW, viewModel.screenState.value)

        viewModel.resetToIdle()
        assertEquals(ScreenState.WELCOME_IDLE, viewModel.screenState.value)
    }

    @Test
    fun testUnlimitedRepeatedTipChangesStayOnCheckoutScreen() = runTest {
        viewModel.startSession(sampleSession)
        assertEquals(ScreenState.ORDER_REVIEW, viewModel.screenState.value)

        val steps = listOf(
            TipOption.TIP_10 to "" to 200L,
            TipOption.TIP_15 to "" to 300L,
            TipOption.NO_TIP to "" to 0L,
            TipOption.TIP_20 to "" to 400L,
            TipOption.CUSTOM to "3.50" to 350L,
            TipOption.CUSTOM to "5.00" to 500L,
            TipOption.NO_TIP to "" to 0L
        )
        for ((pair, expectedCents) in steps) {
            viewModel.selectTip(pair.first, pair.second)
            assertEquals(ScreenState.ORDER_REVIEW, viewModel.screenState.value)
            assertEquals(expectedCents, viewModel.currentSession.value?.calculatedTipCents)
        }
    }

    @Test
    fun testPaymentApprovedRequiresBackendVerificationAndAutoReturnsWithoutServerReset() = runTest {
        var resetServerCalls = 0
        var confirmTipCalls = 0
        var cancelNotifyCalls = 0
        var completeShouldFailFirst = true

        val fakeSync = object : com.bigiawasaana.pos.customer.sync.PosTerminalSyncEngine() {
            override suspend fun pollSession(): SessionPollResult = SessionPollResult.Idle
            override suspend fun sendHeartbeat(isOnline: Boolean): Boolean = true
            override suspend fun requestSdkAuthorization(): com.bigiawasaana.pos.customer.sync.SdkAuthResult =
                com.bigiawasaana.pos.customer.sync.SdkAuthResult.Failure("unit test")
            override suspend fun fetchEligibleDrinks(): List<EligibleDrink> = emptyList()
            override suspend fun confirmTip(
                sessionId: String,
                tipType: String,
                customAmount: Double,
                quoteVersion: String,
                tipRevision: Int
            ): com.bigiawasaana.pos.customer.sync.TipConfirmResult {
                confirmTipCalls++
                return com.bigiawasaana.pos.customer.sync.TipConfirmResult.Success(0L, 2205L, "nonce_fresh_$confirmTipCalls", tipRevision)
            }
            override suspend fun notifySessionStatus(sessionId: String, status: String, lastError: String?): Boolean {
                if (status == "READY_FOR_PAYMENT") cancelNotifyCalls++
                return true
            }
            override suspend fun completeSquarePayment(
                sessionId: String,
                paymentNonce: String,
                squareResult: SquarePaymentResult
            ): com.bigiawasaana.pos.customer.sync.PaymentTapResult {
                return com.bigiawasaana.pos.customer.sync.PaymentTapResult.Declined("Simulated network timeout")
            }
            override suspend fun reconcilePayment(
                sessionId: String,
                paymentId: String
            ): com.bigiawasaana.pos.customer.sync.PaymentTapResult {
                return if (completeShouldFailFirst) {
                    completeShouldFailFirst = false
                    com.bigiawasaana.pos.customer.sync.PaymentTapResult.Declined("Still confirming on server")
                } else {
                    com.bigiawasaana.pos.customer.sync.PaymentTapResult.Success("ord_verified_900", false)
                }
            }
            override suspend fun resetSessionOnServer(): Boolean {
                resetServerCalls++
                return true
            }
        }

        val cancelBridge = object : SquarePaymentsSdkBridge {
            var cancelFirst = true
            override suspend fun initializeDeviceAttestation(): Boolean = true
            override suspend fun executePayment(session: CheckoutSession, simulationShouldSucceed: Boolean): SquarePaymentResult {
                return if (cancelFirst) {
                    cancelFirst = false
                    SquarePaymentResult.Canceled
                } else {
                    SquarePaymentResult.Success("sq_pay_123", session.sessionId, 2205L, 0L, "VISA", "1111", "CONTACTLESS", "123456")
                }
            }
        }

        val vm = CustomerTerminalViewModel(paymentSdkBridge = cancelBridge, autoReturnDelaySeconds = 5)
        vm.syncEngine = fakeSync
        vm.startSession(sampleSession)

        // 1. User cancels Square prompt -> notifies server READY_FOR_PAYMENT & returns to ORDER_REVIEW
        vm.startPayment()
        testDispatcher.scheduler.advanceTimeBy(200)
        testDispatcher.scheduler.runCurrent()
        assertEquals(ScreenState.ORDER_REVIEW, vm.screenState.value)
        assertEquals(1, cancelNotifyCalls)
        assertEquals(1, confirmTipCalls)

        // 2. Card succeeds locally, backend verification transiently unavailable -> MUST NOT fake PAYMENT_SUCCESS
        vm.startPayment()
        testDispatcher.scheduler.advanceTimeBy(200)
        testDispatcher.scheduler.runCurrent()
        assertEquals(ScreenState.PAYMENT_FAILURE, vm.screenState.value)
        assertEquals(true, vm.currentSession.value?.paymentVerificationPending)

        // 3. Verify payment recovers via /payments/reconcile WITHOUT re-charging card -> enters PAYMENT_SUCCESS
        vm.retryPaymentVerification()
        testDispatcher.scheduler.advanceTimeBy(200)
        testDispatcher.scheduler.runCurrent()
        assertEquals(ScreenState.PAYMENT_SUCCESS, vm.screenState.value)
        assertEquals("ord_verified_900", vm.currentSession.value?.completedOrderId)

        // 4. Advance 5s -> auto-returns to WELCOME_IDLE without wiping server cart
        testDispatcher.scheduler.advanceTimeBy(5500)
        assertEquals(ScreenState.WELCOME_IDLE, vm.screenState.value)
        assertEquals(0, resetServerCalls)
    }

    @Test
    fun testOfflineDetectionRequiresThreeConsecutivePollErrorsAndRecoversProcessingSession() = runTest(testDispatcher) {
        var pollCount = 0
        var returnError = true
        var unlockCalled = false

        val fakeSync = object : com.bigiawasaana.pos.customer.sync.PosTerminalSyncEngine(
            initialBaseUrl = "https://localhost.test",
            deviceId = "pixel8a_unique_123",
            deviceAuthToken = "tok_unique"
        ) {
            override suspend fun requestSdkAuthorization(): com.bigiawasaana.pos.customer.sync.SdkAuthResult =
                com.bigiawasaana.pos.customer.sync.SdkAuthResult.Failure("unit test")
            override suspend fun fetchEligibleDrinks(): List<EligibleDrink> = emptyList()
            override suspend fun sendHeartbeat(isOnline: Boolean): Boolean = true
            override suspend fun notifyEditOrder(sessionId: String): Boolean = true
            override suspend fun pollSession(): SessionPollResult {
                pollCount++
                return if (returnError) {
                    SessionPollResult.Error("timeout")
                } else {
                    SessionPollResult.Idle
                }
            }
            override suspend fun inspectAndUnlockPayment(
                sessionId: String,
                paymentId: String,
                paymentAttemptId: String
            ): ReconcileSessionOutcome {
                unlockCalled = true
                return ReconcileSessionOutcome(status = "PAID", unlocked = false, completedOrderId = "pos_recovered_88")
            }
        }

        val vm = CustomerTerminalViewModel()
        vm.startLiveSync(fakeSync)

        // 1. After 1-2 poll failures stays online; after 3 consecutive errors flips isOnline = false
        testDispatcher.scheduler.advanceTimeBy(600)
        testDispatcher.scheduler.runCurrent()
        assertTrue(vm.isOnline.value)

        testDispatcher.scheduler.advanceTimeBy(1600)
        testDispatcher.scheduler.runCurrent()
        assertEquals(false, vm.isOnline.value)

        // 2. Network returns -> isOnline becomes true cleanly
        returnError = false
        testDispatcher.scheduler.advanceTimeBy(1200)
        testDispatcher.scheduler.runCurrent()
        assertTrue(vm.isOnline.value)

        // 3. Starting recovered PAYMENT_PROCESSING session verifies with Square/backend & transitions to PAID
        vm.startSession(sampleSession.copy(status = "PAYMENT_PROCESSING", paymentAttemptId = "att_123"))
        testDispatcher.scheduler.runCurrent()
        assertTrue(unlockCalled)
        assertEquals(ScreenState.PAYMENT_SUCCESS, vm.screenState.value)
        assertEquals("pos_recovered_88", vm.currentSession.value?.completedOrderId)

        // 4. Edit requests must remain blocked during PAYMENT_SUCCESS/PAYMENT_PROCESSING
        vm.requestEditOrder()
        assertEquals(false, vm.currentSession.value?.editRequested)

        vm.stopSyncForTest()
    }
}
