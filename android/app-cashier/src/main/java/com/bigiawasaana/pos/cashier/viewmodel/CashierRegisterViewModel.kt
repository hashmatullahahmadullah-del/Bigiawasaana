package com.bigiawasaana.pos.cashier.viewmodel

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.bigiawasaana.pos.cashier.data.model.*
import com.bigiawasaana.pos.cashier.data.network.PosCashierApiClient
import com.bigiawasaana.pos.cashier.data.repository.PosCatalogRepository
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.math.roundToLong

/**
 * BIGI AWASAANA NATIVE CHROMEOS CASHIER POS — REGISTER VIEWMODEL
 * MVVM architecture with immutable state flows and sub-100ms UI response times.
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
    val activeCashTenderModal: Boolean = false,
    val cashReceived: Double = 0.0,
    val cashChangeDue: Double = 0.0,
    val pairedDeviceId: String = "pixel8a_terminal_01",
    val isPixelConnected: Boolean = false,
    val pixelSessionStatus: String = "WELCOME_IDLE",
    val customerTipAmount: Double = 0.0,
    val customerTipPercent: String = "",
    val pendingPromotion: PromotionRequest? = null,
    val activeSessionId: String? = null,
    val isChargingOnPixel: Boolean = false,
    val isPaid: Boolean = false,
    val paidMethod: String? = null,
    val completedOrderId: String? = null,
    val recentOrders: List<PosOrder> = emptyList(),
    val heldDrafts: List<HeldTicket> = emptyList(),
    val toastMessage: String? = null,
    val diagnosticLogs: List<String> = emptyList(),
    val isNetworkLoading: Boolean = false
)

class CashierRegisterViewModel @JvmOverloads constructor(
    application: Application,
    private val repository: PosCatalogRepository = PosCatalogRepository(application),
    private val apiClient: PosCashierApiClient = PosCashierApiClient()
) : AndroidViewModel(application) {

    private val _uiState = MutableStateFlow(CashierUiState())
    val uiState: StateFlow<CashierUiState> = _uiState.asStateFlow()

    private var pollerJob: Job? = null
    private var cartSyncJob: Job? = null

    init {
        logDiagnostic("CashierRegisterViewModel initialized. Register ID: ${apiClient.registerId}")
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

    fun selectCategory(cat: String) {
        _uiState.update { it.copy(selectedCategory = cat) }
    }

    fun updateSearchQuery(query: String) {
        _uiState.update { it.copy(searchQuery = query) }
    }

    fun onProductClicked(item: CatalogItem) {
        if (item.isSoldOut) {
            showToast("${item.name} is currently 86-ed (sold out).")
            return
        }

        if (item.hasModifiers || item.modifiers.isNotEmpty()) {
            // Open Modifier Modal
            val defaultSelections = mutableMapOf<String, List<ModifierOption>>()
            item.modifiers.forEach { group ->
                if (group.required && group.options.isNotEmpty()) {
                    defaultSelections[group.name] = listOf(group.options.first())
                }
            }
            _uiState.update {
                it.copy(
                    activeModifierModal = ModifierModalState(
                        item = item,
                        quantity = 1,
                        selectedOptions = defaultSelections
                    )
                )
            }
        } else {
            // Immediate direct addition (<50ms feedback)
            addDirectItem(item)
        }
    }

    fun toggleModifierOption(groupName: String, option: ModifierOption, isMulti: Boolean) {
        val current = _uiState.value.activeModifierModal ?: return
        val currentGroupSelections = current.selectedOptions[groupName] ?: emptyList()

        val updatedGroupSelections = if (isMulti) {
            if (currentGroupSelections.any { it.name == option.name }) {
                currentGroupSelections.filterNot { it.name == option.name }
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

    fun confirmModifierModal() {
        val modal = _uiState.value.activeModifierModal ?: return
        val item = modal.item

        // Validate required groups
        item.modifiers.forEach { group ->
            if (group.required) {
                val selections = modal.selectedOptions[group.name] ?: emptyList()
                if (selections.isEmpty()) {
                    showToast("Please choose a selection for ${group.name}.")
                    return
                }
            }
        }

        val selectedModsList = mutableListOf<SelectedModifier>()
        var extraPrice = 0.0
        modal.selectedOptions.forEach { (gName, opts) ->
            opts.forEach { opt ->
                selectedModsList.add(SelectedModifier(gName, opt.name, opt.price))
                extraPrice += opt.price
            }
        }

        val unitPrice = item.price + extraPrice
        val lineId = "line_${System.currentTimeMillis()}_${(100..999).random()}"
        val line = CartLineItem(
            lineId = lineId,
            itemId = item.id,
            name = item.name,
            basePrice = item.price,
            unitPrice = unitPrice,
            quantity = modal.quantity,
            lineTotal = unitPrice * modal.quantity,
            modifiers = selectedModsList,
            notes = modal.notes
        )

        _uiState.update {
            val updatedLines = it.cartLines + line
            val newFinancials = calculateFinancials(updatedLines, it.discountPercent, it.discountAmount, it.customerTipAmount)
            it.copy(
                activeModifierModal = null,
                cartLines = updatedLines,
                financials = newFinancials,
                isPaid = false
            )
        }

        syncCartToBackend()
    }

    private fun addDirectItem(item: CatalogItem) {
        val existingIndex = _uiState.value.cartLines.indexOfFirst { it.itemId == item.id && it.modifiers.isEmpty() && it.notes.isEmpty() }
        val updatedLines = _uiState.value.cartLines.toMutableList()

        if (existingIndex >= 0) {
            val existing = updatedLines[existingIndex]
            val newQty = existing.quantity + 1
            updatedLines[existingIndex] = existing.copy(
                quantity = newQty,
                lineTotal = existing.unitPrice * newQty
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
                    lineTotal = item.price
                )
            )
        }

        _uiState.update {
            val newFinancials = calculateFinancials(updatedLines, it.discountPercent, it.discountAmount, it.customerTipAmount)
            it.copy(
                cartLines = updatedLines,
                financials = newFinancials,
                isPaid = false
            )
        }

        syncCartToBackend()
    }

    fun updateLineQuantity(lineId: String, delta: Int) {
        val updatedLines = _uiState.value.cartLines.mapNotNull { line ->
            if (line.lineId == lineId) {
                val newQty = line.quantity + delta
                if (newQty > 0) {
                    line.copy(quantity = newQty, lineTotal = line.unitPrice * newQty)
                } else null
            } else line
        }

        _uiState.update {
            val newFinancials = calculateFinancials(updatedLines, it.discountPercent, it.discountAmount, it.customerTipAmount)
            it.copy(
                cartLines = updatedLines,
                financials = newFinancials
            )
        }

        syncCartToBackend()
    }

    fun removeLine(lineId: String) {
        val updatedLines = _uiState.value.cartLines.filterNot { it.lineId == lineId }
        _uiState.update {
            val newFinancials = calculateFinancials(updatedLines, it.discountPercent, it.discountAmount, it.customerTipAmount)
            it.copy(
                cartLines = updatedLines,
                financials = newFinancials
            )
        }
        syncCartToBackend()
    }

    fun setOrderType(type: OrderType) {
        _uiState.update { it.copy(orderType = type) }
        syncCartToBackend()
    }

    fun setCustomerName(name: String) {
        _uiState.update { it.copy(customerName = name) }
    }

    fun setOrderNotes(notes: String) {
        _uiState.update { it.copy(notes = notes) }
    }

    fun setDiscountPercent(percent: Double) {
        _uiState.update {
            val newFinancials = calculateFinancials(it.cartLines, percent, 0.0, it.customerTipAmount)
            it.copy(discountPercent = percent, discountAmount = 0.0, financials = newFinancials)
        }
        syncCartToBackend()
    }

    fun setDiscountAmount(amount: Double) {
        _uiState.update {
            val newFinancials = calculateFinancials(it.cartLines, 0.0, amount, it.customerTipAmount)
            it.copy(discountPercent = 0.0, discountAmount = amount, financials = newFinancials)
        }
        syncCartToBackend()
    }

    fun clearCart() {
        _uiState.update {
            it.copy(
                cartLines = emptyList(),
                financials = FinancialSnapshot(),
                isPaid = false,
                paidMethod = null,
                completedOrderId = null,
                customerTipAmount = 0.0,
                customerTipPercent = "",
                pendingPromotion = null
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

        _uiState.update { it.copy(isChargingOnPixel = true) }
        viewModelScope.launch {
            val res = apiClient.chargeOnPixel(state.pairedDeviceId)
            if (res.isSuccess) {
                showToast("Order pushed to Pixel 8a. Waiting for customer tip & tap.")
                logDiagnostic("Pushed checkout to Pixel 8a. Session is WAITING_FOR_TIP.")
            } else {
                showToast("Failed to push to Pixel: ${res.exceptionOrNull()?.message}")
                _uiState.update { it.copy(isChargingOnPixel = false) }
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
                showToast("Promotion approved (${promo.type})")
                _uiState.update { it.copy(pendingPromotion = promo.copy(status = "APPROVED")) }
                logDiagnostic("Approved promotion ${promo.type} for session $sessionId")
            } else {
                showToast("Approval failed: ${res.exceptionOrNull()?.message}")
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
                showToast("Rejection failed: ${res.exceptionOrNull()?.message}")
            }
        }
    }

    fun openCashTenderModal() {
        val state = _uiState.value
        if (state.cartLines.isEmpty()) {
            showToast("Cart is empty. Add dishes first.")
            return
        }
        val total = state.financials.grandTotal
        _uiState.update {
            it.copy(
                activeCashTenderModal = true,
                cashReceived = total,
                cashChangeDue = 0.0
            )
        }
    }

    fun closeCashTenderModal() {
        _uiState.update { it.copy(activeCashTenderModal = false) }
    }

    fun updateCashReceived(amount: Double) {
        val state = _uiState.value
        val total = state.financials.grandTotal
        val change = if (amount >= total) amount - total else 0.0
        _uiState.update {
            it.copy(cashReceived = amount, cashChangeDue = change)
        }
    }

    fun executeCashPayment() {
        val state = _uiState.value
        val total = state.financials.grandTotal
        if (state.cashReceived < total) {
            showToast("Insufficient cash. Total is $${"%.2f".format(total)}, received $${"%.2f".format(state.cashReceived)}.")
            return
        }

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
                discountAmount = state.discountAmount
            )

            _uiState.update { it.copy(isNetworkLoading = false, activeCashTenderModal = false) }

            if (res.isSuccess) {
                val tender = res.getOrThrow()
                showToast("✓ Cash Tendered: $${"%.2f".format(tender.cashReceived)} • Change: $${"%.2f".format(tender.changeDue)}")
                _uiState.update {
                    it.copy(
                        isPaid = true,
                        paidMethod = "Cash",
                        completedOrderId = tender.orderId,
                        isChargingOnPixel = false
                    )
                }
                logDiagnostic("Completed CASH order #${tender.orderId} ($${tender.grandTotal})")
            } else {
                showToast("Cash tender failed: ${res.exceptionOrNull()?.message}")
            }
        }
    }

    fun holdOrder() {
        val state = _uiState.value
        if (state.cartLines.isEmpty()) {
            showToast("Cart is empty.")
            return
        }

        viewModelScope.launch {
            val res = apiClient.saveHeldOrder(
                customerName = state.customerName,
                orderType = state.orderType.code,
                lines = state.cartLines,
                notes = state.notes
            )
            if (res.isSuccess) {
                showToast("Order held successfully (#${res.getOrThrow()})")
                clearCart()
            } else {
                showToast("Failed to hold order: ${res.exceptionOrNull()?.message}")
            }
        }
    }

    fun resumeHeldOrder(ticket: HeldTicket) {
        viewModelScope.launch {
            apiClient.releaseHeldOrder(ticket.draftId)
            _uiState.update {
                val newFinancials = calculateFinancials(ticket.lines, 0.0, 0.0, 0.0)
                it.copy(
                    currentTab = PosRegisterTab.REGISTER,
                    cartLines = ticket.lines,
                    customerName = ticket.customerName,
                    notes = ticket.notes,
                    financials = newFinancials,
                    isPaid = false
                )
            }
            showToast("Resumed held ticket #${ticket.draftId}")
            syncCartToBackend()
        }
    }

    fun startNewTicket() {
        clearCart()
        showToast("Started new ticket. Ready for next customer.")
    }

    fun loadOrders() {
        viewModelScope.launch {
            val res = apiClient.fetchOrders()
            if (res.isSuccess) {
                _uiState.update { it.copy(recentOrders = res.getOrThrow()) }
            }
        }
    }

    fun loadHeldOrders() {
        viewModelScope.launch {
            val res = apiClient.fetchHeldOrders()
            if (res.isSuccess) {
                _uiState.update { it.copy(heldDrafts = res.getOrThrow()) }
            }
        }
    }

    fun checkDeviceStatus() {
        viewModelScope.launch {
            val res = apiClient.fetchDeviceStatus(_uiState.value.pairedDeviceId)
            if (res.isSuccess) {
                _uiState.update { it.copy(isPixelConnected = res.getOrThrow()) }
            }
        }
    }

    fun generatePairingCode(onCodeGenerated: (String) -> Unit) {
        viewModelScope.launch {
            val res = apiClient.generatePairingCode()
            if (res.isSuccess) {
                onCodeGenerated(res.getOrThrow())
            } else {
                showToast("Failed to generate code: ${res.exceptionOrNull()?.message}")
            }
        }
    }

    private fun syncCartToBackend() {
        cartSyncJob?.cancel()
        cartSyncJob = viewModelScope.launch {
            delay(300) // 300ms debounce
            val s = _uiState.value
            if (s.isPaid) return@launch // Do not mutate paid orders

            val res = apiClient.updateCart(
                deviceId = s.pairedDeviceId,
                sessionId = s.activeSessionId,
                lines = s.cartLines,
                discountPercent = s.discountPercent,
                discountAmount = s.discountAmount,
                orderType = s.orderType.code,
                customerName = s.customerName
            )
            if (res.isSuccess) {
                _uiState.update { it.copy(activeSessionId = res.getOrThrow()) }
            }
        }
    }

    private fun startCustomerDisplayPoller() {
        pollerJob?.cancel()
        pollerJob = viewModelScope.launch {
            while (isActive) {
                val state = _uiState.value
                val pollResult = apiClient.pollCustomerSession(state.pairedDeviceId)
                if (pollResult.isSuccess) {
                    val live = pollResult.getOrThrow()
                    handlePolledSession(live)
                }
                delay(1500)
            }
        }
    }

    private fun handlePolledSession(live: CustomerDisplayState) {
        val current = _uiState.value

        // Never replace verified PAID order with an unpaid session
        if (current.isPaid && live.paymentStatus != "PAID" && live.status != "PAYMENT_SUCCESS") {
            return
        }

        val tipChanged = (live.tipAmount != current.customerTipAmount)
        val isPaymentSuccess = (live.status == "PAYMENT_SUCCESS" || live.paymentStatus == "PAID")
        val promoRequest = live.promotionRequest

        if (isPaymentSuccess && !current.isPaid) {
            showToast("Payment Approved: $${"%.2f".format(live.finalTotal)} • Order #${live.completedOrderId ?: ""}")
            logDiagnostic("Verified payment success via poller: Order #${live.completedOrderId} Total: $${live.finalTotal}")
            _uiState.update {
                it.copy(
                    isPaid = true,
                    paidMethod = live.paymentDetails?.method ?: "Square Card",
                    completedOrderId = live.completedOrderId,
                    isChargingOnPixel = false,
                    customerTipAmount = live.tipAmount,
                    customerTipPercent = live.tipPercent
                )
            }
        } else if (tipChanged) {
            val newFinancials = calculateFinancials(current.cartLines, current.discountPercent, current.discountAmount, live.tipAmount)
            _uiState.update {
                it.copy(
                    customerTipAmount = live.tipAmount,
                    customerTipPercent = live.tipPercent,
                    financials = newFinancials
                )
            }
            logDiagnostic("Synchronized tip from Pixel 8a: $${live.tipAmount} (${live.tipPercent})")
        }

        _uiState.update {
            it.copy(
                isPixelConnected = live.isDeviceConnected,
                pixelSessionStatus = live.status,
                pendingPromotion = if (promoRequest?.status == "PENDING_APPROVAL") promoRequest else it.pendingPromotion
            )
        }
    }

    private fun calculateFinancials(
        lines: List<CartLineItem>,
        discountPercent: Double,
        discountAmount: Double,
        tip: Double
    ): FinancialSnapshot {
        val baseSubtotal = lines.sumOf { it.lineTotal }
        val discount = if (discountPercent > 0) {
            (baseSubtotal * (discountPercent / 100.0) * 100.0).roundToLong() / 100.0
        } else {
            minOf(baseSubtotal, discountAmount)
        }
        val discountedSubtotal = maxOf(0.0, baseSubtotal - discount)
        val tax = (discountedSubtotal * 0.1025 * 100.0).roundToLong() / 100.0
        val grandTotal = discountedSubtotal + tax + tip

        return FinancialSnapshot(
            baseSubtotal = baseSubtotal,
            discountPercent = discountPercent,
            discountAmount = discount,
            discountedSubtotal = discountedSubtotal,
            salesTax = tax,
            tipAmount = tip,
            grandTotal = grandTotal
        )
    }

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
            it.copy(diagnosticLogs = (listOf("[$timestamp] $msg") + it.diagnosticLogs).take(50))
        }
    }

    override fun onCleared() {
        super.onCleared()
        pollerJob?.cancel()
        cartSyncJob?.cancel()
    }
}
