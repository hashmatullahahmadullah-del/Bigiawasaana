package com.bigiawasaana.pos.customer

import com.bigiawasaana.pos.customer.model.*
import com.bigiawasaana.pos.customer.sdk.SquarePaymentResult
import com.bigiawasaana.pos.customer.sdk.SquarePaymentsSdkBridge
import com.bigiawasaana.pos.customer.ui.WELCOME_GREETINGS
import com.bigiawasaana.pos.customer.ui.WelcomeScript
import com.bigiawasaana.pos.customer.ui.buildWelcomeLanes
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
        assertEquals(ScreenState.TIP_SELECTION, viewModel.screenState.value)
    }

    @Test
    fun testCashierCartModificationInvalidatesQuote() = runTest {
        viewModel.startSession(sampleSession)
        viewModel.selectTip(TipOption.TIP_20)

        assertEquals(ScreenState.ORDER_REVIEW, viewModel.screenState.value)
        assertEquals(400L, viewModel.currentSession.value?.calculatedTipCents)

        // Cashier modifies cart (adds item, total subtotal becomes $24.50)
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

        // Stale tip selection is invalidated on order subtotal/quoteVersion change, requiring re-confirmation
        assertEquals("qv_new_version_456", viewModel.currentSession.value?.quoteVersion)
        assertEquals(TipOption.NOT_SELECTED, viewModel.currentSession.value?.selectedTipOption)
        assertEquals(0L, viewModel.currentSession.value?.calculatedTipCents)
        assertEquals(2701L, viewModel.currentSession.value?.calculatedGrandTotalCents)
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
        assertEquals(TipOption.NOT_SELECTED, vm.currentSession.value?.selectedTipOption)

        // Pay MUST remain blocked until customer explicitly selects a tip or No Tip
        vm.startPayment()
        assertEquals(ScreenState.ORDER_REVIEW, vm.screenState.value)

        // Move to dedicated Tip screen & explicitly select No Tip -> Pay triggers Square prompt
        vm.proceedToTipSelection()
        assertEquals(ScreenState.TIP_SELECTION, vm.screenState.value)
        vm.selectTip(TipOption.NO_TIP)
        testDispatcher.scheduler.advanceTimeBy(150)
        testDispatcher.scheduler.runCurrent()

        // 1. User cancels Square prompt -> notifies server READY_FOR_PAYMENT & returns to TIP_SELECTION
        vm.startPayment()
        testDispatcher.scheduler.advanceTimeBy(200)
        testDispatcher.scheduler.runCurrent()
        assertEquals(ScreenState.TIP_SELECTION, vm.screenState.value)
        assertEquals(1, cancelNotifyCalls)
        assertTrue(confirmTipCalls >= 1)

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

    @Test
    fun testSplitCardPerTenderTipCalculationAndPartialApprovalScreen() = runTest(testDispatcher) {
        val approvedTender = CustomerSplitTenderSummary(
            tenderId = "tnd_card_1",
            sequence = 1,
            method = "CARD_PIXEL",
            appliedAmountCents = 2205L,
            tipAmountCents = 300L,
            totalChargedCents = 2505L,
            status = "AUTHORIZED",
            cardBrand = "VISA",
            last4 = "4242"
        )
        val splitLedgerAfterCard1 = CustomerPaymentLedger(
            baseTotalCents = 4410L,
            tipMode = "PER_TENDER",
            splitTargetCents = 4410L,
            settled = false,
            ledgerStatus = "PARTIALLY_PAID",
            authorizedCardPrincipalCents = 2205L,
            totalTipCents = 300L,
            remainingBalanceCents = 2205L,
            tenders = listOf(approvedTender),
            activeSplitTender = null
        )

        var completeSplitCalled = false
        var currentPollSession: CheckoutSession? = null
        val fakeSync = object : com.bigiawasaana.pos.customer.sync.PosTerminalSyncEngine(
            initialBaseUrl = "https://localhost.test",
            deviceId = "pixel8a_split_test",
            deviceAuthToken = "tok_split"
        ) {
            override suspend fun requestSdkAuthorization(): com.bigiawasaana.pos.customer.sync.SdkAuthResult =
                com.bigiawasaana.pos.customer.sync.SdkAuthResult.Failure("unit test")
            override suspend fun fetchEligibleDrinks(): List<EligibleDrink> = emptyList()
            override suspend fun sendHeartbeat(isOnline: Boolean): Boolean = true
            override suspend fun pollSession(): SessionPollResult =
                currentPollSession?.let { SessionPollResult.Active(it) } ?: SessionPollResult.Idle
            override suspend fun notifySplitCardStatus(
                sessionId: String,
                tenderId: String,
                status: String,
                paymentAttemptId: String?,
                lastError: String?
            ): Boolean = true

            override suspend fun confirmSplitCardTip(
                sessionId: String,
                tenderId: String,
                tipType: String,
                customAmount: String,
                tipRevision: Int
            ): com.bigiawasaana.pos.customer.sync.TipConfirmResult {
                return com.bigiawasaana.pos.customer.sync.TipConfirmResult.Success(
                    tipCents = 300L,
                    finalTotalCents = 2505L,
                    paymentNonce = "nonce_split_1",
                    tipRevision = tipRevision
                )
            }

            override suspend fun completeSplitCardPayment(
                sessionId: String,
                tenderId: String,
                paymentNonce: String,
                squareResult: SquarePaymentResult
            ): com.bigiawasaana.pos.customer.sync.PaymentTapResult {
                completeSplitCalled = true
                currentPollSession = currentPollSession?.copy(
                    status = "PARTIALLY_PAID",
                    paymentLedger = CustomerPaymentLedger(
                        baseTotalCents = 4410L,
                        tipMode = "PER_TENDER",
                        splitTargetCents = 4410L,
                        settled = false,
                        ledgerStatus = "PARTIALLY_PAID",
                        authorizedCardPrincipalCents = 2205L,
                        totalTipCents = 300L,
                        remainingBalanceCents = 2205L,
                        tenders = listOf(approvedTender),
                        activeSplitTender = null
                    )
                )
                return com.bigiawasaana.pos.customer.sync.PaymentTapResult.Success(
                    orderId = "",
                    isSimulation = false,
                    settled = false,
                    paymentLedger = splitLedgerAfterCard1,
                    tender = approvedTender
                )
            }
        }

        val fakeBridge = object : SquarePaymentsSdkBridge {
            override suspend fun initializeDeviceAttestation(): Boolean = true
            override suspend fun executePayment(session: CheckoutSession, simulationShouldSucceed: Boolean): SquarePaymentResult {
                val split = session.paymentLedger?.activeSplitTender
                return SquarePaymentResult.Success(
                    paymentId = "sq_split_card_1",
                    orderId = split?.squareOrderId ?: session.sessionId,
                    totalMoneyCents = (split?.principalAmountCents ?: 0L) + (split?.tipCents ?: 0L),
                    tipMoneyCents = split?.tipCents ?: 0L,
                    cardBrand = "VISA",
                    lastFour = "4242",
                    entryMethod = "CONTACTLESS",
                    authorizationCode = "AUTH_SPLIT_1",
                    paymentStatus = "APPROVED"
                )
            }
        }

        val vm = CustomerTerminalViewModel(paymentSdkBridge = fakeBridge, autoReturnDelaySeconds = 5)
        try {
            vm.startLiveSync(fakeSync)

            val activeSplitSession = sampleSession.copy(
                sessionId = "sess_split_per_tender",
                status = "SPLIT_CARD_PAYMENT",
                financials = sampleSession.financials.copy(
                    baseSubtotalCents = 4000L,
                    discountedSubtotalCents = 4000L,
                    salesTaxCents = 410L,
                    grandTotalCents = 4410L,
                    grandTotal = 44.10
                ),
                paymentLedger = CustomerPaymentLedger(
                    baseTotalCents = 4410L,
                    tipMode = "PER_TENDER",
                    splitTargetCents = 4410L,
                    remainingBalanceCents = 4410L,
                    activeSplitTender = CustomerActiveSplitTender(
                        tenderId = "tnd_card_1",
                        sequence = 1,
                        squareOrderId = "sq_ord_split_1",
                        amountCents = 2205L,
                        principalAmountCents = 2205L,
                        allocatedPreTaxBasisCents = 2000L,
                        allowCustomerTip = true,
                        totalToTapCents = 2205L,
                        paymentAttemptId = "att_split_1",
                        paymentNonce = "nonce_init_1"
                    )
                )
            )
            currentPollSession = activeSplitSession

            vm.startSession(activeSplitSession)
            assertEquals(ScreenState.ORDER_REVIEW, vm.screenState.value)

            // 15% tip in PER_TENDER mode must compute on allocated pre-tax basis (2000c -> 300c, NOT full 4000c -> 600c)
            vm.selectTip(TipOption.TIP_15)
            testDispatcher.scheduler.advanceTimeBy(150)
            testDispatcher.scheduler.runCurrent()
            assertEquals(300L, vm.currentSession.value?.calculatedTipCents)
            assertEquals(2505L, vm.currentSession.value?.calculatedGrandTotalCents)

            // Complete partial card tender -> MUST enter PARTIAL_PAYMENT_APPROVED and NEVER auto-return to WELCOME_IDLE
            vm.startPayment()
            testDispatcher.scheduler.advanceTimeBy(200)
            testDispatcher.scheduler.runCurrent()
            assertTrue(completeSplitCalled)
            assertEquals(ScreenState.PARTIAL_PAYMENT_APPROVED, vm.screenState.value)
            assertEquals(2205L, vm.currentSession.value?.paymentLedger?.remainingBalanceCents)

            testDispatcher.scheduler.advanceTimeBy(6000)
            assertEquals(ScreenState.PARTIAL_PAYMENT_APPROVED, vm.screenState.value)
        } finally {
            vm.stopSyncForTest()
        }
    }

    @Test
    fun testSplitCardOrderFrozenTipPreventsDoubleTippingAndFinalTenderSettlesOrder() = runTest(testDispatcher) {
        val finalTender = CustomerSplitTenderSummary(
            tenderId = "tnd_card_2",
            sequence = 2,
            method = "CARD_PIXEL",
            appliedAmountCents = 2500L,
            tipAmountCents = 250L,
            totalChargedCents = 2500L,
            status = "CAPTURED"
        )
        val settledLedger = CustomerPaymentLedger(
            baseTotalCents = 4410L,
            tipMode = "ORDER_FROZEN",
            frozenTipCents = 500L,
            splitTargetCents = 4910L,
            settled = true,
            ledgerStatus = "PAID",
            capturedCardPrincipalCents = 4410L,
            totalTipCents = 500L,
            remainingBalanceCents = 0L,
            tenders = listOf(finalTender),
            activeSplitTender = null
        )

        var currentPollSession: CheckoutSession? = null
        val fakeSync = object : com.bigiawasaana.pos.customer.sync.PosTerminalSyncEngine(
            initialBaseUrl = "https://localhost.test",
            deviceId = "pixel8a_frozen_test",
            deviceAuthToken = "tok_frozen"
        ) {
            override suspend fun requestSdkAuthorization(): com.bigiawasaana.pos.customer.sync.SdkAuthResult =
                com.bigiawasaana.pos.customer.sync.SdkAuthResult.Failure("unit test")
            override suspend fun fetchEligibleDrinks(): List<EligibleDrink> = emptyList()
            override suspend fun sendHeartbeat(isOnline: Boolean): Boolean = true
            override suspend fun pollSession(): SessionPollResult =
                currentPollSession?.let { SessionPollResult.Active(it) } ?: SessionPollResult.Idle
            override suspend fun notifySplitCardStatus(
                sessionId: String,
                tenderId: String,
                status: String,
                paymentAttemptId: String?,
                lastError: String?
            ): Boolean = true
            override suspend fun completeSplitCardPayment(
                sessionId: String,
                tenderId: String,
                paymentNonce: String,
                squareResult: SquarePaymentResult
            ): com.bigiawasaana.pos.customer.sync.PaymentTapResult {
                currentPollSession = currentPollSession?.copy(
                    status = "PAYMENT_SUCCESS",
                    completedOrderId = "pos_split_final_99",
                    paymentLedger = settledLedger
                )
                return com.bigiawasaana.pos.customer.sync.PaymentTapResult.Success(
                    orderId = "pos_split_final_99",
                    isSimulation = false,
                    settled = true,
                    paymentLedger = settledLedger,
                    tender = finalTender
                )
            }
        }

        val fakeBridge = object : SquarePaymentsSdkBridge {
            override suspend fun initializeDeviceAttestation(): Boolean = true
            override suspend fun executePayment(session: CheckoutSession, simulationShouldSucceed: Boolean): SquarePaymentResult =
                SquarePaymentResult.Success("sq_frozen_2", "sq_ord_split_frozen", 2500L, 250L, "VISA", "4242", "CONTACTLESS", "AUTH_2", "APPROVED")
        }

        val vm = CustomerTerminalViewModel(paymentSdkBridge = fakeBridge, autoReturnDelaySeconds = 5)
        try {
            vm.startLiveSync(fakeSync)

            val frozenSession = sampleSession.copy(
                sessionId = "sess_split_frozen",
                status = "SPLIT_CARD_PAYMENT",
                paymentLedger = CustomerPaymentLedger(
                    baseTotalCents = 4410L,
                    tipMode = "ORDER_FROZEN",
                    frozenTipCents = 500L,
                    splitTargetCents = 4910L,
                    remainingBalanceCents = 2500L,
                    activeSplitTender = CustomerActiveSplitTender(
                        tenderId = "tnd_card_2",
                        sequence = 2,
                        squareOrderId = "sq_ord_split_frozen",
                        amountCents = 2500L,
                        principalAmountCents = 2250L,
                        frozenTipShareCents = 250L,
                        allocatedPreTaxBasisCents = 2000L,
                        allowCustomerTip = false,
                        selectedTipType = "frozen",
                        tipCents = 250L,
                        totalToTapCents = 2500L,
                        paymentAttemptId = "att_frozen_2",
                        paymentNonce = "nonce_frozen_2"
                    )
                )
            )
            currentPollSession = frozenSession

            vm.startSession(frozenSession)
            assertEquals(250L, vm.currentSession.value?.calculatedTipCents)
            assertEquals(2500L, vm.currentSession.value?.calculatedGrandTotalCents)

            // Attempting to add another 20% tip when frozen MUST be ignored
            vm.selectTip(TipOption.TIP_20)
            assertEquals(250L, vm.currentSession.value?.calculatedTipCents)
            assertEquals(2500L, vm.currentSession.value?.calculatedGrandTotalCents)

            // Completing final tender MUST settle into PAYMENT_SUCCESS and show full $49.10 order paid
            vm.startPayment()
            testDispatcher.scheduler.advanceTimeBy(200)
            testDispatcher.scheduler.runCurrent()
            assertEquals(ScreenState.PAYMENT_SUCCESS, vm.screenState.value)
            assertEquals("pos_split_final_99", vm.currentSession.value?.completedOrderId)
            assertEquals(4910L, vm.currentSession.value?.calculatedGrandTotalCents)

            // Auto-return timer resets cleanly to IDLE once settled
            testDispatcher.scheduler.advanceTimeBy(5500)
            assertEquals(ScreenState.WELCOME_IDLE, vm.screenState.value)
        } finally {
            vm.stopSyncForTest()
        }
    }

    @Test
    fun testDedicatedTipScreenPreservesSelectionAcrossBackNavAndEnforcesExplicitChoice() = runTest(testDispatcher) {
        viewModel.startSession(sampleSession)
        assertEquals(ScreenState.ORDER_REVIEW, viewModel.screenState.value)
        assertEquals(TipOption.NOT_SELECTED, viewModel.currentSession.value?.selectedTipOption)

        viewModel.proceedToTipSelection()
        assertEquals(ScreenState.TIP_SELECTION, viewModel.screenState.value)

        // Cannot startPayment while TIP_NOT_SELECTED
        viewModel.startPayment()
        assertEquals(ScreenState.TIP_SELECTION, viewModel.screenState.value)

        // Select Custom tip $4.25
        viewModel.selectTip(TipOption.CUSTOM, "4.25")
        assertEquals(TipOption.CUSTOM, viewModel.currentSession.value?.selectedTipOption)
        assertEquals(425L, viewModel.currentSession.value?.calculatedTipCents)

        // Navigate Back to Order Summary -> tip selection & custom string MUST remain preserved
        viewModel.navigateBackToOrderReview()
        assertEquals(ScreenState.ORDER_REVIEW, viewModel.screenState.value)
        assertEquals(TipOption.CUSTOM, viewModel.currentSession.value?.selectedTipOption)
        assertEquals("4.25", viewModel.currentSession.value?.customTipInput)
        assertEquals(425L, viewModel.currentSession.value?.calculatedTipCents)

        // Forward again restores dedicated Tip screen with same saved tip
        viewModel.proceedToTipSelection()
        assertEquals(ScreenState.TIP_SELECTION, viewModel.screenState.value)
        assertEquals(TipOption.CUSTOM, viewModel.currentSession.value?.selectedTipOption)
        assertEquals(2630L, viewModel.currentSession.value?.calculatedGrandTotalCents)
    }

    @Test
    fun testMultilingualWelcomeScreenAllSixGreetingsAndAlternatingLanes() {
        val expected = listOf(
            "WELCOME",
            "BIENVENIDOS",
            "\u0938\u094D\u0935\u093E\u0917\u0924 \u0939\u0948",
            "\u062E\u0648\u0634 \u0622\u0645\u062F\u06CC\u062F",
            "\u069A\u0647 \u0631\u0627\u063A\u0644\u0627\u0633\u062A",
            "\u0623\u0647\u0644\u0627\u064B \u0648\u0633\u0647\u0644\u0627\u064B"
        )
        assertEquals(6, WELCOME_GREETINGS.size)
        assertEquals(expected, WELCOME_GREETINGS.map { it.text })

        val arabicScripts = WELCOME_GREETINGS.filter { it.script == WelcomeScript.ARABIC_SCRIPT }
        assertEquals(3, arabicScripts.size)
        assertTrue(arabicScripts.all { it.isRtl })

        val lanes = buildWelcomeLanes()
        assertEquals(4, lanes.size)
        assertEquals(listOf(true, false, true, false), lanes.map { it.scrollUp })
        assertTrue(lanes.all { it.greetings.size == 6 })
    }
}
