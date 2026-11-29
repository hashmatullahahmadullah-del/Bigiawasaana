package com.bigiawasaana.pos.cashier.viewmodel

import android.app.Application
import android.content.Context
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.bigiawasaana.pos.cashier.data.model.*
import com.bigiawasaana.pos.cashier.data.network.PosApiErrorParser
import com.bigiawasaana.pos.cashier.data.network.PosApiException
import com.bigiawasaana.pos.cashier.data.network.PosCashierApiClient
import com.bigiawasaana.pos.cashier.data.repository.PosCatalogRepository
import com.bigiawasaana.pos.cashier.util.PosOrderNotificationHelper
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.math.roundToLong

/**
 * BIGI AWASAANA NATIVE PIXEL 8A CASHIER POS — REGISTER VIEWMODEL
 * MVVM architecture with immutable state flows, integer-cents variant pricing,
 * monotonic two-device synchronization, and deduplicated online order notifications.
 */
data class CashierUiState(
    val currentTab: PosRegisterTab = PosRegisterTab.REGISTER,
    val selectedCategory: String = "All",
    val searchQuery: String = "",
    val categories: List<String> = emptyList(),
    val rawItems: List<CatalogItem> = emptyList(),
    val filteredItems: List<CatalogItem> = emptyList(),
    val cartLines: List<CartLineItem> = emptyList(),
    val orderType: OrderType = OrderType.WALK_IN,
    val customerName: String = "Walk-in Guest",
    val notes: String = "",
    val discountPercent: Double = 0.0,
    val discountAmount: Double = 0.0,
    val financials: FinancialSnapshot = FinancialSnapshot(),
    val activeModifierModal: ModifierModalState? = null,
    val activeCustomItemModal: Boolean = false,
    val activeCashTenderModal: Boolean = false,
    val activeSplitModal: Boolean = false,
    val activeSplitVoidPinModal: Boolean = false,
    val isCustomItemSubmitting: Boolean = false,
    val customItemConfig: CustomItemConfig = CustomItemConfig(),
    val paymentLedger: PaymentLedgerState? = null,
    val settledReceiptTenders: List<SplitTenderRecord> = emptyList(),
    val cashReceived: Double = 0.0,
    val cashChangeDue: Double = 0.0,
    val pairedDeviceId: String = "pixel8a_terminal_01",
    val isPixelConnected: Boolean = false,
    val syncState: SyncConnectionState = SyncConnectionState.CONNECTING,
    val paymentState: PaymentState = PaymentState.UNPAID,
    val pixelSessionStatus: String = "WELCOME_IDLE",
    val customerTipAmount: Double = 0.0,
    val customerTipPercent: String = "",
    val customerTipRevision: Long = 0L,
    val customerEditRequested: Boolean = false,
    val appliedRewardLabel: String = "",
    val pendingPromotion: PromotionRequest? = null,
    val activeSessionId: String? = null,
    val isChargingOnPixel: Boolean = false,
    val isPaid: Boolean = false,
    val paidMethod: String? = null,
    val completedOrderId: String? = null,
    val lastPaymentError: String? = null,
    val lastSyncError: String? = null,
    val lastSyncLatencyMs: Long = 0L,
    val recentOrders: List<PosOrder> = emptyList(),
    val heldDrafts: List<HeldTicket> = emptyList(),
    val unreadOrderCount: Int = 0,
    val activeNewOrderAlert: PosOrder? = null,
    val selectedOrderDetails: PosOrder? = null,
    val toastMessage: String? = null,
    val diagnosticLogs: List<String> = emptyList(),
    val isNetworkLoading: Boolean = false
)

class CashierRegisterViewModel @JvmOverloads constructor(
    application: Application,
    private val repository: PosCatalogRepository = PosCatalogRepository(application),
    private val apiClient: PosCashierApiClient = PosCashierApiClient(),
    private val notificationHelper: PosOrderNotificationHelper = PosOrderNotificationHelper(application)
) : AndroidViewModel(application) {

    private val _uiState = MutableStateFlow(CashierUiState())
    val uiState: StateFlow<CashierUiState> = _uiState.asStateFlow()

    private var pollerJob: Job? = null
    private var cartSyncJob: Job? = null
    private var resetSessionJob: Job? = null
    private var ordersPollerJob: Job? = null

    private var lastClosedSessionId: String? = null
    private var lastClosedOrderId: String? = null
    private var localCartRevision: Long = 0L
    private var pendingCashIdempotencyKey: String? = null
    private var cashTenderInFlight: Boolean = false
    private var lastBoundAtMs: Long = 0L
    private var consecutivePollFailures: Int = 0
    private var lastAutoReconcileKey: String? = null
    private var lastOfflineSyncAutoReconcileAtMs: Long = 0L

    private val notifiedOrderIds = linkedSetOf<String>()
    private var hasCompletedInitialOrderLoad: Boolean = false
    private val cashierPrefs by lazy {
        try {
            application.getSharedPreferences("bigi_cashier_prefs", Context.MODE_PRIVATE)
        } catch (_: Throwable) {
            null
        }
    }
    private val notificationPrefs by lazy {
        try {
            application.getSharedPreferences("bigi_cashier_notifications", Context.MODE_PRIVATE)
        } catch (_: Throwable) {
            null
        }
    }

    init {
        loadSavedPairingDevice()
        loadNotifiedOrderCache()
        notificationHelper.ensureChannel()
        logDiagnostic("CashierRegisterViewModel initialized. Register ID: ${apiClient.registerId}, Device: ${_uiState.value.pairedDeviceId}")

        viewModelScope.launch {
            repository.initialize()
            combine(
                repository.categories,
                repository.items,
                _uiState.map { it.selectedCategory }.distinctUntilChanged(),
                _uiState.map { it.searchQuery }.distinctUntilChanged()
            ) { cats, items, cat, query ->
                val allCats = listOf("All") + cats
                val filtered = items.filter { item ->
                    val matchesCat = (cat == "All" || item.category.equals(cat, ignoreCase = true))
                    val matchesQuery = query.isBlank() ||
                        item.name.contains(query, ignoreCase = true) ||
                        item.desc.contains(query, ignoreCase = true)
                    matchesCat && matchesQuery
                }
                Triple(allCats, items, filtered)
            }.collect { (cats, items, filtered) ->
                _uiState.update {
                    it.copy(
                        categories = cats,
                        rawItems = items,
                        filteredItems = filtered
                    )
                }
            }
        }

        startCustomerDisplayPoller()
        startOrdersPoller()
        viewModelScope.launch {
            apiClient.fetchCustomItemConfig().onSuccess { cfg ->
                _uiState.update { it.copy(customItemConfig = cfg) }
            }
        }
    }

    fun selectTab(tab: PosRegisterTab) {
        _uiState.update { it.copy(currentTab = tab) }
        when (tab) {
            PosRegisterTab.ORDERS -> loadOrders()
            PosRegisterTab.HELD_ORDERS -> loadHeldOrders()
            PosRegisterTab.DEVICES -> checkDeviceStatus()
            else -> {}
        }
    }

    fun refreshCatalog() {
        viewModelScope.launch {
            _uiState.update { it.copy(isNetworkLoading = true) }
            val start = System.currentTimeMillis()
            val res = repository.refreshFromNetwork()
            val elapsed = System.currentTimeMillis() - start
            _uiState.update { it.copy(isNetworkLoading = false) }
            if (res.isSuccess) {
                logDiagnostic("Menu refreshed in ${elapsed}ms (${repository.items.value.size} items)")
                showToast("Menu refreshed (${elapsed}ms)")
            } else {
                val err = res.exceptionOrNull()
                logDiagnostic("Menu refresh failed: ${toDiagnosticError(err)}")
                showToast(sanitizeUserError(err, "Unable to refresh menu. Check internet connection."))
            }
        }
    }

    fun selectCategory(cat: String) {
        _uiState.update { it.copy(selectedCategory = cat) }
    }

    fun updateSearchQuery(query: String) {
        _uiState.update { it.copy(searchQuery = query) }
    }

    fun onProductClicked(item: CatalogItem) {
        val current = _uiState.value
        if (item.isSoldOut) {
            showToast("${item.name} is currently 86-ed (sold out).")
            return
        }
        if (current.isPaid) {
            showToast("Completed ticket active. Tap Next Customer first.")
            return
        }
        if (current.paymentState == PaymentState.PAYMENT_PROCESSING) {
            showToast("Payment is processing on Customer Pixel.")
            return
        }
        if (current.paymentLedger?.hasCompletedOrAuthorizedTenders == true) {
            showToast("Partial payment collected. Finish split checkout or authorize Void/Refund.")
            return
        }

        if (item.hasModifiers || item.modifiers.isNotEmpty() || item.variants.isNotEmpty() || item.addOns.isNotEmpty()) {
            val groups = resolveItemGroups(item)
            val defaultSelections = mutableMapOf<String, List<ModifierOption>>()
            groups.forEach { group ->
                if (group.required && group.options.isNotEmpty()) {
                    defaultSelections[group.name] = listOf(group.options.first())
                }
            }
            _uiState.update {
                it.copy(
                    activeModifierModal = ModifierModalState(
                        item = if (item.modifiers.isNotEmpty()) item else item.copy(modifiers = groups),
                        quantity = 1,
                        selectedOptions = defaultSelections
                    )
                )
            }
        } else {
            addDirectItem(item)
        }
    }

    fun toggleModifierOption(groupName: String, option: ModifierOption, isMulti: Boolean) {
        val current = _uiState.value.activeModifierModal ?: return
        val currentGroupSelections = current.selectedOptions[groupName] ?: emptyList()

        val updatedGroupSelections = if (isMulti) {
            val exists = currentGroupSelections.any { isSameModifierOption(it, option) }
            if (exists) {
                currentGroupSelections.filterNot { isSameModifierOption(it, option) }
            } else {
                currentGroupSelections + option
            }
        } else {
            listOf(option)
        }

        val updatedMap = current.selectedOptions.toMutableMap().apply {
            put(groupName, updatedGroupSelections)
        }

        _uiState.update {
            it.copy(activeModifierModal = current.copy(selectedOptions = updatedMap))
        }
    }

    fun setModifierQuantity(qty: Int) {
        val current = _uiState.value.activeModifierModal ?: return
        if (qty in 1..99) {
            _uiState.update { it.copy(activeModifierModal = current.copy(quantity = qty)) }
        }
    }

    fun setModifierNotes(notes: String) {
        val current = _uiState.value.activeModifierModal ?: return
        _uiState.update { it.copy(activeModifierModal = current.copy(notes = notes)) }
    }

    fun cancelModifierModal() {
        _uiState.update { it.copy(activeModifierModal = null) }
    }

    fun onEditCartLine(lineId: String) {
        val state = _uiState.value
        if (state.isPaid || state.paymentState == PaymentState.PAYMENT_PROCESSING) {
            showToast("Cannot edit items after payment starts or completes.")
            return
        }
        val line = state.cartLines.find { it.lineId == lineId } ?: return
        if (line.isPromotionalReward) {
            showToast("Promotional reward items cannot be manually repriced.")
            return
        }
        val catalogMatch = state.rawItems.find { it.id == line.itemId }
        val item = catalogMatch ?: CatalogItem(
            id = line.itemId,
            name = line.name,
            category = "General",
            price = line.basePrice,
            img = line.img
        )

        val groups = resolveItemGroups(item)
        val selections = mutableMapOf<String, MutableList<ModifierOption>>()
        line.modifiers.forEach { mod ->
            val groupOpts = groups.find { it.name == mod.groupName }?.options.orEmpty()
            val matchedOpt = if (mod.optionIndex >= 0 && mod.optionIndex < groupOpts.size && groupOpts[mod.optionIndex].name == mod.name) {
                groupOpts[mod.optionIndex]
            } else {
                groupOpts.firstOrNull {
                    it.name == mod.name && (it.price * 100.0).roundToLong() == (mod.price * 100.0).roundToLong()
                } ?: ModifierOption(name = mod.name, price = mod.price, optionIndex = mod.optionIndex)
            }
            val list = selections.getOrPut(mod.groupName) { mutableListOf() }
            list.add(matchedOpt)
        }

        _uiState.update {
            it.copy(
                activeModifierModal = ModifierModalState(
                    item = if (item.modifiers.isNotEmpty()) item else item.copy(modifiers = groups),
                    editingLineId = lineId,
                    quantity = line.quantity,
                    selectedOptions = selections,
                    notes = line.notes
                )
            )
        }
    }

    fun confirmModifierModal() {
        val state = _uiState.value
        if (state.isPaid || state.paymentState == PaymentState.PAYMENT_PROCESSING) {
            _uiState.update { it.copy(activeModifierModal = null) }
            showToast("Ticket is locked during or after payment.")
            return
        }

        val modal = state.activeModifierModal ?: return
        val item = modal.item
        val groups = resolveItemGroups(item)

        // Enforce required modifier & variant selections before inserting
        groups.forEach { group ->
            if (group.required) {
                val selections = modal.selectedOptions[group.name].orEmpty()
                if (selections.isEmpty()) {
                    showToast("Please choose a selection for ${group.name}.")
                    return
                }
            }
        }

        // Atomically close modal first so rapid double-clicks cannot submit twice
        _uiState.update { it.copy(activeModifierModal = null) }

        val effectiveItem = if (item.modifiers.isNotEmpty()) item else item.copy(modifiers = groups)
        val pricing = PosPricingEngine.resolveConfiguredLine(effectiveItem, modal.selectedOptions, modal.quantity)
        val lineId = modal.editingLineId ?: "line_${System.currentTimeMillis()}_${(100..999).random()}"
        val configuredLine = CartLineItem(
            lineId = lineId,
            itemId = effectiveItem.id,
            name = effectiveItem.name,
            basePrice = pricing.configuredBasePrice,
            unitPrice = pricing.unitPrice,
            quantity = modal.quantity.coerceIn(1, 99),
            lineTotal = pricing.lineTotal,
            img = effectiveItem.img.ifBlank { repository.findImgForItem(effectiveItem.id, effectiveItem.name) },
            modifiers = pricing.resolvedModifiers,
            notes = modal.notes.trim()
        )

        _uiState.update { current ->
            val updatedLines = if (modal.editingLineId != null) {
                current.cartLines.map { existing ->
                    if (existing.lineId == modal.editingLineId) configuredLine else existing
                }
            } else {
                val mergeIdx = current.cartLines.indexOfFirst { existing ->
                    !existing.isPromotionalReward &&
                        existing.itemId == configuredLine.itemId &&
                        existing.notes.trim() == configuredLine.notes.trim() &&
                        modifierListsMatch(existing.modifiers, configuredLine.modifiers)
                }
                if (mergeIdx >= 0) {
                    current.cartLines.mapIndexed { idx, existing ->
                        if (idx == mergeIdx) {
                            val newQty = (existing.quantity + configuredLine.quantity).coerceIn(1, 99)
                            val newTotal = ((existing.unitPrice * 100.0).roundToLong() * newQty) / 100.0
                            existing.copy(quantity = newQty, lineTotal = newTotal)
                        } else existing
                    }
                } else {
                    current.cartLines + configuredLine
                }
            }

            pendingCashIdempotencyKey = null
            val resetTip = if (current.paymentState == PaymentState.WAITING_FOR_CUSTOMER) 0.0 else current.customerTipAmount
            val newFinancials = calculateFinancials(updatedLines, current.discountPercent, current.discountAmount, resetTip)
            current.copy(
                cartLines = updatedLines,
                financials = newFinancials,
                customerEditRequested = false,
                customerTipAmount = resetTip,
                customerTipPercent = if (resetTip == 0.0) "" else current.customerTipPercent,
                paymentState = PaymentState.UNPAID,
                isChargingOnPixel = false,
                lastPaymentError = null
            )
        }

        syncCartToBackend()
    }

    private fun addDirectItem(item: CatalogItem) {
        _uiState.update { current ->
            val existingIndex = current.cartLines.indexOfFirst {
                !it.isPromotionalReward && it.itemId == item.id && it.modifiers.isEmpty() && it.notes.isEmpty()
            }
            val updatedLines = current.cartLines.toMutableList()
            val itemCents = (item.price * 100.0).roundToLong()

            if (existingIndex >= 0) {
                val existing = updatedLines[existingIndex]
                val newQty = (existing.quantity + 1).coerceIn(1, 99)
                updatedLines[existingIndex] = existing.copy(
                    quantity = newQty,
                    lineTotal = (itemCents * newQty) / 100.0
                )
            } else {
                val lineId = "line_${System.currentTimeMillis()}_${(100..999).random()}"
                updatedLines.add(
                    CartLineItem(
                        lineId = lineId,
                        itemId = item.id,
                        name = item.name,
                        basePrice = item.price,
                        unitPrice = item.price,
                        quantity = 1,
                        lineTotal = item.price,
                        img = item.img.ifBlank { repository.findImgForItem(item.id, item.name) }
                    )
                )
            }

            pendingCashIdempotencyKey = null
            val newFinancials = calculateFinancials(updatedLines, current.discountPercent, current.discountAmount, 0.0)
            current.copy(
                cartLines = updatedLines,
                financials = newFinancials,
                isPaid = false,
                isChargingOnPixel = false,
                paymentState = PaymentState.UNPAID,
                customerTipAmount = 0.0,
                customerTipPercent = "",
                customerEditRequested = false,
                lastPaymentError = null
            )
        }

        syncCartToBackend()
    }

    fun updateLineQuantity(lineId: String, delta: Int) {
        val state = _uiState.value
        if (state.isPaid || state.paymentState == PaymentState.PAYMENT_PROCESSING || state.paymentLedger?.hasCompletedOrAuthorizedTenders == true) {
            showToast("Cannot change quantities during or after payment.")
            return
        }

        val updatedLines = state.cartLines.mapNotNull { line ->
            if (line.lineId == lineId) {
                if (line.isPromotionalReward) {
                    if (delta < 0) null else line
                } else {
                    val newQty = line.quantity + delta
                    if (newQty > 0) {
                        val unitCents = (line.unitPrice * 100.0).roundToLong()
                        line.copy(quantity = newQty.coerceAtMost(99), lineTotal = (unitCents * newQty) / 100.0)
                    } else null
                }
            } else line
        }

        pendingCashIdempotencyKey = null
        _uiState.update { current ->
            val newFinancials = calculateFinancials(updatedLines, current.discountPercent, current.discountAmount, 0.0)
            current.copy(
                cartLines = updatedLines,
                financials = newFinancials,
                customerTipAmount = 0.0,
                customerTipPercent = "",
                customerEditRequested = false,
                paymentState = PaymentState.UNPAID,
                isChargingOnPixel = false
            )
        }

        syncCartToBackend()
    }

    fun removeLine(lineId: String) {
        val state = _uiState.value
        if (state.isPaid || state.paymentState == PaymentState.PAYMENT_PROCESSING || state.paymentLedger?.hasCompletedOrAuthorizedTenders == true) {
            showToast("Cannot remove items during or after payment.")
            return
        }

        val updatedLines = state.cartLines.filterNot { it.lineId == lineId }
        pendingCashIdempotencyKey = null
        _uiState.update { current ->
            val newFinancials = calculateFinancials(updatedLines, current.discountPercent, current.discountAmount, 0.0)
            current.copy(
                cartLines = updatedLines,
                financials = newFinancials,
                customerTipAmount = 0.0,
                customerTipPercent = "",
                customerEditRequested = false,
                paymentState = PaymentState.UNPAID,
                isChargingOnPixel = false
            )
        }
        syncCartToBackend()
    }

    fun setOrderType(type: OrderType) {
        _uiState.update { it.copy(orderType = type) }
        if (!_uiState.value.isPaid) syncCartToBackend()
    }

    fun setCustomerName(name: String) {
        _uiState.update { it.copy(customerName = name) }
    }

    fun setOrderNotes(notes: String) {
        _uiState.update { it.copy(notes = notes) }
    }

    fun setDiscountPercent(percent: Double) {
        val state = _uiState.value
        if (state.isPaid || state.paymentState == PaymentState.PAYMENT_PROCESSING) return
        val capped = percent.coerceIn(0.0, 100.0)
        pendingCashIdempotencyKey = null
        _uiState.update {
            val newFinancials = calculateFinancials(it.cartLines, capped, 0.0, 0.0)
            it.copy(
                discountPercent = capped,
                discountAmount = 0.0,
                financials = newFinancials,
                customerTipAmount = 0.0,
                customerTipPercent = "",
                paymentState = PaymentState.UNPAID,
                isChargingOnPixel = false
            )
        }
        syncCartToBackend()
    }

    fun setDiscountAmount(amount: Double) {
        val state = _uiState.value
        if (state.isPaid || state.paymentState == PaymentState.PAYMENT_PROCESSING) return
        val safeAmt = amount.coerceAtLeast(0.0)
        pendingCashIdempotencyKey = null
        _uiState.update {
            val newFinancials = calculateFinancials(it.cartLines, 0.0, safeAmt, 0.0)
            it.copy(
                discountPercent = 0.0,
                discountAmount = safeAmt,
                financials = newFinancials,
                customerTipAmount = 0.0,
                customerTipPercent = "",
                paymentState = PaymentState.UNPAID,
                isChargingOnPixel = false
            )
        }
        syncCartToBackend()
    }

    fun clearCart() {
        val current = _uiState.value
        if (current.paymentState == PaymentState.PAYMENT_PROCESSING) {
            showToast("Check previous card payment before clearing cart.")
            return
        }
        if (current.paymentLedger?.hasCompletedOrAuthorizedTenders == true && !current.isPaid) {
            showToast("Partial payment collected. Finish split checkout or authorize Void/Refund.")
            _uiState.update { it.copy(activeSplitModal = true) }
            return
        }
        pendingCashIdempotencyKey = null
        _uiState.update {
            it.copy(
                cartLines = emptyList(),
                financials = FinancialSnapshot(),
                discountPercent = 0.0,
                discountAmount = 0.0,
                orderType = OrderType.WALK_IN,
                customerName = "Walk-in Guest",
                notes = "",
                isPaid = false,
                paidMethod = null,
                completedOrderId = null,
                isChargingOnPixel = false,
                paymentState = PaymentState.UNPAID,
                customerTipAmount = 0.0,
                customerTipPercent = "",
                customerTipRevision = 0L,
                customerEditRequested = false,
                appliedRewardLabel = "",
                lastPaymentError = null,
                pendingPromotion = null,
                paymentLedger = null,
                settledReceiptTenders = emptyList(),
                activeSplitModal = false
            )
        }
        syncCartToBackend()
    }

    fun chargeOnPixel() {
        val state = _uiState.value
        if (state.cartLines.isEmpty()) {
            showToast("Cart is empty. Add dishes first.")
            return
        }
        if (state.isPaid) {
            showToast("Ticket already paid. Start Next Customer first.")
            return
        }
        if (state.paymentState == PaymentState.PAYMENT_PROCESSING) {
            showToast("Customer payment is already processing.")
            return
        }

        _uiState.update {
            it.copy(
                isChargingOnPixel = true,
                paymentState = PaymentState.WAITING_FOR_CUSTOMER,
                customerEditRequested = false,
                lastPaymentError = null
            )
        }

        viewModelScope.launch {
            try { resetSessionJob?.join() } catch (_: Throwable) {}
            cartSyncJob?.cancel()
            localCartRevision += 1L
            val current = _uiState.value
            val start = System.currentTimeMillis()
            val syncRes = apiClient.updateCart(
                deviceId = current.pairedDeviceId,
                sessionId = current.activeSessionId,
                lines = current.cartLines,
                discountPercent = current.discountPercent,
                discountAmount = current.discountAmount,
                orderType = current.orderType.code,
                customerName = current.customerName,
                cartRevision = localCartRevision,
                isDraft = false
            )

            val resolvedSessionId = if (syncRes.isSuccess) {
                syncRes.getOrThrow().sessionId.ifBlank { current.activeSessionId }
            } else {
                val err = syncRes.exceptionOrNull()
                val cleanErr = sanitizeUserError(err, "Unable to push order to Customer Pixel.")
                logDiagnostic("Charge pre-sync failed: ${toDiagnosticError(err)}")
                _uiState.update {
                    it.copy(
                        isChargingOnPixel = false,
                        paymentState = PaymentState.FAILED,
                        lastPaymentError = cleanErr,
                        lastSyncError = cleanErr
                    )
                }
                showToast(cleanErr)
                if (err is PosApiException && err.httpCode == 409) {
                    refreshAndRecoverActiveSession()
                }
                return@launch
            }

            if (!resolvedSessionId.isNullOrBlank()) {
                _uiState.update { it.copy(activeSessionId = resolvedSessionId) }
            }

            val res = apiClient.chargeOnPixel(current.pairedDeviceId, resolvedSessionId)
            val latency = System.currentTimeMillis() - start
            if (res.isSuccess) {
                _uiState.update {
                    it.copy(
                        lastSyncLatencyMs = latency,
                        lastSyncError = null,
                        pixelSessionStatus = "WAITING_FOR_TIP"
                    )
                }
                startCustomerDisplayPoller() // Switch immediately from idle interval to 500ms fast checkout polling
                showToast("Order pushed to Pixel 8a. Waiting for customer tip & tap.")
                logDiagnostic("Pushed checkout to Pixel 8a in ${latency}ms (session=$resolvedSessionId)")
            } else {
                val err = res.exceptionOrNull()
                val cleanErr = sanitizeUserError(err, "Unable to reach Customer Pixel.")
                logDiagnostic("Charge on Pixel failed: ${toDiagnosticError(err)}")
                _uiState.update {
                    it.copy(
                        isChargingOnPixel = false,
                        paymentState = PaymentState.FAILED,
                        lastPaymentError = cleanErr,
                        lastSyncError = cleanErr
                    )
                }
                showToast(cleanErr)
                if (err is PosApiException && err.httpCode == 409) {
                    refreshAndRecoverActiveSession()
                }
            }
        }
    }

    fun cancelPixelCheckout() {
        val state = _uiState.value
        if (state.paymentState == PaymentState.PAYMENT_PROCESSING) {
            showToast("Checking previous card payment before canceling...")
            reconcileActivePayment(autoTriggered = false)
            return
        }
        viewModelScope.launch {
            val res = apiClient.cancelCheckout(state.pairedDeviceId, state.activeSessionId)
            if (res.isSuccess) {
                _uiState.update { current ->
                    val recalc = calculateFinancials(current.cartLines, current.discountPercent, current.discountAmount, 0.0)
                    current.copy(
                        isChargingOnPixel = false,
                        paymentState = PaymentState.CANCELED,
                        pixelSessionStatus = "CANCELLED",
                        customerTipAmount = 0.0,
                        customerTipPercent = "",
                        financials = recalc,
                        lastPaymentError = null
                    )
                }
                showToast("Pixel checkout canceled. Edit order or charge again.")
                logDiagnostic("Cashier canceled checkout on Pixel 8a")
            } else {
                val err = res.exceptionOrNull()
                val cleanErr = sanitizeUserError(err, "Unable to cancel terminal checkout.")
                logDiagnostic("Cancel checkout error: ${toDiagnosticError(err)}")
                if (err is PosApiException && err.httpCode == 409) {
                    showToast(cleanErr)
                    refreshAndRecoverActiveSession()
                } else {
                    _uiState.update { current ->
                        val recalc = calculateFinancials(current.cartLines, current.discountPercent, current.discountAmount, 0.0)
                        current.copy(
                            isChargingOnPixel = false,
                            paymentState = PaymentState.CANCELED,
                            pixelSessionStatus = "CANCELLED",
                            customerTipAmount = 0.0,
                            customerTipPercent = "",
                            financials = recalc,
                            lastSyncError = cleanErr
                        )
                    }
                    showToast(cleanErr)
                }
            }
        }
    }

    @JvmOverloads
    fun reconcileActivePayment(autoTriggered: Boolean = false) {
        val state = _uiState.value
        val wasLockedOrCharging = state.isChargingOnPixel || state.paymentState == PaymentState.PAYMENT_PROCESSING
        _uiState.update {
            it.copy(
                paymentState = PaymentState.RECONCILING,
                syncState = SyncConnectionState.RECONCILING,
                isNetworkLoading = !autoTriggered
            )
        }
        viewModelScope.launch {
            val res = apiClient.reconcilePayment(state.pairedDeviceId, state.activeSessionId)
            _uiState.update { it.copy(isNetworkLoading = false) }
            if (res.isSuccess) {
                val json = res.getOrThrow()
                val recStatus = json.optString("status", "")
                val unlocked = json.optBoolean("unlocked", false)
                val cleanMsg = json.optString("message", "").trim()
                    .takeIf { it.isNotBlank() && !it.contains("{") && !it.contains("}") }
                logDiagnostic("Reconcile result: status=$recStatus unlocked=$unlocked auto=$autoTriggered")

                if (recStatus == "PAID" || recStatus == "PAYMENT_SUCCESS") {
                    val ordId = json.optString("completedOrderId", "")
                    val pollNow = apiClient.pollCustomerSession(state.pairedDeviceId)
                    if (pollNow.isSuccess) {
                        handlePolledSession(pollNow.getOrThrow())
                    } else {
                        _uiState.update {
                            it.copy(
                                isPaid = true,
                                paymentState = PaymentState.PAID,
                                paidMethod = "Square Card",
                                completedOrderId = ordId.ifBlank { it.completedOrderId },
                                isChargingOnPixel = false,
                                activeSplitModal = false,
                                lastPaymentError = null
                            )
                        }
                    }
                    loadOrders()
                    showToast(if (ordId.isNotBlank()) "Payment verified: Order #$ordId" else "Payment verified.")
                    return@launch
                }

                if (unlocked || recStatus == "PARTIALLY_PAID" || recStatus == "CANCELLED" || recStatus == "PAYMENT_DECLINED" || recStatus == "READY_FOR_PAYMENT") {
                    val pollNow = apiClient.pollCustomerSession(state.pairedDeviceId)
                    if (pollNow.isSuccess) {
                        handlePolledSession(pollNow.getOrThrow())
                    }
                    val updatedLedger = _uiState.value.paymentLedger
                    val hasPartials = updatedLedger?.hasCompletedOrAuthorizedTenders == true || recStatus == "PARTIALLY_PAID"
                    val resolvedState = when {
                        hasPartials -> PaymentState.PARTIALLY_PAID
                        recStatus == "PAYMENT_DECLINED" -> PaymentState.FAILED
                        recStatus == "READY_FOR_PAYMENT" -> PaymentState.WAITING_FOR_CUSTOMER
                        else -> PaymentState.CANCELED
                    }
                    _uiState.update { current ->
                        val activeTip = if (updatedLedger != null) updatedLedger.totalTipCents / 100.0 else 0.0
                        val recalc = calculateFinancials(
                            lines = current.cartLines,
                            discountPercent = current.discountPercent,
                            discountAmount = current.discountAmount,
                            tipAmount = activeTip
                        )
                        current.copy(
                            isChargingOnPixel = resolvedState == PaymentState.WAITING_FOR_CUSTOMER,
                            paymentState = resolvedState,
                            pixelSessionStatus = recStatus.ifBlank { if (hasPartials) "PARTIALLY_PAID" else "CANCELLED" },
                            syncState = if (current.isPixelConnected) SyncConnectionState.CONNECTED else SyncConnectionState.DISCONNECTED,
                            customerTipAmount = activeTip,
                            customerTipPercent = if (activeTip == 0.0) "" else current.customerTipPercent,
                            customerEditRequested = false,
                            financials = recalc,
                            lastPaymentError = if (resolvedState == PaymentState.FAILED) {
                                cleanMsg ?: "Previous card payment declined ($0 charged). You may retry or accept Cash."
                            } else null,
                            lastSyncError = null
                        )
                    }
                    showToast(cleanMsg ?: "Previous unpaid payment cleared. Ready to continue.")
                    return@launch
                }

                if (recStatus == "PAYMENT_PROCESSING") {
                    val retryAfterMs = json.optLong("retryAfterMs", 0L)
                    _uiState.update { current ->
                        current.copy(
                            isChargingOnPixel = true,
                            paymentState = PaymentState.PAYMENT_PROCESSING,
                            syncState = SyncConnectionState.PAYMENT_PROCESSING,
                            lastPaymentError = cleanMsg
                        )
                    }
                    if (!autoTriggered) {
                        showToast(cleanMsg ?: "Card payment is still finalizing on Square. Check again shortly.")
                    } else if (retryAfterMs > 0L) {
                        val expectedSessionId = state.activeSessionId
                        viewModelScope.launch {
                            delay(retryAfterMs.coerceIn(2500L, 16000L))
                            val nowState = _uiState.value
                            if (nowState.paymentState == PaymentState.PAYMENT_PROCESSING &&
                                nowState.activeSessionId == expectedSessionId &&
                                !nowState.isPaid
                            ) {
                                reconcileActivePayment(autoTriggered = true)
                            }
                        }
                    }
                    return@launch
                }

                _uiState.update { current ->
                    current.copy(
                        paymentState = if (current.isChargingOnPixel) PaymentState.WAITING_FOR_CUSTOMER else PaymentState.UNPAID,
                        syncState = if (current.isPixelConnected) SyncConnectionState.CONNECTED else SyncConnectionState.DISCONNECTED
                    )
                }
                if (!autoTriggered) {
                    showToast("No completed Square transaction found yet. Customer can retry or pay Cash.")
                }
            } else {
                val err = res.exceptionOrNull()
                val cleanErr = sanitizeUserError(err, "Unable to verify previous payment. Tap Check Payment to retry.")
                logDiagnostic("Payment reconcile failed: ${toDiagnosticError(err)}")
                _uiState.update { current ->
                    current.copy(
                        paymentState = if (wasLockedOrCharging) PaymentState.PAYMENT_PROCESSING else PaymentState.FAILED,
                        isChargingOnPixel = wasLockedOrCharging,
                        syncState = if (wasLockedOrCharging) SyncConnectionState.PAYMENT_PROCESSING else if (current.isPixelConnected) SyncConnectionState.CONNECTED else SyncConnectionState.DISCONNECTED,
                        lastPaymentError = cleanErr,
                        lastSyncError = cleanErr
                    )
                }
                if (!autoTriggered) {
                    showToast(cleanErr)
                }
            }
        }
    }

    fun approvePromotion() {
        val state = _uiState.value
        val promo = state.pendingPromotion ?: return
        val sessionId = state.activeSessionId ?: return

        viewModelScope.launch {
            val res = apiClient.approvePromotion(state.pairedDeviceId, sessionId, promo.type)
            if (res.isSuccess) {
                _uiState.update { current ->
                    val updatedLines = if (promo.type == "free_drink") {
                        val filtered = current.cartLines.filterNot { it.isPromotionalReward }
                        val drinkImg = promo.drinkImg.ifBlank {
                            repository.findImgForItem(promo.drinkId, promo.drinkName)
                        }
                        filtered + CartLineItem(
                            lineId = "promo_free_drink_${System.currentTimeMillis()}",
                            itemId = promo.drinkId.ifBlank { "kXWoq1hkNx4azjZcuuf0" },
                            name = "FREE ${promo.drinkName.ifBlank { "Bigi's Doogh" }}",
                            basePrice = promo.drinkPrice,
                            unitPrice = 0.0,
                            quantity = 1,
                            lineTotal = 0.0,
                            img = drinkImg,
                            notes = "Customer Promotional Reward",
                            isPromotionalReward = true
                        )
                    } else current.cartLines

                    val newDiscAmt = if (promo.type == "discount_2" && current.discountPercent == 0.0) {
                        maxOf(current.discountAmount, 2.0)
                    } else current.discountAmount

                    val newFin = calculateFinancials(updatedLines, current.discountPercent, newDiscAmt, current.customerTipAmount)
                    current.copy(
                        cartLines = updatedLines,
                        discountAmount = newDiscAmt,
                        financials = newFin,
                        pendingPromotion = promo.copy(status = "APPROVED"),
                        appliedRewardLabel = if (promo.type == "discount_2") "$2.00 OFF Promotional Reward" else "FREE DRINK: ${promo.drinkName}"
                    )
                }
                showToast("Promotion approved (${promo.type})")
                logDiagnostic("Approved promotion ${promo.type} for session $sessionId")
                apiClient.pollCustomerSession(state.pairedDeviceId).getOrNull()?.let { handlePolledSession(it) }
            } else {
                val err = res.exceptionOrNull()
                logDiagnostic("Promo approval failed: ${toDiagnosticError(err)}")
                showToast(sanitizeUserError(err, "Unable to approve promotion."))
            }
        }
    }

    fun rejectPromotion(reason: String = "Declined by cashier") {
        val state = _uiState.value
        val promo = state.pendingPromotion ?: return
        val sessionId = state.activeSessionId ?: return

        viewModelScope.launch {
            val res = apiClient.rejectPromotion(state.pairedDeviceId, sessionId, reason)
            if (res.isSuccess) {
                showToast("Promotion rejected")
                _uiState.update { it.copy(pendingPromotion = null) }
                logDiagnostic("Rejected promotion for session $sessionId: $reason")
            } else {
                val err = res.exceptionOrNull()
                logDiagnostic("Promo rejection failed: ${toDiagnosticError(err)}")
                showToast(sanitizeUserError(err, "Unable to reject promotion."))
            }
        }
    }

    fun openCashTenderModal() {
        val state = _uiState.value
        if (state.cartLines.isEmpty()) {
            showToast("Cart is empty. Add dishes first.")
            return
        }
        if (state.isPaid) {
            showToast("Ticket is already PAID. Tap Next Customer.")
            return
        }
        if (state.paymentState == PaymentState.PAYMENT_PROCESSING) {
            showToast("Customer card payment is processing on Pixel.")
            return
        }
        val baseTotalNoTip = calculateFinancials(state.cartLines, state.discountPercent, state.discountAmount, 0.0).grandTotal
        _uiState.update {
            it.copy(
                activeCashTenderModal = true,
                cashReceived = baseTotalNoTip,
                cashChangeDue = 0.0
            )
        }
    }

    fun closeCashTenderModal() {
        _uiState.update { it.copy(activeCashTenderModal = false) }
    }

    // ─── V2.2 CUSTOM SALE ITEMS (AUTHORIZED & TAX-CLASSIFIED) ─────────────────

    fun openCustomItemModal() {
        val state = _uiState.value
        if (state.isPaid) {
            showToast("Completed ticket active. Tap Next Customer first.")
            return
        }
        if (state.paymentState == PaymentState.PAYMENT_PROCESSING || state.paymentLedger?.hasCompletedOrAuthorizedTenders == true) {
            showToast("Cannot add items after partial or active payment.")
            return
        }
        _uiState.update { it.copy(activeCustomItemModal = true, isCustomItemSubmitting = false) }
        viewModelScope.launch {
            apiClient.fetchCustomItemConfig().onSuccess { cfg ->
                _uiState.update { it.copy(customItemConfig = cfg) }
            }
        }
    }

    fun closeCustomItemModal() {
        _uiState.update { it.copy(activeCustomItemModal = false, isCustomItemSubmitting = false) }
    }

    fun submitCustomSaleItem(
        description: String,
        unitPriceCents: Long,
        quantity: Int,
        taxClassification: TaxClassification,
        notes: String,
        managerPin: String,
        onValidationFailed: (String) -> Unit
    ) {
        val cleanDesc = description.trim()
        if (cleanDesc.isBlank()) {
            onValidationFailed("Enter a description for the custom sale item.")
            return
        }
        if (unitPriceCents <= 0L) {
            onValidationFailed("Unit price must be greater than \$0.00.")
            return
        }
        val safeQty = quantity.coerceIn(1, 99)
        val draftLine = CartLineItem(
            lineId = "line_custom_${System.currentTimeMillis()}_${(100..999).random()}",
            itemId = "custom_${System.currentTimeMillis()}",
            name = cleanDesc,
            basePrice = unitPriceCents / 100.0,
            unitPrice = unitPriceCents / 100.0,
            quantity = safeQty,
            lineTotal = (unitPriceCents * safeQty) / 100.0,
            notes = notes.trim(),
            isCustomItem = true,
            taxClass = taxClassification.code,
            taxable = taxClassification.taxable
        )

        viewModelScope.launch {
            _uiState.update { it.copy(isCustomItemSubmitting = true) }
            try {
                val res = apiClient.validateCustomSaleItem(draftLine, managerPin.trim())
                if (res.isSuccess) {
                    val authorizedLine = res.getOrThrow()
                    _uiState.update { current ->
                        val updatedLines = current.cartLines + authorizedLine
                        pendingCashIdempotencyKey = null
                        val newFinancials = calculateFinancials(updatedLines, current.discountPercent, current.discountAmount, 0.0)
                        current.copy(
                            cartLines = updatedLines,
                            financials = newFinancials,
                            activeCustomItemModal = false,
                            isCustomItemSubmitting = false,
                            isPaid = false,
                            paymentState = PaymentState.UNPAID,
                            customerTipAmount = 0.0,
                            customerTipPercent = "",
                            lastPaymentError = null
                        )
                    }
                    logDiagnostic("Added custom item: ${authorizedLine.name} ($${"%.2f".format(authorizedLine.unitPrice)} x${authorizedLine.quantity}, ${authorizedLine.taxClass})")
                    showToast("Added custom item: ${authorizedLine.name}")
                    syncCartToBackend()
                } else {
                    val err = res.exceptionOrNull()
                    val msg = sanitizeUserError(err, "Custom item authorization failed.")
                    logDiagnostic("Custom item rejected: ${toDiagnosticError(err)}")
                    onValidationFailed(msg)
                }
            } finally {
                _uiState.update { it.copy(isCustomItemSubmitting = false) }
            }
        }
    }

    // ─── V2.2 SPLIT PAYMENTS & MULTIPLE TENDERS ───────────────────────────────

    fun openSplitPaymentModal() {
        val state = _uiState.value
        if (state.cartLines.isEmpty()) {
            showToast("Cart is empty. Add dishes first.")
            return
        }
        if (state.isPaid) {
            showToast("Order is already PAID. Tap Next Customer.")
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isNetworkLoading = true) }
            try {
                if (state.activeSessionId.isNullOrBlank() || state.paymentLedger == null) {
                    localCartRevision += 1L
                    val syncRes = apiClient.updateCart(
                        deviceId = state.pairedDeviceId,
                        sessionId = state.activeSessionId,
                        lines = state.cartLines,
                        discountPercent = state.discountPercent,
                        discountAmount = state.discountAmount,
                        orderType = state.orderType.code,
                        customerName = state.customerName,
                        cartRevision = localCartRevision,
                        isDraft = true
                    )
                    if (syncRes.isSuccess) {
                        val synced = syncRes.getOrThrow()
                        val baseFin = calculateFinancials(state.cartLines, state.discountPercent, state.discountAmount, state.customerTipAmount)
                        val baseCents = ((baseFin.discountedSubtotal + baseFin.salesTax) * 100.0).roundToLong()
                        val ledger = synced.paymentLedger ?: PaymentLedgerState(
                            baseTotalCents = baseCents,
                            splitTargetCents = baseCents,
                            remainingBalanceCents = baseCents
                        )
                        _uiState.update {
                            it.copy(
                                activeSessionId = synced.sessionId.ifBlank { it.activeSessionId },
                                paymentLedger = ledger,
                                activeSplitModal = true,
                                isNetworkLoading = false
                            )
                        }
                        return@launch
                    } else {
                        val err = syncRes.exceptionOrNull()
                        logDiagnostic("Split open pre-sync warning: ${toDiagnosticError(err)}")
                    }
                }
                val baseCents = ((state.financials.discountedSubtotal + state.financials.salesTax) * 100.0).roundToLong()
                val frozenTipCents = if (state.paymentLedger?.tipMode == "ORDER_FROZEN") {
                    state.paymentLedger.frozenTipCents
                } else {
                    (state.customerTipAmount * 100.0).roundToLong()
                }
                val defaultTarget = baseCents + frozenTipCents
                _uiState.update {
                    it.copy(
                        paymentLedger = it.paymentLedger ?: PaymentLedgerState(
                            baseTotalCents = baseCents,
                            tipMode = if (frozenTipCents > 0L) "ORDER_FROZEN" else "PER_TENDER",
                            frozenTipCents = frozenTipCents,
                            splitTargetCents = defaultTarget,
                            remainingBalanceCents = defaultTarget
                        ),
                        activeSplitModal = true,
                        isNetworkLoading = false
                    )
                }
            } finally {
                _uiState.update { it.copy(isNetworkLoading = false) }
            }
        }
    }

    fun closeSplitPaymentModal() {
        _uiState.update { it.copy(activeSplitModal = false) }
    }

    fun setSplitTipMode(mode: String) {
        val state = _uiState.value
        val frozenCents = if (mode == "ORDER_FROZEN") (state.customerTipAmount * 100.0).roundToLong() else 0L
        viewModelScope.launch {
            _uiState.update { it.copy(isNetworkLoading = true) }
            val res = apiClient.setSplitTipMode(state.pairedDeviceId, mode, frozenCents)
            _uiState.update { it.copy(isNetworkLoading = false) }
            if (res.isSuccess) {
                val ledger = res.getOrThrow()
                _uiState.update { cur ->
                    val newFin = calculateFinancials(cur.cartLines, cur.discountPercent, cur.discountAmount, ledger.totalTipCents / 100.0)
                    cur.copy(paymentLedger = ledger, financials = newFin)
                }
                showToast(if (mode == "ORDER_FROZEN") "Whole-order tip locked." else "Switched to individual card tips.")
            } else {
                showToast(sanitizeUserError(res.exceptionOrNull(), "Unable to update tip mode."))
            }
        }
    }

    fun createEqualSplitPlan(peopleCount: Int) {
        val state = _uiState.value
        viewModelScope.launch {
            _uiState.update { it.copy(isNetworkLoading = true) }
            val res = apiClient.createEqualSplitPlan(state.pairedDeviceId, peopleCount)
            _uiState.update { it.copy(isNetworkLoading = false) }
            if (res.isSuccess) {
                _uiState.update { it.copy(paymentLedger = res.getOrThrow()) }
            } else {
                showToast(sanitizeUserError(res.exceptionOrNull(), "Unable to calculate equal split."))
            }
        }
    }

    fun executeSplitCashTender(amountCents: Long, cashReceivedCents: Long, shareIndex: Int? = null) {
        val state = _uiState.value
        if (cashTenderInFlight || state.isNetworkLoading || state.isPaid) return
        val remainingCents = state.paymentLedger?.remainingBalanceCents ?: ((state.financials.grandTotal * 100.0).roundToLong())
        if (!SplitMathEngine.isValidSplitPaymentAmount(amountCents, remainingCents)) {
            showToast("Enter a cash amount between \$0.01 and $${"%.2f".format(remainingCents / 100.0)}.")
            return
        }
        if (cashReceivedCents < amountCents) {
            showToast("Cash received must be at least $${"%.2f".format(amountCents / 100.0)}.")
            return
        }

        val idemp = "sc_${System.currentTimeMillis()}_${(1000..9999).random()}"
        cashTenderInFlight = true
        viewModelScope.launch {
            _uiState.update { it.copy(isNetworkLoading = true) }
            val res = apiClient.recordSplitCashTender(
                deviceId = state.pairedDeviceId,
                amountCents = amountCents,
                cashReceivedCents = cashReceivedCents,
                idempotencyKey = idemp,
                shareIndex = shareIndex
            )
            cashTenderInFlight = false
            _uiState.update { it.copy(isNetworkLoading = false) }
            if (res.isSuccess) {
                val out = res.getOrThrow()
                val updatedLedger = out.paymentLedger
                val appliedFormatted = "$${"%.2f".format(out.amountApplied)}"
                val changeFormatted = "$${"%.2f".format(out.changeDue)}"
                if (out.settled) {
                    val activeTenders = updatedLedger?.tenders?.filter { it.status == "CAPTURED" || it.status == "AUTHORIZED" }.orEmpty()
                    val totalTip = (updatedLedger?.totalTipCents ?: 0L) / 100.0
                    val paidFin = calculateFinancials(state.cartLines, state.discountPercent, state.discountAmount, totalTip)
                    val summaryLabel = buildMixedSummaryLabel(activeTenders)
                    _uiState.update {
                        it.copy(
                            paymentLedger = updatedLedger,
                            settledReceiptTenders = activeTenders,
                            isPaid = true,
                            paymentState = PaymentState.PAID,
                            paidMethod = summaryLabel,
                            completedOrderId = out.orderId ?: it.completedOrderId,
                            isChargingOnPixel = false,
                            activeSplitModal = false,
                            financials = paidFin,
                            lastPaymentError = null
                        )
                    }
                    logDiagnostic("Settled split order #${out.orderId} (final cash $appliedFormatted, change $changeFormatted)")
                    showToast("Order Paid • Cash $appliedFormatted (Change $changeFormatted)")
                    loadOrders()
                } else {
                    _uiState.update {
                        it.copy(
                            paymentLedger = updatedLedger,
                            paymentState = PaymentState.PARTIALLY_PAID,
                            isChargingOnPixel = false,
                            lastPaymentError = null
                        )
                    }
                    val leftDollars = "$${"%.2f".format((updatedLedger?.remainingBalanceCents ?: 0L) / 100.0)}"
                    logDiagnostic("Recorded partial CASH $appliedFormatted (change $changeFormatted); remaining=$leftDollars")
                    showToast("Cash $appliedFormatted recorded (Change $changeFormatted) • $leftDollars remaining")
                }
            } else {
                val err = res.exceptionOrNull()
                logDiagnostic("Split cash error: ${toDiagnosticError(err)}")
                showToast(sanitizeUserError(err, "Unable to record cash payment."))
            }
        }
    }

    fun startSplitCardOnPixel(amountCents: Long, shareIndex: Int? = null) {
        val state = _uiState.value
        val remainingCents = state.paymentLedger?.remainingBalanceCents ?: ((state.financials.grandTotal * 100.0).roundToLong())
        if (!SplitMathEngine.isValidSplitPaymentAmount(amountCents, remainingCents)) {
            showToast("Enter a card amount between \$0.01 and $${"%.2f".format(remainingCents / 100.0)}.")
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isNetworkLoading = true) }
            try {
                val res = apiClient.startSplitCardTender(state.pairedDeviceId, amountCents, shareIndex)
                if (res.isSuccess) {
                    val ledger = res.getOrThrow()
                    _uiState.update {
                        it.copy(
                            paymentLedger = ledger,
                            isChargingOnPixel = true,
                            paymentState = PaymentState.WAITING_FOR_CUSTOMER,
                            pixelSessionStatus = "SPLIT_CARD_PAYMENT",
                            lastPaymentError = null
                        )
                    }
                    startCustomerDisplayPoller()
                    logDiagnostic("Sent partial card request $${"%.2f".format(amountCents / 100.0)} to Pixel 8a")
                    showToast("Sent $${"%.2f".format(amountCents / 100.0)} card prompt to Pixel 8a.")
                } else {
                    val err = res.exceptionOrNull()
                    logDiagnostic("Split card start failed: ${toDiagnosticError(err)}")
                    showToast(sanitizeUserError(err, "Unable to send card prompt to Pixel 8a."))
                }
            } finally {
                _uiState.update { it.copy(isNetworkLoading = false) }
            }
        }
    }

    fun cancelPendingSplitCard() {
        val state = _uiState.value
        viewModelScope.launch {
            _uiState.update { it.copy(isNetworkLoading = true) }
            try {
                val res = apiClient.cancelSplitCardTender(state.pairedDeviceId)
                if (res.isSuccess) {
                    val ledger = res.getOrThrow()
                    val fallbackState = if (ledger.hasCompletedOrAuthorizedTenders) {
                        PaymentState.PARTIALLY_PAID
                    } else {
                        PaymentState.UNPAID
                    }
                    _uiState.update {
                        it.copy(
                            paymentLedger = ledger,
                            isChargingOnPixel = false,
                            paymentState = fallbackState,
                            pixelSessionStatus = if (ledger.hasCompletedOrAuthorizedTenders) "PARTIAL_PAYMENT_APPROVED" else "ORDER_REVIEW",
                            lastPaymentError = null
                        )
                    }
                    logDiagnostic("Canceled pending card prompt on Pixel 8a")
                    showToast("Pending card prompt canceled. Ready for Cash or Card.")
                } else {
                    val err = res.exceptionOrNull()
                    logDiagnostic("Cancel split card prompt failed: ${toDiagnosticError(err)}")
                    showToast(sanitizeUserError(err, "Unable to cancel card prompt right now."))
                }
            } finally {
                _uiState.update { it.copy(isNetworkLoading = false) }
            }
        }
    }

    fun startSplitOnSquareTerminal(amountCents: Long, terminalDeviceId: String) {
        val state = _uiState.value
        val remainingCents = state.paymentLedger?.remainingBalanceCents ?: 0L
        if (!SplitMathEngine.isValidSplitPaymentAmount(amountCents, remainingCents)) {
            showToast("Enter a valid split amount up to remaining balance.")
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isNetworkLoading = true) }
            val res = apiClient.startSplitTerminalTender(state.pairedDeviceId, amountCents, terminalDeviceId)
            _uiState.update { it.copy(isNetworkLoading = false) }
            if (res.isSuccess) {
                val ledger = res.getOrThrow()
                _uiState.update {
                    it.copy(
                        paymentLedger = ledger,
                        paymentState = PaymentState.PAYMENT_PROCESSING,
                        isChargingOnPixel = true
                    )
                }
                showToast("Sent $${"%.2f".format(amountCents / 100.0)} to Square Terminal.")
            } else {
                val err = res.exceptionOrNull()
                logDiagnostic("Split terminal fallback failed: ${toDiagnosticError(err)}")
                showToast(sanitizeUserError(err, "Square Terminal split fallback unavailable."))
            }
        }
    }

    fun openSplitVoidPinModal() {
        _uiState.update { it.copy(activeSplitVoidPinModal = true) }
    }

    fun closeSplitVoidPinModal() {
        _uiState.update { it.copy(activeSplitVoidPinModal = false) }
    }

    fun cancelAndReverseSplit(managerPin: String, reason: String = "Cashier split reversal") {
        val state = _uiState.value
        viewModelScope.launch {
            _uiState.update { it.copy(isNetworkLoading = true) }
            val res = apiClient.cancelAndReverseSplit(state.pairedDeviceId, managerPin, reason)
            _uiState.update { it.copy(isNetworkLoading = false) }
            if (res.isSuccess) {
                val ledger = res.getOrThrow()
                _uiState.update {
                    it.copy(
                        paymentLedger = ledger,
                        activeSplitVoidPinModal = false,
                        activeSplitModal = false,
                        isChargingOnPixel = false,
                        isPaid = false,
                        paymentState = PaymentState.CANCELED,
                        pixelSessionStatus = "CANCELLED",
                        settledReceiptTenders = emptyList(),
                        lastPaymentError = null
                    )
                }
                logDiagnostic("Authorized split reversal completed cleanly.")
                showToast("Collected payments voided/reversed cleanly.")
                loadOrders()
            } else {
                val err = res.exceptionOrNull()
                logDiagnostic("Split reversal failed: ${toDiagnosticError(err)}")
                showToast(sanitizeUserError(err, "Unable to reverse split payment."))
            }
        }
    }

    private fun buildMixedSummaryLabel(tenders: List<SplitTenderRecord>): String {
        if (tenders.isEmpty()) return "Paid"
        if (tenders.size == 1) return tenders.first().label
        val cashCount = tenders.count { it.type == "CASH" }
        val cardCount = tenders.count { it.type != "CASH" }
        return when {
            cashCount > 0 && cardCount > 0 -> if (cardCount > 1) "Mixed (Cash + $cardCount Cards)" else "Mixed (Cash + Card)"
            cardCount > 1 -> "Split Cards ($cardCount)"
            else -> "Split Cash ($cashCount)"
        }
    }

    fun updateCashReceived(amount: Double) {
        val state = _uiState.value
        val baseTotalNoTip = calculateFinancials(state.cartLines, state.discountPercent, state.discountAmount, 0.0).grandTotal
        val change = if (amount >= baseTotalNoTip) ((amount - baseTotalNoTip) * 100.0).roundToLong() / 100.0 else 0.0
        _uiState.update {
            it.copy(cashReceived = amount, cashChangeDue = change)
        }
    }

    fun executeCashPayment() {
        val state = _uiState.value
        if (cashTenderInFlight || state.isNetworkLoading || state.isPaid) return
        val baseFin = calculateFinancials(state.cartLines, state.discountPercent, state.discountAmount, 0.0)
        val total = baseFin.grandTotal
        if ((state.cashReceived * 100.0).roundToLong() < (total * 100.0).roundToLong()) {
            showToast("Insufficient cash. Total is $${"%.2f".format(total)}, received $${"%.2f".format(state.cashReceived)}.")
            return
        }

        val idempKey = pendingCashIdempotencyKey ?: "cash_${state.activeSessionId ?: "reg"}_${(total * 100.0).roundToLong()}_${System.currentTimeMillis()}".also {
            pendingCashIdempotencyKey = it
        }
        cashTenderInFlight = true

        viewModelScope.launch {
            _uiState.update { it.copy(isNetworkLoading = true) }
            val res = apiClient.tenderCash(
                deviceId = state.pairedDeviceId,
                sessionId = state.activeSessionId,
                lines = state.cartLines,
                cashReceived = state.cashReceived,
                orderType = state.orderType.code,
                customerName = state.customerName,
                notes = state.notes,
                discountPercent = state.discountPercent,
                discountAmount = state.discountAmount,
                idempotencyKey = idempKey
            )

            cashTenderInFlight = false
            _uiState.update { it.copy(isNetworkLoading = false, activeCashTenderModal = false) }

            if (res.isSuccess) {
                val tender = res.getOrThrow()
                showToast("Cash Tendered: $${"%.2f".format(tender.cashReceived)} • Change: $${"%.2f".format(tender.changeDue)}")
                _uiState.update {
                    it.copy(
                        isPaid = true,
                        paymentState = PaymentState.PAID,
                        paidMethod = "Cash",
                        activeSessionId = tender.sessionId.ifBlank { it.activeSessionId },
                        completedOrderId = tender.orderId,
                        isChargingOnPixel = false,
                        financials = baseFin,
                        customerTipAmount = 0.0,
                        customerTipPercent = "",
                        lastPaymentError = null
                    )
                }
                logDiagnostic("Completed CASH order #${tender.orderId} ($${tender.grandTotal})")
                loadOrders()
            } else {
                val err = res.exceptionOrNull()
                logDiagnostic("Cash tender failed: ${toDiagnosticError(err)}")
                showToast(sanitizeUserError(err, "Cash payment could not be recorded."))
            }
        }
    }

    fun holdOrder() {
        val state = _uiState.value
        if (state.cartLines.isEmpty()) {
            showToast("Cart is empty.")
            return
        }
        if (state.isPaid) {
            showToast("Paid tickets cannot be held.")
            return
        }

        viewModelScope.launch {
            val res = apiClient.saveHeldOrder(
                customerName = state.customerName,
                orderType = state.orderType.code,
                lines = state.cartLines,
                notes = state.notes,
                discountPercent = state.discountPercent,
                discountAmount = state.discountAmount
            )
            if (res.isSuccess) {
                showToast("Order held successfully (#${res.getOrThrow()})")
                clearCart()
                loadHeldOrders()
            } else {
                val err = res.exceptionOrNull()
                logDiagnostic("Hold order failed: ${toDiagnosticError(err)}")
                showToast(sanitizeUserError(err, "Unable to hold order right now."))
            }
        }
    }

    fun resumeHeldOrder(ticket: HeldTicket) {
        if (_uiState.value.isPaid) {
            startNewTicket()
        }
        viewModelScope.launch {
            apiClient.releaseHeldOrder(ticket.draftId)
            val enrichedLines = ticket.lines.map { line ->
                val imgUrl = line.img.ifBlank { repository.findImgForItem(line.itemId, line.name) }
                if (imgUrl != line.img) line.copy(img = imgUrl) else line
            }
            val parsedType = OrderType.entries.find { it.code.equals(ticket.orderType, ignoreCase = true) } ?: OrderType.WALK_IN
            _uiState.update {
                val newFinancials = calculateFinancials(enrichedLines, ticket.discountPercent, ticket.discountAmount, 0.0)
                it.copy(
                    currentTab = PosRegisterTab.REGISTER,
                    cartLines = enrichedLines,
                    orderType = parsedType,
                    customerName = ticket.customerName,
                    notes = ticket.notes,
                    discountPercent = ticket.discountPercent,
                    discountAmount = ticket.discountAmount,
                    financials = newFinancials,
                    isPaid = false,
                    paymentState = PaymentState.UNPAID,
                    isChargingOnPixel = false,
                    customerTipAmount = 0.0,
                    customerTipPercent = "",
                    customerEditRequested = false
                )
            }
            showToast("Resumed held ticket #${ticket.draftId}")
            syncCartToBackend()
            loadHeldOrders()
        }
    }

    fun startNewTicket() {
        val current = _uiState.value
        if (!current.isPaid && current.paymentLedger?.hasCompletedOrAuthorizedTenders == true) {
            showToast("Cannot discard partially paid order. Complete payment or Void/Refund with Manager PIN.")
            _uiState.update { it.copy(activeSplitModal = true) }
            return
        }
        lastClosedSessionId = current.activeSessionId
        lastClosedOrderId = current.completedOrderId
        lastAutoReconcileKey = null
        localCartRevision = 0L
        pendingCashIdempotencyKey = null
        cartSyncJob?.cancel()

        // Atomic 0ms local reset so Cashier never sees stale PAID data
        _uiState.update {
            it.copy(
                cartLines = emptyList(),
                financials = FinancialSnapshot(),
                orderType = OrderType.WALK_IN,
                customerName = "Walk-in Guest",
                notes = "",
                discountPercent = 0.0,
                discountAmount = 0.0,
                activeModifierModal = null,
                activeCustomItemModal = false,
                activeCashTenderModal = false,
                activeSplitModal = false,
                activeSplitVoidPinModal = false,
                paymentLedger = null,
                settledReceiptTenders = emptyList(),
                activeSessionId = null,
                isPaid = false,
                paidMethod = null,
                completedOrderId = null,
                isChargingOnPixel = false,
                paymentState = PaymentState.UNPAID,
                pixelSessionStatus = "WELCOME_IDLE",
                customerTipAmount = 0.0,
                customerTipPercent = "",
                customerTipRevision = 0L,
                customerEditRequested = false,
                appliedRewardLabel = "",
                pendingPromotion = null,
                lastPaymentError = null
            )
        }

        val deviceId = current.pairedDeviceId
        val prevResetJob = resetSessionJob
        resetSessionJob = viewModelScope.launch {
            try { prevResetJob?.join() } catch (_: Throwable) {}
            apiClient.resetSession(deviceId, lastClosedSessionId, lastClosedOrderId)
        }
        showToast("Started new ticket. Ready for next customer.")
    }

    fun selectOrderDetails(order: PosOrder?) {
        _uiState.update { it.copy(selectedOrderDetails = order) }
    }

    fun openOrderFromNotification(orderId: String) {
        if (orderId.isBlank()) return
        _uiState.update { state ->
            val found = state.recentOrders.find { it.orderId == orderId }
            state.copy(
                currentTab = PosRegisterTab.ORDERS,
                selectedOrderDetails = found ?: state.selectedOrderDetails,
                activeNewOrderAlert = if (state.activeNewOrderAlert?.orderId == orderId) null else state.activeNewOrderAlert
            )
        }
        loadOrders()
    }

    fun dismissNewOrderAlert() {
        _uiState.update { it.copy(activeNewOrderAlert = null) }
    }

    fun updateOrderStatus(orderId: String, newStatus: String, collectionName: String = "orders") {
        viewModelScope.launch {
            val res = apiClient.updateOrderStatus(orderId, newStatus, collectionName)
            if (res.isSuccess) {
                showToast("Order #$orderId updated to ${newStatus.uppercase()}")
                loadOrders()
                _uiState.update { current ->
                    val updatedSelected = if (current.selectedOrderDetails?.orderId == orderId) {
                        current.selectedOrderDetails.copy(status = newStatus)
                    } else current.selectedOrderDetails
                    current.copy(selectedOrderDetails = updatedSelected)
                }
            } else {
                val err = res.exceptionOrNull()
                logDiagnostic("Order status update failed ($orderId): ${toDiagnosticError(err)}")
                showToast(sanitizeUserError(err, "Unable to update order status."))
            }
        }
    }

    fun loadOrders() {
        viewModelScope.launch {
            val res = apiClient.fetchOrders()
            if (res.isSuccess) {
                val newOrders = res.getOrThrow().map { ord ->
                    val enrichedLines = ord.lines.map { l ->
                        if (l.img.isNotBlank()) l else l.copy(img = repository.findImgForItem(l.itemId, l.name))
                    }
                    if (enrichedLines != ord.lines) ord.copy(lines = enrichedLines) else ord
                }

                val unread = newOrders.count { it.status.equals("pending", ignoreCase = true) || it.status.equals("new", ignoreCase = true) }
                val now = System.currentTimeMillis()
                val freshnessWindowMs = 12L * 60L * 60L * 1000L // Recover missed orders within active 12h shift window

                val freshIncoming = newOrders.filter { o ->
                    val isPending = o.status.equals("pending", ignoreCase = true) || o.status.equals("new", ignoreCase = true)
                    val isIncomingCustomerChannel = isIncomingOrderChannel(o)
                    val unseen = !notifiedOrderIds.contains(o.orderId)
                    val recentEnough = (now - o.createdAt) <= freshnessWindowMs || hasCompletedInitialOrderLoad
                    isPending && isIncomingCustomerChannel && unseen && recentEnough
                }

                hasCompletedInitialOrderLoad = true
                var latestAlert: PosOrder? = null
                if (freshIncoming.isNotEmpty()) {
                    latestAlert = freshIncoming.first()
                    val current = _uiState.value
                    val suppressSound = current.isChargingOnPixel || current.paymentState == PaymentState.PAYMENT_PROCESSING
                    freshIncoming.forEach { recordOrderNotified(it.orderId) }
                    notificationHelper.notifyNewOnlineOrder(latestAlert, suppressSound = suppressSound)
                    logDiagnostic("New incoming order alert: #${latestAlert.orderId} (${latestAlert.orderType})")
                }

                _uiState.update { state ->
                    val refreshedSelected = state.selectedOrderDetails?.let { sel ->
                        newOrders.find { it.orderId == sel.orderId } ?: sel
                    }
                    state.copy(
                        recentOrders = newOrders,
                        unreadOrderCount = unread,
                        selectedOrderDetails = refreshedSelected,
                        activeNewOrderAlert = latestAlert ?: state.activeNewOrderAlert
                    )
                }
            }
        }
    }

    private fun isIncomingOrderChannel(order: PosOrder): Boolean {
        val typeLower = order.orderType.lowercase()
        val srcLower = order.source.lowercase()
        if (order.isCatering || order.isScheduled) return true
        if (typeLower in listOf("pickup", "delivery", "phone", "scheduled", "preorder", "online", "catering")) return true
        return srcLower.contains("website") || srcLower.contains("online") ||
            srcLower.contains("web") || srcLower.contains("catering") || srcLower.contains("delivery")
    }

    private fun loadNotifiedOrderCache() {
        try {
            val saved = notificationPrefs?.getStringSet("notified_order_ids", emptySet()).orEmpty()
            notifiedOrderIds.addAll(saved)
        } catch (_: Throwable) {}
    }

    private fun recordOrderNotified(orderId: String) {
        if (notifiedOrderIds.add(orderId)) {
            if (notifiedOrderIds.size > 150) {
                val iterator = notifiedOrderIds.iterator()
                if (iterator.hasNext()) {
                    iterator.next()
                    iterator.remove()
                }
            }
            try {
                notificationPrefs?.edit()?.putStringSet("notified_order_ids", notifiedOrderIds.toSet())?.apply()
            } catch (_: Throwable) {}
        }
    }

    private fun startOrdersPoller() {
        ordersPollerJob?.cancel()
        ordersPollerJob = viewModelScope.launch {
            while (isActive) {
                loadOrders()
                delay(7000)
            }
        }
    }

    fun loadHeldOrders() {
        viewModelScope.launch {
            val res = apiClient.fetchHeldOrders()
            if (res.isSuccess) {
                val enriched = res.getOrThrow().map { draft ->
                    draft.copy(
                        lines = draft.lines.map { l ->
                            if (l.img.isNotBlank()) l else l.copy(img = repository.findImgForItem(l.itemId, l.name))
                        }
                    )
                }
                _uiState.update { it.copy(heldDrafts = enriched) }
            }
        }
    }

    fun checkDeviceStatus() {
        viewModelScope.launch {
            val start = System.currentTimeMillis()
            val res = apiClient.pollCustomerSession(_uiState.value.pairedDeviceId)
            val latency = System.currentTimeMillis() - start
            if (res.isSuccess) {
                consecutivePollFailures = 0
                handlePolledSession(res.getOrThrow(), latency)
            } else {
                val err = res.exceptionOrNull()
                logDiagnostic("Device status check failed: ${toDiagnosticError(err)}")
            }
        }
    }

    fun reconnectPixelTerminal() {
        apiClient.preferBoundDiscoveryNext = true
        consecutivePollFailures = 0
        lastAutoReconcileKey = null
        _uiState.update {
            it.copy(
                syncState = SyncConnectionState.CONNECTING,
                isNetworkLoading = true,
                lastSyncError = null
            )
        }
        viewModelScope.launch {
            val start = System.currentTimeMillis()
            val res = apiClient.pollCustomerSession(_uiState.value.pairedDeviceId)
            val latency = System.currentTimeMillis() - start
            _uiState.update { it.copy(isNetworkLoading = false) }
            if (res.isSuccess) {
                val live = res.getOrThrow()
                handlePolledSession(live, latency)
                val msg = if (live.isDeviceConnected) {
                    "Customer Pixel connected (${latency}ms)."
                } else {
                    "Server synced, waiting for Customer Pixel app to come online."
                }
                showToast(msg)
                logDiagnostic("Manual reconnect result: connected=${live.isDeviceConnected}, device=${live.deviceId}, status=${live.status}, rtt=${latency}ms")
            } else {
                val err = res.exceptionOrNull()
                val cleanErr = sanitizeUserError(err, "Unable to reach checkout server. Check Wi-Fi and try again.")
                logDiagnostic("Manual reconnect failed: ${toDiagnosticError(err)}")
                _uiState.update {
                    it.copy(
                        isPixelConnected = false,
                        syncState = SyncConnectionState.DISCONNECTED,
                        lastSyncError = cleanErr
                    )
                }
                showToast(cleanErr)
            }
        }
    }

    fun generatePairingCode(onCodeGenerated: (String) -> Unit) {
        viewModelScope.launch {
            val res = apiClient.generatePairingCode()
            if (res.isSuccess) {
                apiClient.preferBoundDiscoveryNext = true
                onCodeGenerated(res.getOrThrow())
                logDiagnostic("Generated 6-digit pairing code for register ${apiClient.registerId}")
            } else {
                val err = res.exceptionOrNull()
                logDiagnostic("Generate pairing code failed: ${toDiagnosticError(err)}")
                showToast(sanitizeUserError(err, "Unable to generate pairing code right now."))
            }
        }
    }

    private fun refreshAndRecoverActiveSession() {
        viewModelScope.launch {
            val start = System.currentTimeMillis()
            val pollRes = apiClient.pollCustomerSession(_uiState.value.pairedDeviceId)
            val latency = System.currentTimeMillis() - start
            if (pollRes.isSuccess) {
                handlePolledSession(pollRes.getOrThrow(), latency)
            } else {
                val err = pollRes.exceptionOrNull()
                logDiagnostic("Recovery poll failed: ${toDiagnosticError(err)}")
            }
        }
    }

    private fun maybeAutoReconcile(live: CustomerDisplayState, reason: String) {
        val attemptKey = "${live.sessionId}:${live.paymentAttemptId ?: ""}:$reason"
        if (lastAutoReconcileKey == attemptKey) return
        lastAutoReconcileKey = attemptKey
        logDiagnostic("Auto-reconciling locked session ${live.sessionId} (reason=$reason)")
        reconcileActivePayment(autoTriggered = true)
    }

    private fun syncCartToBackend() {
        cartSyncJob?.cancel()
        cartSyncJob = viewModelScope.launch {
            try { resetSessionJob?.join() } catch (_: Throwable) {}
            delay(220) // Fast 220ms debounce prevents excessive writes while remaining responsive
            val s = _uiState.value
            if (s.isPaid || s.paymentState == PaymentState.PAYMENT_PROCESSING || s.paymentLedger?.hasCompletedOrAuthorizedTenders == true) return@launch

            localCartRevision += 1L
            val sentRevision = localCartRevision
            _uiState.update { it.copy(syncState = SyncConnectionState.SYNCHRONIZING) }

            val start = System.currentTimeMillis()
            val res = apiClient.updateCart(
                deviceId = s.pairedDeviceId,
                sessionId = s.activeSessionId,
                lines = s.cartLines,
                discountPercent = s.discountPercent,
                discountAmount = s.discountAmount,
                orderType = s.orderType.code,
                customerName = s.customerName,
                cartRevision = sentRevision,
                isDraft = !s.isChargingOnPixel
            )
            val latency = System.currentTimeMillis() - start

            if (res.isSuccess) {
                val syncedSession = res.getOrThrow()
                _uiState.update { current ->
                    current.copy(
                        activeSessionId = syncedSession.sessionId.ifBlank { current.activeSessionId },
                        syncState = if (current.isPixelConnected) SyncConnectionState.CONNECTED else SyncConnectionState.DISCONNECTED,
                        lastSyncLatencyMs = latency,
                        lastSyncError = null
                    )
                }
            } else {
                val err = res.exceptionOrNull()
                val cleanErr = sanitizeUserError(err, "Unable to synchronize cart.")
                logDiagnostic("Cart sync error: ${toDiagnosticError(err)}")

                val apiErr = err as? PosApiException
                val isPaymentLock = apiErr != null && (
                    apiErr.httpCode == 409 ||
                        apiErr.errorCode in listOf(
                            "CANNOT_MODIFY_CART_DURING_PAYMENT",
                            "PAYMENT_IN_FLIGHT",
                            "CANNOT_MODIFY_PAID_SESSION",
                            "SESSION_ALREADY_PAID"
                        )
                    )

                if (isPaymentLock) {
                    _uiState.update { current ->
                        current.copy(
                            syncState = if (apiErr?.errorCode == "CANNOT_MODIFY_PAID_SESSION" || apiErr?.errorCode == "SESSION_ALREADY_PAID") {
                                if (current.isPixelConnected) SyncConnectionState.CONNECTED else SyncConnectionState.DISCONNECTED
                            } else {
                                SyncConnectionState.PAYMENT_PROCESSING
                            },
                            lastSyncError = cleanErr
                        )
                    }
                    showToast(cleanErr)
                    refreshAndRecoverActiveSession()
                } else {
                    // Do NOT falsely mark Customer Pixel offline on transient cart POST errors; heartbeat drives connectivity.
                    _uiState.update { current ->
                        current.copy(
                            syncState = if (current.isPixelConnected) SyncConnectionState.CONNECTED else SyncConnectionState.DISCONNECTED,
                            lastSyncError = cleanErr
                        )
                    }
                }
            }
        }
    }

    private fun startCustomerDisplayPoller() {
        pollerJob?.cancel()
        pollerJob = viewModelScope.launch {
            while (isActive) {
                val state = _uiState.value
                val t0 = System.currentTimeMillis()
                val pollResult = apiClient.pollCustomerSession(state.pairedDeviceId)
                val pollLatency = System.currentTimeMillis() - t0
                if (pollResult.isSuccess) {
                    consecutivePollFailures = 0
                    val live = pollResult.getOrThrow()
                    handlePolledSession(live, pollLatency)
                } else {
                    consecutivePollFailures += 1
                    val err = pollResult.exceptionOrNull()
                    logDiagnostic("Poll failure #$consecutivePollFailures: ${toDiagnosticError(err)}")
                    if (consecutivePollFailures >= 2) {
                        val cleanErr = sanitizeUserError(err, "Customer server unreachable. Tap Reconnect.")
                        _uiState.update {
                            it.copy(
                                isPixelConnected = false,
                                syncState = SyncConnectionState.DISCONNECTED,
                                lastSyncError = cleanErr
                            )
                        }
                    }
                }

                val updated = _uiState.value
                val fastPoll = updated.isChargingOnPixel ||
                    updated.cartLines.isNotEmpty() ||
                    updated.pendingPromotion != null ||
                    updated.pixelSessionStatus in listOf("WAITING_FOR_TIP", "READY_FOR_PAYMENT", "PAYMENT_PROCESSING", "PAYMENT_VERIFICATION_FAILED", "PROMOTION")
                delay(if (fastPoll) 500L else 1500L)
            }
        }
    }

    private fun adoptDiscoveredDeviceIfNeeded(live: CustomerDisplayState) {
        val current = _uiState.value
        val candidateId = when {
            live.boundDeviceId.isNotBlank() &&
                live.boundDeviceId != current.pairedDeviceId &&
                (live.boundAtMs > lastBoundAtMs || current.pairedDeviceId == "pixel8a_terminal_01") -> live.boundDeviceId
            live.deviceId.isNotBlank() &&
                live.deviceId != current.pairedDeviceId &&
                current.pairedDeviceId == "pixel8a_terminal_01" -> live.deviceId
            else -> null
        }
        if (candidateId != null) {
            lastBoundAtMs = maxOf(lastBoundAtMs, live.boundAtMs)
            savePairingDevice(candidateId, lastBoundAtMs)
            _uiState.update { it.copy(pairedDeviceId = candidateId) }
            logDiagnostic("Adopted paired Customer Pixel deviceId=$candidateId (boundAt=$lastBoundAtMs)")
        } else if (live.boundAtMs > lastBoundAtMs && live.boundDeviceId == current.pairedDeviceId) {
            lastBoundAtMs = live.boundAtMs
            savePairingDevice(current.pairedDeviceId, lastBoundAtMs)
        }
    }

    private fun recoverServerSessionIntoCashier(live: CustomerDisplayState, latencyMs: Long) {
        val enrichedLines = live.lines.map { l ->
            if (l.img.isNotBlank()) l else l.copy(img = repository.findImgForItem(l.itemId, l.name))
        }
        localCartRevision = maxOf(localCartRevision, live.cartRevision)
        val recalculated = calculateFinancials(
            lines = enrichedLines,
            discountPercent = 0.0,
            discountAmount = live.discountTotal,
            tipAmount = live.tipAmount
        )
        val isSuccess = live.status == "PAYMENT_SUCCESS" || live.paymentStatus == "PAID"
        val isProcessing = live.status == "PAYMENT_PROCESSING" || live.status == "PAYMENT_VERIFICATION_FAILED"
        val isDeclined = live.status == "PAYMENT_DECLINED" || live.status == "FAILED"
        val ledger = live.paymentLedger
        val hasSplitPartials = ledger?.hasCompletedOrAuthorizedTenders == true && !isSuccess
        val isWaiting = live.status == "WAITING_FOR_TIP" || live.status == "READY_FOR_PAYMENT" || live.status == "SPLIT_CARD_PAYMENT"
        val effectiveTipDollars = if (ledger != null) (ledger.totalTipCents / 100.0) else live.tipAmount
        val recalculatedWithLedger = calculateFinancials(
            lines = enrichedLines,
            discountPercent = 0.0,
            discountAmount = live.discountTotal,
            tipAmount = effectiveTipDollars
        )

        val recoveredPayState = when {
            isSuccess -> PaymentState.PAID
            isProcessing -> PaymentState.PAYMENT_PROCESSING
            hasSplitPartials && live.status == "SPLIT_CARD_PAYMENT" -> PaymentState.WAITING_FOR_CUSTOMER
            hasSplitPartials -> PaymentState.PARTIALLY_PAID
            isDeclined -> PaymentState.FAILED
            isWaiting -> PaymentState.WAITING_FOR_CUSTOMER
            else -> PaymentState.UNPAID
        }
        val recoveredSyncState = when {
            isProcessing -> SyncConnectionState.PAYMENT_PROCESSING
            live.isDeviceConnected -> SyncConnectionState.CONNECTED
            else -> SyncConnectionState.DISCONNECTED
        }

        val activeSettledTenders = ledger?.tenders?.filter { it.status == "CAPTURED" || it.status == "AUTHORIZED" }.orEmpty()
        _uiState.update { state ->
            state.copy(
                cartLines = enrichedLines,
                discountPercent = 0.0,
                discountAmount = live.discountTotal,
                financials = recalculatedWithLedger,
                paymentLedger = ledger,
                settledReceiptTenders = if (isSuccess) activeSettledTenders else emptyList(),
                activeSessionId = live.sessionId.ifBlank { state.activeSessionId },
                isPixelConnected = live.isDeviceConnected,
                syncState = recoveredSyncState,
                paymentState = recoveredPayState,
                pixelSessionStatus = live.status,
                lastSyncLatencyMs = latencyMs,
                lastSyncError = null,
                isPaid = isSuccess,
                paidMethod = if (isSuccess) (live.paymentDetails?.method ?: if (activeSettledTenders.size > 1) buildMixedSummaryLabel(activeSettledTenders) else "Square Card") else null,
                completedOrderId = if (isSuccess) live.completedOrderId else null,
                isChargingOnPixel = isProcessing || isWaiting || (ledger?.activeSplitTender != null),
                customerTipAmount = effectiveTipDollars,
                customerTipPercent = live.tipPercent,
                customerTipRevision = live.tipRevision,
                customerEditRequested = live.editRequested && !isProcessing && !isSuccess,
                appliedRewardLabel = live.appliedRewardLabel,
                lastPaymentError = if (isDeclined) "Previous card payment declined ($0 charged). Edit or retry." else null,
                pendingPromotion = live.promotionRequest?.takeIf { it.status == "PENDING_APPROVAL" }
            )
        }
        logDiagnostic("Recovered active server session ${live.sessionId} (status=${live.status}, lines=${enrichedLines.size})")

        if (isProcessing) {
            maybeAutoReconcile(live, reason = "recovered_locked_session")
        } else if (isSuccess) {
            loadOrders()
            showToast("Recovered paid ticket #${live.completedOrderId ?: ""}")
        }
    }

    private fun handlePolledSession(live: CustomerDisplayState, latencyMs: Long = 0L) {
        adoptDiscoveredDeviceIfNeeded(live)
        val current = _uiState.value

        // Drop stale closed session/order payloads when ready for next customer
        if (current.cartLines.isEmpty() && !current.isPaid) {
            val matchesClosed = (!lastClosedSessionId.isNullOrBlank() && live.sessionId == lastClosedSessionId) ||
                (!lastClosedOrderId.isNullOrBlank() && live.completedOrderId == lastClosedOrderId)
            if (matchesClosed) {
                _uiState.update {
                    it.copy(
                        isPixelConnected = live.isDeviceConnected,
                        syncState = if (live.isDeviceConnected) SyncConnectionState.CONNECTED else SyncConnectionState.DISCONNECTED,
                        lastSyncLatencyMs = latencyMs,
                        lastSyncError = null
                    )
                }
                return
            }
        }

        // Startup / empty-cart recovery: recover any locked, active, or unclosed paid session instead of ignoring it
        if (current.cartLines.isEmpty() && !current.isPaid && !current.isChargingOnPixel) {
            val shouldRecover = live.lines.isNotEmpty() && (
                live.status in listOf(
                    "PAYMENT_PROCESSING",
                    "PAYMENT_VERIFICATION_FAILED",
                    "PAYMENT_SUCCESS",
                    "WAITING_FOR_TIP",
                    "READY_FOR_PAYMENT",
                    "SPLIT_CARD_PAYMENT",
                    "PARTIALLY_PAID",
                    "READY_TO_SETTLE",
                    "PAYMENT_DECLINED"
                ) || (live.status == "PROMOTION" && !live.isExpired) ||
                    live.paymentLedger?.hasCompletedOrAuthorizedTenders == true
            )
            if (shouldRecover) {
                recoverServerSessionIntoCashier(live, latencyMs)
                return
            }

            _uiState.update {
                it.copy(
                    isPixelConnected = live.isDeviceConnected,
                    syncState = if (live.isDeviceConnected) SyncConnectionState.CONNECTED else SyncConnectionState.DISCONNECTED,
                    pixelSessionStatus = live.status,
                    customerTipAmount = 0.0,
                    customerTipPercent = "",
                    financials = FinancialSnapshot(),
                    lastSyncLatencyMs = latencyMs,
                    lastSyncError = null
                )
            }
            return
        }

        // If local cart collided with a DIFFERENT payment-locked server session, recover the locked session cleanly
        if (!current.isPaid &&
            !current.isChargingOnPixel &&
            live.lines.isNotEmpty() &&
            live.status in listOf("PAYMENT_PROCESSING", "PAYMENT_VERIFICATION_FAILED") &&
            live.sessionId != current.activeSessionId
        ) {
            recoverServerSessionIntoCashier(live, latencyMs)
            return
        }

        // Reject stale session downgrade after verified PAID ticket
        if (current.isPaid && live.paymentStatus != "PAID" && live.status != "PAYMENT_SUCCESS") {
            return
        }

        val isPaymentSuccess = (live.status == "PAYMENT_SUCCESS" || live.paymentStatus == "PAID")
        val isProcessing = (live.status == "PAYMENT_PROCESSING" || live.status == "PAYMENT_VERIFICATION_FAILED")
        val isDeclined = (live.status == "PAYMENT_DECLINED" || live.status == "FAILED")
        val isCanceled = (live.status == "CANCELLED")
        val sameOrNewerTip = (live.tipRevision >= current.customerTipRevision) || (live.sessionId != current.activeSessionId)
        val tipChanged = sameOrNewerTip &&
            ((live.tipAmount * 100.0).roundToLong() != (current.customerTipAmount * 100.0).roundToLong() ||
                live.tipPercent != current.customerTipPercent ||
                live.tipRevision > current.customerTipRevision)

        // Merge server-approved promotional free drink line or $2 discount if applied on server
        val serverPromoDrink = live.lines.firstOrNull { it.isPromotionalReward }
        val currentHasPromoDrink = current.cartLines.any { it.isPromotionalReward }
        var effectiveLines = current.cartLines
        if (serverPromoDrink != null && !currentHasPromoDrink && current.cartLines.isNotEmpty()) {
            val imgUrl = serverPromoDrink.img.ifBlank {
                repository.findImgForItem(serverPromoDrink.itemId, serverPromoDrink.name)
            }
            effectiveLines = current.cartLines + serverPromoDrink.copy(img = imgUrl)
        }
        val effectiveDiscountAmount = if (
            live.discountTotal > 0.0 &&
            current.discountAmount == 0.0 &&
            current.discountPercent == 0.0 &&
            (live.promotionRequest?.status == "APPROVED" || live.appliedRewardLabel.contains("$2"))
        ) {
            live.discountTotal
        } else current.discountAmount

        val liveLedger = live.paymentLedger
        val hasSplitPartials = liveLedger?.hasCompletedOrAuthorizedTenders == true && !isPaymentSuccess
        val isSplitCardActive = live.status == "SPLIT_CARD_PAYMENT" || liveLedger?.activeSplitTender != null
        val effectiveTip = when {
            liveLedger != null && liveLedger.tipMode == "PER_TENDER" -> {
                val activeTenderTip = liveLedger.activeSplitTender?.tipCents ?: 0L
                (liveLedger.totalTipCents + activeTenderTip) / 100.0
            }
            liveLedger != null && liveLedger.tipMode == "ORDER_FROZEN" -> {
                liveLedger.frozenTipCents / 100.0
            }
            tipChanged || isPaymentSuccess -> live.tipAmount
            else -> current.customerTipAmount
        }
        val recalculatedFinancials = calculateFinancials(
            effectiveLines,
            current.discountPercent,
            effectiveDiscountAmount,
            effectiveTip
        )
        val settledTendersNow = if (isPaymentSuccess) {
            liveLedger?.tenders?.filter { it.status == "CAPTURED" || it.status == "AUTHORIZED" }.orEmpty()
        } else current.settledReceiptTenders

        if (isPaymentSuccess && !current.isPaid) {
            showToast("Payment Approved: $${"%.2f".format(recalculatedFinancials.grandTotal)} • Order #${live.completedOrderId ?: ""}")
            logDiagnostic("Verified payment success via poller: Order #${live.completedOrderId} Total: $${recalculatedFinancials.grandTotal} Tip: $${effectiveTip}")
            loadOrders()
        } else if (hasSplitPartials && liveLedger != current.paymentLedger && (liveLedger?.tenders?.size ?: 0) > (current.paymentLedger?.tenders?.size ?: 0)) {
            val latestTender = liveLedger?.tenders?.lastOrNull()
            if (latestTender != null && (latestTender.status == "AUTHORIZED" || latestTender.status == "CAPTURED")) {
                showToast("${latestTender.label} $${"%.2f".format(latestTender.totalChargedCents / 100.0)} authorized • $${"%.2f".format((liveLedger.remainingBalanceCents) / 100.0)} left")
            }
            logDiagnostic("Split tender update synchronized: status=${live.status}, remaining=${liveLedger?.remainingBalanceCents}")
        } else if (tipChanged && (current.cartLines.isNotEmpty() || current.isChargingOnPixel)) {
            logDiagnostic("Synchronized tip from Pixel 8a: $${"%.2f".format(live.tipAmount)} (${live.tipPercent}, rev=${live.tipRevision})")
        } else if (isDeclined && current.paymentState != PaymentState.FAILED) {
            val safeReason = live.lastError?.takeIf { it.isNotBlank() && !it.contains("{") }
                ?: "Card payment did not complete. Edit order or retry."
            showToast(safeReason)
            logDiagnostic("Payment failed/declined on Pixel 8a: ${live.lastError ?: "none"}")
        } else if (isCanceled && (current.paymentState == PaymentState.PAYMENT_PROCESSING || current.isChargingOnPixel)) {
            showToast("Customer checkout canceled. Edit order or charge again.")
            logDiagnostic("Session transitioned to CANCELLED while waiting/processing (session=${live.sessionId})")
        } else if (live.editRequested && !current.customerEditRequested && !isProcessing && !isPaymentSuccess) {
            showToast("Customer requested an order edit on Pixel 8a.")
            logDiagnostic("Customer requested edit on Pixel 8a (session=${live.sessionId})")
        }

        val resolvedPayState = when {
            current.isPaid || isPaymentSuccess -> PaymentState.PAID
            isProcessing -> PaymentState.PAYMENT_PROCESSING
            isDeclined -> PaymentState.FAILED
            hasSplitPartials && !isSplitCardActive -> PaymentState.PARTIALLY_PAID
            isCanceled -> PaymentState.CANCELED
            isSplitCardActive || live.status == "WAITING_FOR_TIP" || live.status == "READY_FOR_PAYMENT" -> PaymentState.WAITING_FOR_CUSTOMER
            else -> if (current.isChargingOnPixel) PaymentState.WAITING_FOR_CUSTOMER else PaymentState.UNPAID
        }

        val resolvedSyncState = when {
            isProcessing -> SyncConnectionState.PAYMENT_PROCESSING
            live.isDeviceConnected -> SyncConnectionState.CONNECTED
            else -> SyncConnectionState.DISCONNECTED
        }

        val promoReq = live.promotionRequest
        _uiState.update { state ->
            state.copy(
                cartLines = effectiveLines,
                discountAmount = effectiveDiscountAmount,
                financials = if (tipChanged || isPaymentSuccess || effectiveLines !== state.cartLines || effectiveDiscountAmount != state.discountAmount || liveLedger != null) {
                    recalculatedFinancials
                } else state.financials,
                paymentLedger = liveLedger ?: state.paymentLedger,
                settledReceiptTenders = settledTendersNow,
                activeSplitModal = if (isPaymentSuccess) false else state.activeSplitModal,
                activeSessionId = live.sessionId.ifBlank { state.activeSessionId },
                isPixelConnected = live.isDeviceConnected,
                syncState = resolvedSyncState,
                paymentState = resolvedPayState,
                pixelSessionStatus = live.status,
                lastSyncLatencyMs = latencyMs,
                lastSyncError = null,
                isPaid = state.isPaid || isPaymentSuccess,
                paidMethod = if (isPaymentSuccess) (live.paymentDetails?.method ?: if (settledTendersNow.size > 1) buildMixedSummaryLabel(settledTendersNow) else "Square Card") else state.paidMethod,
                completedOrderId = if (isPaymentSuccess) (live.completedOrderId ?: state.completedOrderId) else state.completedOrderId,
                isChargingOnPixel = when {
                    isPaymentSuccess || isDeclined || isCanceled -> false
                    isProcessing || isSplitCardActive || live.status == "WAITING_FOR_TIP" || live.status == "READY_FOR_PAYMENT" -> true
                    hasSplitPartials -> false
                    else -> state.isChargingOnPixel
                },
                customerTipAmount = effectiveTip,
                customerTipPercent = if (tipChanged || isPaymentSuccess) live.tipPercent else state.customerTipPercent,
                customerTipRevision = maxOf(state.customerTipRevision, live.tipRevision),
                customerEditRequested = live.editRequested && !isProcessing && !isPaymentSuccess,
                appliedRewardLabel = live.appliedRewardLabel.ifBlank { state.appliedRewardLabel },
                lastPaymentError = when {
                    isDeclined -> live.lastError?.takeIf { it.isNotBlank() && !it.contains("{") } ?: "Card payment declined ($0 charged). Edit or retry."
                    isPaymentSuccess || isCanceled || (hasSplitPartials && live.lastError.isNullOrBlank()) -> null
                    !live.lastError.isNullOrBlank() && hasSplitPartials -> live.lastError.takeIf { !it.contains("{") }
                    else -> state.lastPaymentError
                },
                pendingPromotion = when {
                    promoReq?.status == "PENDING_APPROVAL" -> promoReq
                    promoReq?.status in listOf("APPROVED", "REJECTED", "IDLE") -> null
                    else -> state.pendingPromotion
                }
            )
        }

        // If payment is stuck processing after TTL expiry or prolonged customer terminal disconnect, verify with Square automatically
        if (isProcessing && (live.isExpired || (!live.isDeviceConnected && System.currentTimeMillis() - lastOfflineSyncAutoReconcileAtMs > 20000L))) {
            if (!live.isDeviceConnected) lastOfflineSyncAutoReconcileAtMs = System.currentTimeMillis()
            maybeAutoReconcile(
                live = live,
                reason = if (live.isExpired) "expired_during_payment" else "offline_during_payment"
            )
        }
    }

    private fun loadSavedPairingDevice() {
        try {
            val savedId = cashierPrefs?.getString("paired_device_id", null)?.trim()?.ifBlank { null }
            lastBoundAtMs = cashierPrefs?.getLong("last_bound_at_ms", 0L) ?: 0L
            if (savedId != null) {
                _uiState.update { it.copy(pairedDeviceId = savedId) }
            } else {
                apiClient.preferBoundDiscoveryNext = true
            }
        } catch (_: Throwable) {
            apiClient.preferBoundDiscoveryNext = true
        }
    }

    private fun savePairingDevice(deviceId: String, boundAtMs: Long) {
        try {
            cashierPrefs?.edit()
                ?.putString("paired_device_id", deviceId)
                ?.putLong("last_bound_at_ms", boundAtMs)
                ?.apply()
        } catch (_: Throwable) {}
    }

    private fun sanitizeUserError(t: Throwable?, fallback: String): String {
        if (t is PosApiException) return t.userMessage
        if (t != null) return PosApiErrorParser.fromThrowable(t, "client").userMessage.ifBlank { fallback }
        return fallback
    }

    private fun toDiagnosticError(t: Throwable?): String {
        return when (t) {
            is PosApiException -> t.technicalDetail
            null -> "Unknown error"
            else -> "${t::class.java.simpleName}: ${t.message}"
        }
    }

    private fun resolveItemGroups(item: CatalogItem): List<ModifierGroup> {
        if (item.modifiers.isNotEmpty()) return item.modifiers
        return buildList {
            if (item.variants.isNotEmpty()) {
                add(
                    ModifierGroup(
                        name = "Size / Variant",
                        required = true,
                        minSelections = 1,
                        maxSelections = 1,
                        multi = false,
                        isVariant = true,
                        options = item.variants.mapIndexed { idx, opt ->
                            opt.copy(optionIndex = if (opt.optionIndex >= 0) opt.optionIndex else idx)
                        }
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
                        priceMode = "surcharge",
                        options = item.addOns.mapIndexed { idx, opt ->
                            opt.copy(optionIndex = if (opt.optionIndex >= 0) opt.optionIndex else idx)
                        }
                    )
                )
            }
        }
    }

    private fun isSameModifierOption(a: ModifierOption, b: ModifierOption): Boolean {
        if (a.optionIndex >= 0 && b.optionIndex >= 0) {
            return a.optionIndex == b.optionIndex && a.name == b.name
        }
        return a.name == b.name && (a.price * 100.0).roundToLong() == (b.price * 100.0).roundToLong()
    }

    private fun modifierListsMatch(a: List<SelectedModifier>, b: List<SelectedModifier>): Boolean {
        if (a.size != b.size) return false
        val normA = a.map { "${it.groupName}|${it.name}|${it.optionIndex}|${(it.price * 100.0).roundToLong()}" }.sorted()
        val normB = b.map { "${it.groupName}|${it.name}|${it.optionIndex}|${(it.price * 100.0).roundToLong()}" }.sorted()
        return normA == normB
    }

    private fun calculateFinancials(
        lines: List<CartLineItem>,
        discountPercent: Double,
        discountAmount: Double,
        tipAmount: Double
    ): FinancialSnapshot = PosPricingEngine.calculateFinancials(lines, discountPercent, discountAmount, tipAmount)

    fun showToast(message: String) {
        _uiState.update { it.copy(toastMessage = message) }
        viewModelScope.launch {
            delay(3500)
            _uiState.update { if (it.toastMessage == message) it.copy(toastMessage = null) else it }
        }
    }

    private fun logDiagnostic(msg: String) {
        val timestamp = java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.US).format(java.util.Date())
        _uiState.update {
            it.copy(diagnosticLogs = (listOf("[$timestamp] $msg") + it.diagnosticLogs).take(60))
        }
    }

    internal fun stopPollersForTest() {
        pollerJob?.cancel()
        cartSyncJob?.cancel()
        ordersPollerJob?.cancel()
    }

    override fun onCleared() {
        super.onCleared()
        stopPollersForTest()
    }
}
