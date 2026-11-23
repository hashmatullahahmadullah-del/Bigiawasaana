package com.bigiawasaana.pos.customer.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.bigiawasaana.pos.customer.model.*
import com.bigiawasaana.pos.customer.sync.PaymentTapResult
import com.bigiawasaana.pos.customer.sdk.SimulatedSquarePaymentsSdkBridge
import com.bigiawasaana.pos.customer.sdk.SquarePaymentResult
import com.bigiawasaana.pos.customer.sdk.SquarePaymentsSdkBridge
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlin.math.roundToLong

/**
 * BIGI AWASAANA CUSTOMER TERMINAL — VIEWMODEL & STATE ENGINE
 * Build 11: Promotional Pre-Payment Offer, In-Place Tip Selection, and One-Screen Checkout
 */
class CustomerTerminalViewModel(
    val paymentSdkBridge: SquarePaymentsSdkBridge = SimulatedSquarePaymentsSdkBridge()
) : ViewModel() {

    private val _screenState = MutableStateFlow(ScreenState.WELCOME_IDLE)
    val screenState: StateFlow<ScreenState> = _screenState.asStateFlow()

    private val _currentSession = MutableStateFlow<CheckoutSession?>(null)
    val currentSession: StateFlow<CheckoutSession?> = _currentSession.asStateFlow()

    private val _deviceId = MutableStateFlow("pixel8a_terminal_01")
    val deviceId: StateFlow<String> = _deviceId.asStateFlow()

    private val _pairedRegisterId = MutableStateFlow("reg_front_01")
    val pairedRegisterId: StateFlow<String> = _pairedRegisterId.asStateFlow()

    private val _isPaired = MutableStateFlow(true)
    val isPaired: StateFlow<Boolean> = _isPaired.asStateFlow()

    private val _isOnline = MutableStateFlow(true)
    val isOnline: StateFlow<Boolean> = _isOnline.asStateFlow()

    private val _remainingSeconds = MutableStateFlow(480) // 8 min TTL
    val remainingSeconds: StateFlow<Int> = _remainingSeconds.asStateFlow()

    private val _lastPaymentResult = MutableStateFlow<SquarePaymentResult?>(null)
    val lastPaymentResult: StateFlow<SquarePaymentResult?> = _lastPaymentResult.asStateFlow()

    private val _pairingError = MutableStateFlow<String?>(null)
    val pairingError: StateFlow<String?> = _pairingError.asStateFlow()

    private val _isPairingLoading = MutableStateFlow(false)
    val isPairingLoading: StateFlow<Boolean> = _isPairingLoading.asStateFlow()

    private val _eligibleDrinks = MutableStateFlow<List<EligibleDrink>>(emptyList())
    val eligibleDrinks: StateFlow<List<EligibleDrink>> = _eligibleDrinks.asStateFlow()

    private var sessionTimerJob: Job? = null
    private var syncJob: Job? = null
    private var tipSyncJob: Job? = null
    private var currentTipRevision = 0
    private var acknowledgedTipRevision = 0
    var syncEngine: com.bigiawasaana.pos.customer.sync.PosTerminalSyncEngine? = null

    init {
        viewModelScope.launch {
            paymentSdkBridge.initializeDeviceAttestation()
        }
    }

    fun authorizeSquareSdk() {
        viewModelScope.launch {
            try {
                val engine = syncEngine ?: return@launch
                val authResult = engine.requestSdkAuthorization()
                if (authResult is com.bigiawasaana.pos.customer.sync.SdkAuthResult.Success) {
                    val bridge = paymentSdkBridge as? com.bigiawasaana.pos.customer.sdk.SquareSandboxPaymentsBridge
                    bridge?.authorizeSdk(authResult.accessToken, authResult.locationId)
                }
            } catch (e: Exception) {
                android.util.Log.w("CustomerTerminalVM", "Square SDK authorization: ${e.message}")
            }
        }
    }

    /**
     * Starts background polling for orders pushed from the Chromebook cashier POS.
     */
    fun startLiveSync(engine: com.bigiawasaana.pos.customer.sync.PosTerminalSyncEngine) {
        this.syncEngine = engine
        authorizeSquareSdk()

        // Fetch eligible drinks on sync startup
        viewModelScope.launch {
            try {
                val drinks = engine.fetchEligibleDrinks()
                _eligibleDrinks.value = drinks
            } catch (_: Exception) {}
        }

        syncJob?.cancel()
        syncJob = viewModelScope.launch {
            var consecutiveIdleCount = 0
            while (true) {
                try {
                    when (val pollResult = engine.pollSession()) {
                        is SessionPollResult.Active -> {
                            consecutiveIdleCount = 0
                            val activeSession = pollResult.session
                            val current = _currentSession.value
                            if (activeSession.status == "CANCELLED" || activeSession.lines.isEmpty()) {
                                if (current != null) {
                                    resetToIdle()
                                }
                            } else if (current == null) {
                                startSession(activeSession)
                            } else {
                                val prevPromo = current.promotionState.approvalStatus
                                val newPromo = activeSession.promotionState.approvalStatus
                                if (current.quoteVersion != activeSession.quoteVersion ||
                                    current.lines.size != activeSession.lines.size ||
                                    prevPromo != newPromo) {
                                    onSessionUpdated(activeSession)
                                }
                                if (activeSession.status == "PAYMENT_SUCCESS" && _screenState.value != ScreenState.PAYMENT_SUCCESS) {
                                    _screenState.value = ScreenState.PAYMENT_SUCCESS
                                }
                            }
                        }
                        is SessionPollResult.Idle -> {
                            consecutiveIdleCount++
                            // Only reset after 3 consecutive explicit server Idle confirmations (~1.5s)
                            if (consecutiveIdleCount >= 3 && _currentSession.value != null &&
                                _screenState.value != ScreenState.PAYMENT_PROCESSING &&
                                _screenState.value != ScreenState.PAYMENT_SUCCESS) {
                                resetToIdle()
                            }
                        }
                        is SessionPollResult.Error -> {
                            // Transient network error - never disturb active customer checkout
                            consecutiveIdleCount = 0
                        }
                    }
                    engine.sendHeartbeat(_isOnline.value)
                } catch (e: Exception) {
                    // Ignore transient network errors
                }
                delay(500) // Fast 500ms polling for live interactive responsiveness
            }
        }
    }

    // ─── SESSION LIFECYCLE ──────────────────────────────────────────────────────

    /**
     * Cashier registers an incoming order on the customer screen.
     */
    fun startSession(session: CheckoutSession) {
        sessionTimerJob?.cancel()
        tipSyncJob?.cancel()
        _lastPaymentResult.value = null
        currentTipRevision = 0
        acknowledgedTipRevision = 0

        // Default tip is NO_TIP
        val updated = recalculateFinancials(session, TipOption.NO_TIP, "")
        _currentSession.value = updated
        _remainingSeconds.value = 480 // 8 minutes

        // Build 11: Dedicated promotion screen appears first unless already approved or bypassed
        if (session.promotionState.approvalStatus == PromotionApprovalStatus.APPROVED ||
            session.status == "ORDER_REVIEW") {
            _screenState.value = ScreenState.ORDER_REVIEW
        } else {
            _screenState.value = ScreenState.PROMOTION
        }

        startSessionTimer()
    }

    /**
     * Called when cashier on Chromebook modifies cart or approves promotion.
     */
    fun onSessionUpdated(updatedSession: CheckoutSession) {
        val current = _currentSession.value ?: return
        if (current.sessionId != updatedSession.sessionId) return

        val fresh = recalculateFinancials(updatedSession, current.selectedTipOption, current.customTipInput)
        _currentSession.value = fresh.copy(
            promotionState = updatedSession.promotionState,
            appliedRewardLabel = updatedSession.appliedRewardLabel
        )
    }

    /**
     * Called when cashier on Chromebook cancels customer session.
     */
    fun onSessionCancelled(sessionId: String) {
        if (_currentSession.value?.sessionId == sessionId) {
            resetToIdle()
        }
    }

    private fun startSessionTimer() {
        sessionTimerJob = viewModelScope.launch {
            while (_remainingSeconds.value > 0) {
                delay(1000)
                _remainingSeconds.update { it - 1 }
                if (_remainingSeconds.value <= 0) {
                    onSessionExpired()
                    break
                }
            }
        }
    }

    private fun onSessionExpired() {
        sessionTimerJob?.cancel()
        _screenState.value = ScreenState.SESSION_EXPIRED
    }

    // ─── PROMOTION SELECTION & APPROVAL WORKFLOW ───────────────────────────────

    fun selectPromotionType(type: PromotionRewardType) {
        android.util.Log.d("CustomerTerminalVM", "selectPromotionType: $type")
        val s = _currentSession.value ?: return
        if (type == PromotionRewardType.NONE) {
            skipPromotion()
            return
        }

        val currentP = s.promotionState
        _currentSession.value = s.copy(
            promotionState = currentP.copy(
                selectedType = type,
                approvalStatus = PromotionApprovalStatus.IDLE,
                rejectionMessage = ""
            )
        )

        // Automatically submit $2 OFF for cashier approval and immediately advance to checkout
        if (type == PromotionRewardType.DISCOUNT_2) {
            submitPromotionForApproval(PromotionRewardType.DISCOUNT_2, "", "", 0.0)
            _screenState.value = ScreenState.ORDER_REVIEW
        }
    }

    fun selectFreeDrink(drink: EligibleDrink) {
        val s = _currentSession.value ?: return
        val currentP = s.promotionState
        _currentSession.value = s.copy(
            promotionState = currentP.copy(
                selectedType = PromotionRewardType.FREE_DRINK,
                selectedDrinkId = drink.id,
                selectedDrinkName = drink.name,
                selectedDrinkPrice = drink.price,
                approvalStatus = PromotionApprovalStatus.PENDING_APPROVAL,
                rejectionMessage = ""
            )
        )
        submitPromotionForApproval(PromotionRewardType.FREE_DRINK, drink.id, drink.name, drink.price)
        _screenState.value = ScreenState.ORDER_REVIEW
    }

    fun submitPromotionForApproval(
        type: PromotionRewardType,
        drinkId: String,
        drinkName: String,
        drinkPrice: Double
    ) {
        val s = _currentSession.value ?: return
        _currentSession.value = s.copy(
            promotionState = s.promotionState.copy(
                selectedType = type,
                selectedDrinkId = drinkId,
                selectedDrinkName = drinkName,
                selectedDrinkPrice = drinkPrice,
                approvalStatus = PromotionApprovalStatus.PENDING_APPROVAL,
                rejectionMessage = ""
            )
        )
        viewModelScope.launch {
            try {
                syncEngine?.requestPromotion(
                    sessionId = s.sessionId,
                    type = type.code,
                    drinkId = drinkId,
                    drinkName = drinkName,
                    drinkPrice = drinkPrice
                )
            } catch (_: Exception) {}
        }
    }

    fun cancelPendingPromotion() {
        val s = _currentSession.value ?: return
        _currentSession.value = s.copy(
            promotionState = PromotionState()
        )
        viewModelScope.launch {
            try {
                syncEngine?.cancelPromotion(s.sessionId)
            } catch (_: Exception) {}
        }
    }

    fun skipPromotion() {
        val s = _currentSession.value ?: return
        _currentSession.value = s.copy(
            promotionState = PromotionState(selectedType = PromotionRewardType.NONE)
        )
        viewModelScope.launch {
            try {
                syncEngine?.cancelPromotion(s.sessionId)
            } catch (_: Exception) {}
        }
        _screenState.value = ScreenState.ORDER_REVIEW
    }

    fun proceedToOrderReview() {
        _screenState.value = ScreenState.ORDER_REVIEW
    }

    fun navigateBackToPromotion() {
        _screenState.value = ScreenState.PROMOTION
    }

    // ─── TIP SELECTION & IN-PLACE PRE-TAX FINANCIAL LOGIC ───────────────────────

    fun selectTip(option: TipOption, customTipString: String = "") {
        val session = _currentSession.value ?: return
        val updated = recalculateFinancials(session, option, customTipString)
        currentTipRevision++
        val targetRevision = currentTipRevision
        _currentSession.value = updated.copy(tipRevision = targetRevision)

        // Sync confirmed tip to backend / Chromebook POS immediately with monotonically increasing revisions
        tipSyncJob?.cancel()
        tipSyncJob = viewModelScope.launch {
            try {
                val tipType = when (option) {
                    TipOption.NO_TIP -> "no_tip"
                    TipOption.TIP_10 -> "10%"
                    TipOption.TIP_15 -> "15%"
                    TipOption.TIP_18 -> "18%"
                    TipOption.TIP_20 -> "20%"
                    TipOption.CUSTOM -> "custom"
                }
                val customVal = customTipString.toDoubleOrNull() ?: 0.0
                val result = syncEngine?.confirmTip(
                    sessionId = session.sessionId,
                    tipType = tipType,
                    customAmount = customVal,
                    quoteVersion = session.quoteVersion,
                    tipRevision = targetRevision
                )
                if (result is com.bigiawasaana.pos.customer.sync.TipConfirmResult.Success) {
                    acknowledgedTipRevision = result.tipRevision
                    _currentSession.update {
                        it?.copy(
                            paymentNonce = result.paymentNonce,
                            tipRevision = result.tipRevision
                        )
                    }
                }
            } catch (e: Exception) {
                // Ignore transient network errors
            }
        }
    }

    fun startPayment() {
        val session = _currentSession.value ?: return
        if (_screenState.value == ScreenState.PAYMENT_PROCESSING) return

        _screenState.value = ScreenState.PAYMENT_PROCESSING

        viewModelScope.launch {
            // 1. Notify POS backend that payment authorization is actively processing
            try {
                syncEngine?.notifyPaymentProcessing(session.sessionId)
            } catch (_: Exception) {}

            // 2. Wait for in-flight tip sync to ensure latest revision is confirmed
            try {
                tipSyncJob?.join()
            } catch (_: Exception) {}

            val latestSession = _currentSession.value ?: session
            val result = paymentSdkBridge.executePayment(latestSession, true)
            _lastPaymentResult.value = result

            when (result) {
                is SquarePaymentResult.Success -> {
                    sessionTimerJob?.cancel()
                    val tapResult = syncEngine?.completeSquarePayment(latestSession.sessionId, latestSession.paymentNonce, result)
                    if (tapResult is PaymentTapResult.Success) {
                        _currentSession.update {
                            it?.copy(completedOrderId = tapResult.orderId)
                        }
                    } else {
                        _currentSession.update {
                            it?.copy(completedOrderId = "pos_${result.orderId}")
                        }
                    }
                    _screenState.value = ScreenState.PAYMENT_SUCCESS
                }
                is SquarePaymentResult.Failure -> {
                    syncEngine?.completeSquarePayment(latestSession.sessionId, latestSession.paymentNonce, result)
                    _currentSession.update {
                        it?.copy(paymentErrorReason = result.errorMessage)
                    }
                    _screenState.value = ScreenState.PAYMENT_FAILURE
                }
                is SquarePaymentResult.Canceled -> {
                    _screenState.value = ScreenState.ORDER_REVIEW
                }
            }
        }
    }

    fun requestEditOrder() {
        val session = _currentSession.value ?: return
        viewModelScope.launch {
            try {
                syncEngine?.notifyEditOrder(session.sessionId)
            } catch (_: Exception) {}
        }
    }

    /**
     * Calculates pre-tax tip and grand total with strict mathematical precision.
     * Tips are calculated on `discountedSubtotalCents` ONLY.
     * CDTFA 10.25% Sales tax is added afterward.
     * Custom tips are clamped strictly between $0.00 and $100.00.
     */
    fun recalculateFinancials(
        session: CheckoutSession,
        option: TipOption,
        customInput: String
    ): CheckoutSession {
        val subtotalCents = session.financials.discountedSubtotalCents
        val taxCents = session.financials.salesTaxCents

        val tipCents: Long = when (option) {
            TipOption.NO_TIP -> 0L
            TipOption.TIP_10 -> (subtotalCents * 0.10).roundToLong()
            TipOption.TIP_15 -> (subtotalCents * 0.15).roundToLong()
            TipOption.TIP_18 -> (subtotalCents * 0.18).roundToLong()
            TipOption.TIP_20 -> (subtotalCents * 0.20).roundToLong()
            TipOption.CUSTOM -> {
                val clean = customInput.replace("$", "").trim()
                val parsedDouble = clean.toDoubleOrNull() ?: 0.0
                val parsedCents = (parsedDouble * 100).roundToLong()
                parsedCents.coerceIn(0L, 10000L)
            }
        }

        val grandTotalCents = subtotalCents + taxCents + tipCents

        val updatedFinancials = session.financials.copy(
            tipCents = tipCents,
            tipAmount = tipCents / 100.0,
            grandTotalCents = grandTotalCents,
            grandTotal = grandTotalCents / 100.0
        )

        return session.copy(
            selectedTipOption = option,
            customTipInput = customInput,
            calculatedTipCents = tipCents,
            calculatedGrandTotalCents = grandTotalCents,
            financials = updatedFinancials
        )
    }

    // ─── SIMULATION & FALLBACK ──────────────────────────────────────────────────

    fun processSimulatedNfcTap(shouldSucceed: Boolean) {
        val session = _currentSession.value ?: return
        _screenState.value = ScreenState.PAYMENT_PROCESSING

        viewModelScope.launch {
            delay(1200)
            val result = syncEngine?.completeSimulatedPayment(
                sessionId = session.sessionId,
                paymentNonce = session.paymentNonce,
                shouldSucceed = shouldSucceed
            ) ?: (if (shouldSucceed) PaymentTapResult.Success("sim_test_order", true) else PaymentTapResult.Declined("Simulated card declined"))

            if (result is PaymentTapResult.Success) {
                sessionTimerJob?.cancel()
                _lastPaymentResult.value = com.bigiawasaana.pos.customer.sdk.SquarePaymentResult.Success(
                    paymentId = "pay_sim_ok",
                    orderId = result.orderId,
                    authorizationCode = "AUTH_SIM_OK",
                    cardBrand = "VISA",
                    lastFour = "4242",
                    entryMethod = "CONTACTLESS_TAP",
                    totalMoneyCents = session.calculatedGrandTotalCents,
                    tipMoneyCents = session.calculatedTipCents
                )
                _currentSession.update { it?.copy(completedOrderId = result.orderId) }
                _screenState.value = ScreenState.PAYMENT_SUCCESS
            } else if (result is PaymentTapResult.Declined) {
                _lastPaymentResult.value = com.bigiawasaana.pos.customer.sdk.SquarePaymentResult.Failure(
                    errorCode = "DECLINED",
                    errorMessage = result.reason,
                    isRetryable = true
                )
                _currentSession.update { it?.copy(paymentErrorReason = result.reason) }
                _screenState.value = ScreenState.PAYMENT_FAILURE
            }
        }
    }

    fun retryPaymentAfterFailure() {
        _screenState.value = ScreenState.ORDER_REVIEW
    }

    fun proceedToReceiptSelection() {
        _screenState.value = ScreenState.RECEIPT_SELECTION
    }

    fun selectReceipt(choice: ReceiptChoice, contact: String = "") {
        _currentSession.update {
            it?.copy(receiptChoice = choice, receiptContact = contact)
        }
        viewModelScope.launch {
            delay(2500)
            resetToIdle()
        }
    }

    fun resetToIdle() {
        sessionTimerJob?.cancel()
        _currentSession.value = null
        _lastPaymentResult.value = null
        _remainingSeconds.value = 480
        _screenState.value = ScreenState.WELCOME_IDLE
        viewModelScope.launch {
            try {
                syncEngine?.resetSessionOnServer()
            } catch (_: Exception) {}
        }
    }

    // ─── PAIRING ────────────────────────────────────────────────────────────────

    fun openPairingScreen() {
        _pairingError.value = null
        _screenState.value = ScreenState.PAIRING_CODE_ENTRY
    }

    fun cancelPairing() {
        _pairingError.value = null
        _screenState.value = ScreenState.WELCOME_IDLE
    }

    fun submitPairingCode(
        code: String,
        secureStorage: com.bigiawasaana.pos.customer.security.SecureDeviceStorage
    ) {
        if (code.length != 6) {
            _pairingError.value = "Enter complete 6-digit code displayed on register."
            return
        }

        _isPairingLoading.value = true
        _pairingError.value = null

        viewModelScope.launch {
            val engine = syncEngine
            if (engine == null) {
                _isPairingLoading.value = false
                _pairingError.value = "Sync engine unavailable."
                return@launch
            }

            val result = engine.pairDevice(code)
            _isPairingLoading.value = false

            when (result) {
                is com.bigiawasaana.pos.customer.sync.PairResult.Success -> {
                    secureStorage.saveDeviceCredentials(
                        deviceId = engine.deviceId,
                        deviceAuthToken = result.deviceAuthToken,
                        registerId = result.authorizedRegisterId
                    )
                    _isPaired.value = true
                    _pairedRegisterId.value = result.authorizedRegisterId
                    _screenState.value = ScreenState.WELCOME_IDLE
                }
                is com.bigiawasaana.pos.customer.sync.PairResult.Failure -> {
                    _pairingError.value = result.error
                }
            }
        }
    }

    fun setPairingStatus(isPaired: Boolean, registerId: String) {
        _isPaired.value = isPaired
        _pairedRegisterId.value = registerId
        if (!isPaired) {
            resetToIdle()
            _screenState.value = ScreenState.WAITING_FOR_CASHIER
        }
    }

    override fun onCleared() {
        super.onCleared()
        sessionTimerJob?.cancel()
    }
}
