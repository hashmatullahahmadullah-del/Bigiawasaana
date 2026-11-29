package com.bigiawasaana.pos.customer.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.bigiawasaana.pos.customer.model.*
import com.bigiawasaana.pos.customer.sdk.SimulatedSquarePaymentsSdkBridge
import com.bigiawasaana.pos.customer.sdk.SquarePaymentResult
import com.bigiawasaana.pos.customer.sdk.SquarePaymentsSdkBridge
import com.bigiawasaana.pos.customer.sync.PaymentTapResult
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID
import kotlin.math.roundToLong

/**
 * BIGI AWASAANA CUSTOMER TERMINAL — VIEWMODEL & STATE ENGINE (V2)
 * Unified Checkout Flow:
 * IDLE -> OPTIONAL PROMOTION -> ORDER + TIP + PAY -> SQUARE PAYMENT -> PAYMENT APPROVED -> IDLE
 */
class CustomerTerminalViewModel(
    val paymentSdkBridge: SquarePaymentsSdkBridge = SimulatedSquarePaymentsSdkBridge(),
    val autoReturnDelaySeconds: Int = 5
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

    private val _autoReturnSecondsLeft = MutableStateFlow<Int?>(null)
    val autoReturnSecondsLeft: StateFlow<Int?> = _autoReturnSecondsLeft.asStateFlow()

    private val _customTipWarning = MutableStateFlow<String?>(null)
    val customTipWarning: StateFlow<String?> = _customTipWarning.asStateFlow()

    private val _lastPaymentResult = MutableStateFlow<SquarePaymentResult?>(null)
    val lastPaymentResult: StateFlow<SquarePaymentResult?> = _lastPaymentResult.asStateFlow()

    private val _pairingError = MutableStateFlow<String?>(null)
    val pairingError: StateFlow<String?> = _pairingError.asStateFlow()

    private val _isPairingLoading = MutableStateFlow(false)
    val isPairingLoading: StateFlow<Boolean> = _isPairingLoading.asStateFlow()

    private val _eligibleDrinks = MutableStateFlow<List<EligibleDrink>>(emptyList())
    val eligibleDrinks: StateFlow<List<EligibleDrink>> = _eligibleDrinks.asStateFlow()

    private var sessionTimerJob: Job? = null
    private var autoReturnJob: Job? = null
    private var syncJob: Job? = null
    private var tipSyncJob: Job? = null
    private var currentTipRevision = 0
    private var acknowledgedTipRevision = 0
    private var dismissedCompletedSessionId: String? = null
    private var pendingVerifiedPayment: Pair<String, SquarePaymentResult.Success>? = null
    private var recoveryJob: Job? = null
    @Volatile
    private var isPaymentSdkInFlight: Boolean = false
    private var lastRecoveredProcessingKey: String? = null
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

    fun refreshEligibleDrinks() {
        val engine = syncEngine ?: return
        viewModelScope.launch {
            try {
                val drinks = engine.fetchEligibleDrinks()
                if (drinks.isNotEmpty()) _eligibleDrinks.value = drinks
            } catch (_: Exception) {}
        }
    }

    /**
     * Starts background polling for orders pushed from the Cashier Pixel POS.
     */
    fun startLiveSync(engine: com.bigiawasaana.pos.customer.sync.PosTerminalSyncEngine) {
        this.syncEngine = engine
        _deviceId.value = engine.deviceId
        authorizeSquareSdk()
        refreshEligibleDrinks()

        syncJob?.cancel()
        syncJob = viewModelScope.launch {
            var consecutiveIdleCount = 0
            var consecutivePollErrors = 0
            var loopCount = 0
            while (true) {
                var heartbeatThisCycle = false
                try {
                    when (val pollResult = engine.pollSession()) {
                        is SessionPollResult.Active -> {
                            consecutiveIdleCount = 0
                            consecutivePollErrors = 0
                            _isOnline.value = true
                            val activeSession = pollResult.session
                            val current = _currentSession.value
                            val currentScreen = _screenState.value

                            // Ignore a completed session that the customer terminal already returned to idle from
                            if (activeSession.sessionId.isNotBlank() && activeSession.sessionId == dismissedCompletedSessionId) {
                                // Stay idle until a genuinely new sessionId starts
                            } else if (activeSession.status == "CANCELLED" || activeSession.lines.isEmpty()) {
                                if (current != null &&
                                    !isPaymentSdkInFlight &&
                                    currentScreen != ScreenState.PAYMENT_SUCCESS
                                ) {
                                    resetToIdle(markCompletedDismissed = false)
                                }
                            } else if (current == null) {
                                // Only exit IDLE once cashier sends order (WAITING_FOR_TIP / READY_FOR_PAYMENT / PROMOTION) or recovering locked payment
                                val isDraftOnly = activeSession.status == "DRAFT"
                                val isAlreadyDone = activeSession.status == "PAYMENT_SUCCESS" || activeSession.status == "CLOSED"
                                if (!isDraftOnly && !isAlreadyDone) {
                                    startSession(activeSession)
                                }
                            } else if (current.sessionId != activeSession.sessionId) {
                                // Brand-new customer session arrived while previous non-processing session was present
                                val canSwitch = !isPaymentSdkInFlight &&
                                    currentScreen != ScreenState.PAYMENT_PROCESSING &&
                                    activeSession.status != "DRAFT" &&
                                    activeSession.status != "PAYMENT_SUCCESS"
                                if (canSwitch) {
                                    startSession(activeSession)
                                }
                            } else {
                                val newActiveSplit = activeSession.paymentLedger?.activeSplitTender
                                val curActiveSplit = current.paymentLedger?.activeSplitTender
                                if (currentScreen == ScreenState.PAYMENT_PROCESSING && !isPaymentSdkInFlight) {
                                    when (activeSession.status) {
                                        "PAYMENT_SUCCESS" -> {
                                            sessionTimerJob?.cancel()
                                            _currentSession.update {
                                                it?.copy(
                                                    completedOrderId = activeSession.completedOrderId,
                                                    paymentLedger = activeSession.paymentLedger
                                                )
                                            }
                                            _screenState.value = ScreenState.PAYMENT_SUCCESS
                                            startAutoReturnToIdle(activeSession.sessionId)
                                        }
                                        "PAYMENT_DECLINED" -> {
                                            _currentSession.update {
                                                it?.copy(
                                                    paymentErrorReason = activeSession.paymentErrorReason.ifBlank {
                                                        "Card payment did not complete. Try again or ask cashier."
                                                    },
                                                    paymentVerificationPending = false,
                                                    paymentLedger = activeSession.paymentLedger
                                                )
                                            }
                                            _screenState.value = ScreenState.PAYMENT_FAILURE
                                        }
                                        "PARTIALLY_PAID" -> {
                                            val lastOk = activeSession.paymentLedger?.tenders?.lastOrNull {
                                                it.status == "AUTHORIZED" || it.status == "CAPTURED"
                                            }
                                            _currentSession.value = activeSession.copy(lastPartialTenderApproved = lastOk)
                                            _screenState.value = ScreenState.PARTIAL_PAYMENT_APPROVED
                                        }
                                        "SPLIT_CARD_PAYMENT" -> {
                                            startSession(activeSession)
                                        }
                                        "READY_FOR_PAYMENT", "WAITING_FOR_TIP" -> {
                                            _screenState.value = ScreenState.ORDER_REVIEW
                                        }
                                    }
                                } else if (activeSession.status == "PAYMENT_SUCCESS" && currentScreen != ScreenState.PAYMENT_SUCCESS && !isPaymentSdkInFlight) {
                                    sessionTimerJob?.cancel()
                                    _currentSession.value = activeSession
                                    _screenState.value = ScreenState.PAYMENT_SUCCESS
                                    startAutoReturnToIdle(activeSession.sessionId)
                                } else if (newActiveSplit != null && curActiveSplit?.tenderId != newActiveSplit.tenderId && !isPaymentSdkInFlight) {
                                    startSession(activeSession)
                                } else if (activeSession.status == "PARTIALLY_PAID" && newActiveSplit == null && currentScreen != ScreenState.PARTIAL_PAYMENT_APPROVED && !isPaymentSdkInFlight) {
                                    val lastOk = activeSession.paymentLedger?.tenders?.lastOrNull {
                                        it.status == "AUTHORIZED" || it.status == "CAPTURED"
                                    }
                                    _currentSession.value = activeSession.copy(lastPartialTenderApproved = lastOk)
                                    _screenState.value = ScreenState.PARTIAL_PAYMENT_APPROVED
                                } else {
                                    val promoChanged = current.promotionState != activeSession.promotionState ||
                                        current.appliedRewardLabel != activeSession.appliedRewardLabel
                                    val splitChanged = current.paymentLedger?.remainingBalanceCents != activeSession.paymentLedger?.remainingBalanceCents ||
                                        current.paymentLedger?.tenders?.size != activeSession.paymentLedger?.tenders?.size ||
                                        current.paymentLedger?.tipMode != activeSession.paymentLedger?.tipMode ||
                                        curActiveSplit?.status != newActiveSplit?.status
                                    val contentChanged = current.quoteVersion != activeSession.quoteVersion ||
                                        current.cartRevision != activeSession.cartRevision ||
                                        current.lines != activeSession.lines ||
                                        current.financials.discountedSubtotalCents != activeSession.financials.discountedSubtotalCents ||
                                        current.financials.discountCents != activeSession.financials.discountCents ||
                                        current.status != activeSession.status ||
                                        promoChanged ||
                                        splitChanged
                                    if (contentChanged) {
                                        onSessionUpdated(activeSession)
                                    }
                                }
                            }
                            heartbeatThisCycle = (loopCount % 25 == 0)
                        }
                        is SessionPollResult.Idle -> {
                            consecutivePollErrors = 0
                            _isOnline.value = true
                            consecutiveIdleCount++
                            // Only reset after 3 consecutive explicit server Idle confirmations (~1.5s)
                            if (consecutiveIdleCount >= 3 && _currentSession.value != null &&
                                !isPaymentSdkInFlight &&
                                _screenState.value != ScreenState.PAYMENT_SUCCESS
                            ) {
                                resetToIdle(markCompletedDismissed = false)
                            }
                            heartbeatThisCycle = (loopCount % 30 == 0)
                        }
                        is SessionPollResult.Error -> {
                            consecutiveIdleCount = 0
                            consecutivePollErrors++
                            if (consecutivePollErrors >= 3) {
                                _isOnline.value = false
                            }
                        }
                    }
                    if (heartbeatThisCycle) {
                        engine.sendHeartbeat(true)
                    }
                } catch (_: Exception) {
                }
                loopCount++
                delay(if (consecutivePollErrors >= 3) 1000L else 500L)
            }
        }
    }

    // ─── SESSION LIFECYCLE ──────────────────────────────────────────────────────

    fun startSession(session: CheckoutSession) {
        sessionTimerJob?.cancel()
        autoReturnJob?.cancel()
        tipSyncJob?.cancel()
        _autoReturnSecondsLeft.value = null
        _lastPaymentResult.value = null
        _customTipWarning.value = null
        pendingVerifiedPayment = null
        currentTipRevision = session.tipRevision
        acknowledgedTipRevision = session.tipRevision

        // Reset dismissed marker when opening a fresh sessionId
        if (session.sessionId != dismissedCompletedSessionId) {
            dismissedCompletedSessionId = null
        }

        if (session.status == "PAYMENT_PROCESSING" || session.status == "PAYMENT_VERIFICATION_FAILED") {
            _currentSession.value = session
            _remainingSeconds.value = 480
            _screenState.value = ScreenState.PAYMENT_PROCESSING
            recoverProcessingSession(session)
            startSessionTimer()
            return
        }

        val activeSplit = session.paymentLedger?.activeSplitTender
        if (session.status == "PARTIALLY_PAID" && activeSplit == null) {
            val lastOk = session.paymentLedger?.tenders?.lastOrNull {
                it.status == "AUTHORIZED" || it.status == "CAPTURED"
            }
            _currentSession.value = session.copy(lastPartialTenderApproved = lastOk)
            _remainingSeconds.value = 480
            _screenState.value = ScreenState.PARTIAL_PAYMENT_APPROVED
            startSessionTimer()
            return
        }

        // Tip starts NOT_SELECTED at fresh session / split card start so Pay stays disabled until explicit choice
        val initialTipOpt = if (activeSplit != null) {
            if (!activeSplit.allowCustomerTip) TipOption.NO_TIP
            else when (activeSplit.selectedTipType) {
                "no_tip" -> TipOption.NO_TIP
                "10%" -> TipOption.TIP_10
                "15%" -> TipOption.TIP_15
                "18%" -> TipOption.TIP_18
                "20%" -> TipOption.TIP_20
                "custom" -> TipOption.CUSTOM
                else -> TipOption.NOT_SELECTED
            }
        } else if (session.financials.tipCents > 0L && session.status == "READY_FOR_PAYMENT") {
            TipOption.CUSTOM
        } else {
            TipOption.NOT_SELECTED
        }
        val initialCustomInput = if (initialTipOpt == TipOption.CUSTOM) {
            val cents = activeSplit?.tipCents ?: session.financials.tipCents
            String.format(java.util.Locale.US, "%.2f", cents / 100.0)
        } else ""
        val updated = recalculateFinancials(session, initialTipOpt, initialCustomInput)
        _currentSession.value = updated
        _remainingSeconds.value = 480

        // Refresh drink options/images asynchronously cleanly
        refreshEligibleDrinks()

        if (activeSplit != null ||
            session.promotionState.approvalStatus == PromotionApprovalStatus.APPROVED ||
            session.promotionState.approvalStatus == PromotionApprovalStatus.REJECTED ||
            session.status == "ORDER_REVIEW" ||
            session.status == "READY_FOR_PAYMENT" ||
            session.status == "SPLIT_CARD_PAYMENT"
        ) {
            _screenState.value = ScreenState.ORDER_REVIEW
        } else {
            _screenState.value = ScreenState.PROMOTION
        }

        startSessionTimer()
    }

    private fun recoverProcessingSession(session: CheckoutSession) {
        val recKey = "${session.sessionId}:${session.paymentAttemptId}"
        if (lastRecoveredProcessingKey == recKey) return
        lastRecoveredProcessingKey = recKey

        val engine = syncEngine ?: return
        recoveryJob?.cancel()
        recoveryJob = viewModelScope.launch {
            val outcome = engine.inspectAndUnlockPayment(
                sessionId = session.sessionId,
                paymentAttemptId = session.paymentAttemptId
            )
            if (isPaymentSdkInFlight || _currentSession.value?.sessionId != session.sessionId) return@launch

            when {
                outcome.status == "PAID" || outcome.status == "PAYMENT_SUCCESS" -> {
                    sessionTimerJob?.cancel()
                    _currentSession.update { it?.copy(completedOrderId = outcome.completedOrderId, paymentVerificationPending = false) }
                    _screenState.value = ScreenState.PAYMENT_SUCCESS
                    startAutoReturnToIdle(session.sessionId)
                }
                outcome.unlocked && outcome.status == "CANCELLED" -> {
                    resetToIdle(markCompletedDismissed = false)
                }
                outcome.unlocked && outcome.status == "PAYMENT_DECLINED" -> {
                    _currentSession.update {
                        it?.copy(
                            paymentErrorReason = outcome.message.ifBlank { "Previous card payment declined. Try again or ask cashier." },
                            paymentVerificationPending = false
                        )
                    }
                    _screenState.value = ScreenState.PAYMENT_FAILURE
                }
                outcome.unlocked && (outcome.status == "READY_FOR_PAYMENT" || outcome.status == "SPLIT_CARD_PAYMENT") -> {
                    _screenState.value = ScreenState.ORDER_REVIEW
                }
                outcome.status == "PARTIALLY_PAID" -> {
                    _screenState.value = if (session.paymentLedger?.activeSplitTender != null) {
                        ScreenState.ORDER_REVIEW
                    } else {
                        ScreenState.PARTIAL_PAYMENT_APPROVED
                    }
                }
                !outcome.verified -> {
                    _currentSession.update {
                        it?.copy(
                            paymentErrorReason = outcome.message.ifBlank { "Unable to verify previous payment. Tap Verify Payment." },
                            paymentVerificationPending = true
                        )
                    }
                    _screenState.value = ScreenState.PAYMENT_FAILURE
                }
            }
        }
    }

    fun onSessionUpdated(updatedSession: CheckoutSession) {
        val current = _currentSession.value ?: return
        if (current.sessionId != updatedSession.sessionId) return

        val subtotalOrQuoteChanged =
            current.financials.discountedSubtotalCents != updatedSession.financials.discountedSubtotalCents ||
                current.quoteVersion != updatedSession.quoteVersion

        val curActiveSplit = current.paymentLedger?.activeSplitTender
        val newActiveSplit = updatedSession.paymentLedger?.activeSplitTender
        val splitClearedWithoutPayment = curActiveSplit != null && newActiveSplit == null && updatedSession.status != "PAYMENT_SUCCESS"

        // Order updates invalidate stale tip selection if subtotal or quoteVersion changed, requiring re-confirmation
        val resetStaleTip = subtotalOrQuoteChanged &&
            current.selectedTipOption != TipOption.NOT_SELECTED &&
            newActiveSplit?.allowCustomerTip != false &&
            _screenState.value != ScreenState.PAYMENT_PROCESSING &&
            _screenState.value != ScreenState.PAYMENT_SUCCESS

        val effectiveOption = if (resetStaleTip) TipOption.NOT_SELECTED else current.selectedTipOption
        val effectiveCustom = if (resetStaleTip) "" else current.customTipInput

        val fresh = recalculateFinancials(updatedSession, effectiveOption, effectiveCustom)
        _currentSession.value = fresh.copy(
            promotionState = updatedSession.promotionState,
            appliedRewardLabel = updatedSession.appliedRewardLabel,
            paymentVerificationPending = current.paymentVerificationPending,
            lastPartialTenderApproved = current.lastPartialTenderApproved
        )

        if (splitClearedWithoutPayment && _screenState.value == ScreenState.TIP_SELECTION) {
            _screenState.value = ScreenState.ORDER_REVIEW
        } else if (resetStaleTip && _screenState.value == ScreenState.TIP_SELECTION) {
            // Reset tip nonce tracking so customer must re-select tip on updated total before paying
            currentTipRevision++
            acknowledgedTipRevision = 0
        }
    }

    fun onSessionCancelled(sessionId: String) {
        if (_currentSession.value?.sessionId == sessionId) {
            resetToIdle(markCompletedDismissed = false)
        }
    }

    private fun startSessionTimer() {
        sessionTimerJob?.cancel()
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

    private fun startAutoReturnToIdle(expectedSessionId: String) {
        autoReturnJob?.cancel()
        val delaySecs = autoReturnDelaySeconds.coerceAtLeast(1)
        _autoReturnSecondsLeft.value = delaySecs
        autoReturnJob = viewModelScope.launch {
            for (sec in delaySecs downTo 1) {
                if (_currentSession.value?.sessionId != expectedSessionId ||
                    _screenState.value != ScreenState.PAYMENT_SUCCESS
                ) {
                    _autoReturnSecondsLeft.value = null
                    return@launch
                }
                _autoReturnSecondsLeft.value = sec
                delay(1000)
            }
            if (_currentSession.value?.sessionId == expectedSessionId &&
                _screenState.value == ScreenState.PAYMENT_SUCCESS
            ) {
                resetToIdle(markCompletedDismissed = true)
            }
        }
    }

    // ─── PROMOTION SELECTION & APPROVAL WORKFLOW ───────────────────────────────

    fun selectPromotionType(type: PromotionRewardType) {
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

        if (type == PromotionRewardType.DISCOUNT_2) {
            submitPromotionForApproval(PromotionRewardType.DISCOUNT_2, "", "", 0.0)
            _screenState.value = ScreenState.ORDER_REVIEW
        }
    }

    fun selectFreeDrink(drink: EligibleDrink) {
        val s = _currentSession.value ?: return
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
        _currentSession.value = s.copy(promotionState = PromotionState())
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

    fun proceedToTipSelection() {
        val session = _currentSession.value ?: return
        val splitActive = session.paymentLedger?.activeSplitTender
        if (splitActive != null && !splitActive.allowCustomerTip) {
            startPayment()
        } else {
            _screenState.value = ScreenState.TIP_SELECTION
        }
    }

    fun navigateBackToOrderReview() {
        // Preserves current selectedTipOption & customTipInput so returning to Choose a Tip restores it
        _screenState.value = ScreenState.ORDER_REVIEW
    }

    // ─── TIP SELECTION & PRE-TAX CALCULATION (NEVER AUTO-NAVIGATES) ────────────

    fun selectTip(option: TipOption, customTipString: String = "") {
        val session = _currentSession.value ?: return
        val splitActive = session.paymentLedger?.activeSplitTender
        if (splitActive != null && !splitActive.allowCustomerTip) {
            return
        }
        val sanitizedCustom = if (option == TipOption.CUSTOM) {
            val res = CustomTipValidator.sanitizeInput(customTipString)
            _customTipWarning.value = res.warningMessage
            res.sanitizedText
        } else {
            _customTipWarning.value = null
            customTipString
        }

        val updated = recalculateFinancials(session, option, sanitizedCustom)
        currentTipRevision++
        val targetRevision = currentTipRevision
        _currentSession.value = updated.copy(tipRevision = targetRevision)

        syncTipSelectionToBackend(updated, option, sanitizedCustom, explicitRevision = targetRevision)
    }

    private fun syncTipSelectionToBackend(
        session: CheckoutSession,
        option: TipOption,
        customTipString: String,
        explicitRevision: Int? = null
    ) {
        val splitActive = session.paymentLedger?.activeSplitTender
        if (splitActive != null && !splitActive.allowCustomerTip) return

        val targetRevision = explicitRevision ?: (++currentTipRevision)
        val engine = syncEngine ?: return

        tipSyncJob?.cancel()
        tipSyncJob = viewModelScope.launch {
            try {
                val tipType = tipTypeCode(option)
                val customVal = if (option == TipOption.CUSTOM) {
                    CustomTipValidator.sanitizeInput(customTipString).tipCents / 100.0
                } else 0.0

                val result = if (splitActive != null) {
                    engine.confirmSplitCardTip(
                        sessionId = session.sessionId,
                        tenderId = splitActive.tenderId,
                        tipType = tipType,
                        customAmount = customVal.toString(),
                        tipRevision = targetRevision
                    )
                } else {
                    engine.confirmTip(
                        sessionId = session.sessionId,
                        tipType = tipType,
                        customAmount = customVal,
                        quoteVersion = session.quoteVersion,
                        tipRevision = targetRevision
                    )
                }
                if (result is com.bigiawasaana.pos.customer.sync.TipConfirmResult.Success) {
                    acknowledgedTipRevision = result.tipRevision
                    _currentSession.update { cur ->
                        if (cur != null && cur.sessionId == session.sessionId && cur.tipRevision <= result.tipRevision) {
                            val updatedLedger = cur.paymentLedger?.activeSplitTender?.let { active ->
                                if (splitActive != null && active.tenderId == splitActive.tenderId) {
                                    cur.paymentLedger.copy(
                                        activeSplitTender = active.copy(
                                            tipCents = result.tipCents,
                                            totalToTapCents = result.finalTotalCents,
                                            paymentNonce = result.paymentNonce,
                                            tipRevision = result.tipRevision
                                        )
                                    )
                                } else cur.paymentLedger
                            } ?: cur.paymentLedger
                            cur.copy(
                                paymentNonce = result.paymentNonce,
                                tipRevision = result.tipRevision,
                                paymentLedger = updatedLedger
                            )
                        } else cur
                    }
                }
            } catch (_: Exception) {}
        }
    }

    private fun tipTypeCode(option: TipOption): String = when (option) {
        TipOption.NOT_SELECTED -> "tip_not_selected"
        TipOption.NO_TIP -> "no_tip"
        TipOption.TIP_10 -> "10%"
        TipOption.TIP_15 -> "15%"
        TipOption.TIP_18 -> "18%"
        TipOption.TIP_20 -> "20%"
        TipOption.CUSTOM -> "custom"
    }

    // ─── PAYMENT INITIATION & SERVER VERIFICATION GATE ──────────────────────────

    fun startPayment() {
        val session = _currentSession.value ?: return
        if (_screenState.value == ScreenState.PAYMENT_PROCESSING) return
        val splitActiveGuard = session.paymentLedger?.activeSplitTender
        if (splitActiveGuard?.allowCustomerTip != false && session.selectedTipOption == TipOption.NOT_SELECTED) {
            return
        }

        // If a prior Square card charge succeeded on-device but backend confirmation stalled, reconcile instead of double charging
        val existingPending = pendingVerifiedPayment
        if (existingPending != null && existingPending.first == session.sessionId) {
            retryPaymentVerification()
            return
        }

        _screenState.value = ScreenState.PAYMENT_PROCESSING
        val splitActive = session.paymentLedger?.activeSplitTender
        val attemptId = splitActive?.paymentAttemptId?.takeIf { it.isNotBlank() }
            ?: UUID.randomUUID().toString().replace("-", "").take(45)
        _currentSession.update { it?.copy(paymentAttemptId = attemptId) }

        viewModelScope.launch {
            val engine = syncEngine
            if (engine != null) {
                try {
                    if (splitActive != null) {
                        engine.notifySplitCardStatus(session.sessionId, splitActive.tenderId, "PAYMENT_PROCESSING", attemptId)
                    } else {
                        engine.notifyPaymentProcessing(session.sessionId, attemptId)
                    }
                } catch (_: Exception) {}

                try {
                    tipSyncJob?.join()
                } catch (_: Exception) {}

                val latestBeforeNonce = _currentSession.value ?: session
                val latestSplit = latestBeforeNonce.paymentLedger?.activeSplitTender
                if (latestSplit != null) {
                    if (latestSplit.allowCustomerTip && (latestSplit.paymentNonce.isBlank() || acknowledgedTipRevision < currentTipRevision)) {
                        val customVal = if (latestBeforeNonce.selectedTipOption == TipOption.CUSTOM) {
                            latestBeforeNonce.calculatedTipCents / 100.0
                        } else 0.0
                        val nextRev = ++currentTipRevision
                        val tipRes = engine.confirmSplitCardTip(
                            sessionId = latestBeforeNonce.sessionId,
                            tenderId = latestSplit.tenderId,
                            tipType = tipTypeCode(latestBeforeNonce.selectedTipOption),
                            customAmount = customVal.toString(),
                            tipRevision = nextRev
                        )
                        if (tipRes is com.bigiawasaana.pos.customer.sync.TipConfirmResult.Success) {
                            acknowledgedTipRevision = tipRes.tipRevision
                            _currentSession.update { cur ->
                                val active = cur?.paymentLedger?.activeSplitTender
                                if (cur != null && active != null && active.tenderId == latestSplit.tenderId) {
                                    cur.copy(
                                        paymentNonce = tipRes.paymentNonce,
                                        tipRevision = tipRes.tipRevision,
                                        paymentLedger = cur.paymentLedger.copy(
                                            activeSplitTender = active.copy(
                                                tipCents = tipRes.tipCents,
                                                totalToTapCents = tipRes.finalTotalCents,
                                                paymentNonce = tipRes.paymentNonce,
                                                tipRevision = tipRes.tipRevision
                                            )
                                        )
                                    )
                                } else cur
                            }
                        }
                    }
                } else if (latestBeforeNonce.paymentNonce.isBlank() || acknowledgedTipRevision < currentTipRevision) {
                    val customVal = if (latestBeforeNonce.selectedTipOption == TipOption.CUSTOM) {
                        latestBeforeNonce.calculatedTipCents / 100.0
                    } else 0.0
                    val nextRev = ++currentTipRevision
                    val tipRes = engine.confirmTip(
                        sessionId = latestBeforeNonce.sessionId,
                        tipType = tipTypeCode(latestBeforeNonce.selectedTipOption),
                        customAmount = customVal,
                        quoteVersion = latestBeforeNonce.quoteVersion,
                        tipRevision = nextRev
                    )
                    if (tipRes is com.bigiawasaana.pos.customer.sync.TipConfirmResult.Success) {
                        acknowledgedTipRevision = tipRes.tipRevision
                        _currentSession.update {
                            it?.copy(
                                paymentNonce = tipRes.paymentNonce,
                                tipRevision = tipRes.tipRevision
                            )
                        }
                    }
                }
            }

            val latestSession = (_currentSession.value ?: session).copy(paymentAttemptId = attemptId)
            val latestActiveSplit = latestSession.paymentLedger?.activeSplitTender
            val result = try {
                isPaymentSdkInFlight = true
                paymentSdkBridge.executePayment(latestSession, true)
            } finally {
                isPaymentSdkInFlight = false
            }
            _lastPaymentResult.value = result

            when (result) {
                is SquarePaymentResult.Success -> {
                    sessionTimerJob?.cancel()
                    if (engine == null) {
                        // Offline unit test mode
                        _currentSession.update { it?.copy(completedOrderId = "pos_${result.orderId}") }
                        _screenState.value = ScreenState.PAYMENT_SUCCESS
                        startAutoReturnToIdle(latestSession.sessionId)
                    } else {
                        verifyBackendPayment(latestSession, result)
                    }
                }
                is SquarePaymentResult.Failure -> {
                    try {
                        if (latestActiveSplit != null) {
                            engine?.completeSplitCardPayment(
                                latestSession.sessionId,
                                latestActiveSplit.tenderId,
                                latestActiveSplit.paymentNonce,
                                result
                            )
                        } else {
                            engine?.completeSquarePayment(latestSession.sessionId, latestSession.paymentNonce, result)
                        }
                    } catch (_: Exception) {}
                    _currentSession.update { cur ->
                        val nextLedger = if (latestActiveSplit != null) {
                            cur?.paymentLedger?.copy(activeSplitTender = null)
                        } else cur?.paymentLedger
                        cur?.copy(
                            paymentErrorReason = result.errorMessage.takeIf { m -> !m.contains("{") } ?: "Card payment failed. Please retry.",
                            paymentVerificationPending = false,
                            paymentLedger = nextLedger
                        )
                    }
                    _screenState.value = ScreenState.PAYMENT_FAILURE
                }
                is SquarePaymentResult.Canceled -> {
                    try {
                        if (latestActiveSplit != null) {
                            engine?.notifySplitCardStatus(latestSession.sessionId, latestActiveSplit.tenderId, "READY_FOR_PAYMENT")
                        } else {
                            engine?.notifyPaymentCanceled(latestSession.sessionId)
                        }
                    } catch (_: Exception) {}
                    _screenState.value = if (latestActiveSplit?.allowCustomerTip == false) {
                        ScreenState.ORDER_REVIEW
                    } else {
                        ScreenState.TIP_SELECTION
                    }
                }
            }
        }
    }

    private suspend fun verifyBackendPayment(
        session: CheckoutSession,
        result: SquarePaymentResult.Success
    ) {
        val engine = syncEngine ?: return
        val splitActive = session.paymentLedger?.activeSplitTender
        if (splitActive != null) {
            var tapResult = engine.completeSplitCardPayment(
                session.sessionId,
                splitActive.tenderId,
                splitActive.paymentNonce,
                result
            )
            if (tapResult !is PaymentTapResult.Success) {
                tapResult = engine.reconcilePayment(session.sessionId, result.paymentId)
            }
            if (tapResult is PaymentTapResult.Success) {
                pendingVerifiedPayment = null
                val fetchedSession = if (tapResult.paymentLedger == null) engine.fetchActiveSession() else null
                val latestLedger = tapResult.paymentLedger ?: fetchedSession?.paymentLedger
                val isFullySettled = tapResult.settled && (latestLedger == null || latestLedger.settled || latestLedger.remainingBalanceCents == 0L)
                val lastTender = tapResult.tender ?: latestLedger?.tenders?.lastOrNull {
                    it.status == "AUTHORIZED" || it.status == "CAPTURED"
                }
                _currentSession.update { cur ->
                    val settledTip = latestLedger?.totalTipCents ?: cur?.calculatedTipCents ?: 0L
                    val settledGrand = if (latestLedger != null) {
                        latestLedger.baseTotalCents + latestLedger.totalTipCents
                    } else {
                        cur?.calculatedGrandTotalCents ?: 0L
                    }
                    cur?.copy(
                        completedOrderId = tapResult.orderId.ifBlank { fetchedSession?.completedOrderId ?: cur.completedOrderId },
                        paymentVerificationPending = false,
                        paymentErrorReason = "",
                        paymentLedger = latestLedger ?: cur.paymentLedger,
                        lastPartialTenderApproved = lastTender,
                        calculatedTipCents = if (isFullySettled) settledTip else cur.calculatedTipCents,
                        calculatedGrandTotalCents = if (isFullySettled) settledGrand else cur.calculatedGrandTotalCents
                    )
                }
                if (isFullySettled) {
                    _screenState.value = ScreenState.PAYMENT_SUCCESS
                    startAutoReturnToIdle(session.sessionId)
                } else {
                    _screenState.value = ScreenState.PARTIAL_PAYMENT_APPROVED
                }
            } else {
                val reason = (tapResult as? PaymentTapResult.Declined)?.reason
                    ?: "Awaiting backend verification. Do not tap card again."
                pendingVerifiedPayment = session.sessionId to result
                _currentSession.update {
                    it?.copy(
                        paymentErrorReason = reason,
                        paymentVerificationPending = true
                    )
                }
                _screenState.value = ScreenState.PAYMENT_FAILURE
            }
            return
        }

        var tapResult = engine.completeSquarePayment(session.sessionId, session.paymentNonce, result)
        if (tapResult !is PaymentTapResult.Success) {
            tapResult = engine.reconcilePayment(session.sessionId, result.paymentId)
        }

        if (tapResult is PaymentTapResult.Success) {
            pendingVerifiedPayment = null
            _currentSession.update {
                it?.copy(
                    completedOrderId = tapResult.orderId,
                    paymentVerificationPending = false,
                    paymentErrorReason = ""
                )
            }
            _screenState.value = ScreenState.PAYMENT_SUCCESS
            startAutoReturnToIdle(session.sessionId)
        } else {
            val reason = (tapResult as? PaymentTapResult.Declined)?.reason
                ?: "Awaiting backend verification. Do not tap card again."
            pendingVerifiedPayment = session.sessionId to result
            _currentSession.update {
                it?.copy(
                    paymentErrorReason = reason,
                    paymentVerificationPending = true
                )
            }
            _screenState.value = ScreenState.PAYMENT_FAILURE
        }
    }

    fun retryPaymentVerification() {
        val pending = pendingVerifiedPayment ?: run {
            retryPaymentAfterFailure()
            return
        }
        val session = _currentSession.value ?: return
        if (pending.first != session.sessionId) {
            pendingVerifiedPayment = null
            retryPaymentAfterFailure()
            return
        }
        _screenState.value = ScreenState.PAYMENT_PROCESSING
        viewModelScope.launch {
            verifyBackendPayment(session, pending.second)
        }
    }

    fun requestEditOrder() {
        val screen = _screenState.value
        if (screen == ScreenState.PAYMENT_PROCESSING || screen == ScreenState.PAYMENT_SUCCESS) return
        val session = _currentSession.value ?: return
        _currentSession.update { it?.copy(editRequested = true) }
        viewModelScope.launch {
            try {
                syncEngine?.notifyEditOrder(session.sessionId)
            } catch (_: Exception) {}
        }
    }

    /**
     * Pre-tax tip and grand total in exact integer cents.
     * Custom tip clamped strictly between $0.00 and $100.00.
     */
    fun recalculateFinancials(
        session: CheckoutSession,
        option: TipOption,
        customInput: String
    ): CheckoutSession {
        val splitActive = session.paymentLedger?.activeSplitTender
        if (splitActive != null) {
            val tipCents: Long = if (!splitActive.allowCustomerTip) {
                splitActive.frozenTipShareCents
            } else {
                val basisCents = splitActive.allocatedPreTaxBasisCents
                when (option) {
                    TipOption.NOT_SELECTED, TipOption.NO_TIP -> 0L
                    TipOption.TIP_10 -> (basisCents * 0.10).roundToLong()
                    TipOption.TIP_15 -> (basisCents * 0.15).roundToLong()
                    TipOption.TIP_18 -> (basisCents * 0.18).roundToLong()
                    TipOption.TIP_20 -> (basisCents * 0.20).roundToLong()
                    TipOption.CUSTOM -> {
                        val trimmed = customInput.replace("$", "").trim()
                        val rawNum = trimmed.toDoubleOrNull()
                        if (rawNum != null && rawNum < 0.0) 0L
                        else CustomTipValidator.sanitizeInput(trimmed).tipCents
                    }
                }
            }
            val tapTotalCents = splitActive.principalAmountCents + tipCents
            val updatedSplit = splitActive.copy(
                selectedTipType = if (!splitActive.allowCustomerTip) "frozen" else tipTypeCode(option),
                tipCents = tipCents,
                totalToTapCents = tapTotalCents
            )
            val updatedLedger = session.paymentLedger.copy(activeSplitTender = updatedSplit)
            return session.copy(
                selectedTipOption = if (!splitActive.allowCustomerTip) TipOption.NO_TIP else option,
                customTipInput = if (!splitActive.allowCustomerTip) "" else customInput,
                calculatedTipCents = tipCents,
                calculatedGrandTotalCents = tapTotalCents,
                paymentLedger = updatedLedger
            )
        }

        val subtotalCents = session.financials.discountedSubtotalCents
        val taxCents = session.financials.salesTaxCents

        val tipCents: Long = when (option) {
            TipOption.NOT_SELECTED, TipOption.NO_TIP -> 0L
            TipOption.TIP_10 -> (subtotalCents * 0.10).roundToLong()
            TipOption.TIP_15 -> (subtotalCents * 0.15).roundToLong()
            TipOption.TIP_18 -> (subtotalCents * 0.18).roundToLong()
            TipOption.TIP_20 -> (subtotalCents * 0.20).roundToLong()
            TipOption.CUSTOM -> {
                val trimmed = customInput.replace("$", "").trim()
                val rawNum = trimmed.toDoubleOrNull()
                if (rawNum != null && rawNum < 0.0) {
                    0L
                } else {
                    CustomTipValidator.sanitizeInput(trimmed).tipCents
                }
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
                _lastPaymentResult.value = SquarePaymentResult.Success(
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
                startAutoReturnToIdle(session.sessionId)
            } else if (result is PaymentTapResult.Declined) {
                _lastPaymentResult.value = SquarePaymentResult.Failure(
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
        val session = _currentSession.value
        if (session?.paymentVerificationPending == true) {
            retryPaymentVerification()
        } else if (session?.paymentLedger != null &&
            session.paymentLedger.activeSplitTender == null &&
            session.paymentLedger.tenders.isNotEmpty()
        ) {
            _screenState.value = ScreenState.PARTIAL_PAYMENT_APPROVED
        } else {
            val allowTip = session?.paymentLedger?.activeSplitTender?.allowCustomerTip != false
            _screenState.value = if (allowTip) ScreenState.TIP_SELECTION else ScreenState.ORDER_REVIEW
        }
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
            resetToIdle(markCompletedDismissed = true)
        }
    }

    fun resetToIdle(markCompletedDismissed: Boolean = true) {
        sessionTimerJob?.cancel()
        autoReturnJob?.cancel()
        recoveryJob?.cancel()
        _autoReturnSecondsLeft.value = null
        val prev = _currentSession.value
        if (markCompletedDismissed && prev != null && prev.sessionId.isNotBlank() &&
            (_screenState.value == ScreenState.PAYMENT_SUCCESS || prev.completedOrderId.isNotBlank())
        ) {
            dismissedCompletedSessionId = prev.sessionId
        }
        pendingVerifiedPayment = null
        lastRecoveredProcessingKey = null
        _customTipWarning.value = null
        _currentSession.value = null
        _lastPaymentResult.value = null
        _remainingSeconds.value = 480
        _screenState.value = ScreenState.WELCOME_IDLE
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
        secureStorage: com.bigiawasaana.pos.customer.security.SecureDeviceStorage,
        onSuccess: (() -> Unit)? = null
    ) {
        if (code.length != 6) {
            _pairingError.value = "Enter complete 6-digit code displayed on cashier terminal."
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
                    authorizeSquareSdk()
                    _screenState.value = ScreenState.WELCOME_IDLE
                    onSuccess?.invoke()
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
            resetToIdle(markCompletedDismissed = false)
            _screenState.value = ScreenState.WAITING_FOR_CASHIER
        }
    }

    internal fun stopSyncForTest() {
        syncJob?.cancel()
        sessionTimerJob?.cancel()
        autoReturnJob?.cancel()
        tipSyncJob?.cancel()
        recoveryJob?.cancel()
    }

    override fun onCleared() {
        super.onCleared()
        stopSyncForTest()
    }
}
