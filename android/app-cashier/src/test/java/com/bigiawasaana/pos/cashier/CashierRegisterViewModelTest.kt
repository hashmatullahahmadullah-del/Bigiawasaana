package com.bigiawasaana.pos.cashier

import android.app.Application
import com.bigiawasaana.pos.cashier.data.model.*
import com.bigiawasaana.pos.cashier.data.network.PosApiErrorParser
import com.bigiawasaana.pos.cashier.data.network.PosCashierApiClient
import com.bigiawasaana.pos.cashier.data.network.SplitCashApiResult
import com.bigiawasaana.pos.cashier.data.repository.PosCatalogRepository
import com.bigiawasaana.pos.cashier.ui.components.applyDollarKeypadInput
import com.bigiawasaana.pos.cashier.util.PosOrderNotificationHelper
import com.bigiawasaana.pos.cashier.viewmodel.CashierRegisterViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.*
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.io.File

class TestApplication : Application() {
    private val tempDir by lazy {
        val f = File(System.getProperty("java.io.tmpdir"), "bigi_cashier_test_${System.nanoTime()}")
        f.mkdirs()
        f
    }
    override fun getFilesDir(): File = tempDir
}

private class RecordingNotificationHelper(app: Application) : PosOrderNotificationHelper(app) {
    val alertedOrderIds = mutableListOf<String>()
    val suppressedSoundFlags = mutableListOf<Boolean>()
    override fun ensureChannel() {}
    override fun notifyNewOnlineOrder(order: PosOrder, suppressSound: Boolean) {
        alertedOrderIds.add(order.orderId)
        suppressedSoundFlags.add(suppressSound)
    }
}

private class FakePosCashierApiClient : PosCashierApiClient(initialBaseUrl = "https://localhost.test") {
    var sessionState = CustomerDisplayState(
        deviceId = "pixel8a_terminal_01",
        isDeviceConnected = true,
        sessionId = "sess_fake_01",
        status = "WELCOME_IDLE"
    )
    var ordersToReturn: List<PosOrder> = emptyList()
    var heldTicketsToReturn: List<HeldTicket> = emptyList()
    var updateCartCallCount = 0
    var resetSessionCallCount = 0
    var cashTenderCallCount = 0
    var reconcileCallCount = 0
    var reconcileResultStatus = "PAID"
    var reconcileUnlocked = false
    var reconcileMessage = ""
    var reconcileOrderId = "pos_reconciled_99"
    var nextPollError: Throwable? = null
    var nextUpdateCartError: Throwable? = null
    var statusUpdateCalls = mutableListOf<Triple<String, String, String>>()
    var lastCartUpdateLines: List<CartLineItem> = emptyList()

    override suspend fun fetchMenu(): Result<Pair<List<String>, List<CatalogItem>>> =
        Result.failure(Exception("Offline test mode"))

    override suspend fun pollCustomerSession(deviceId: String, registerId: String): Result<CustomerDisplayState> {
        nextPollError?.let { return Result.failure(it) }
        return Result.success(sessionState)
    }

    override suspend fun updateCart(
        deviceId: String,
        sessionId: String?,
        lines: List<CartLineItem>,
        discountPercent: Double,
        discountAmount: Double,
        orderType: String,
        customerName: String,
        cartRevision: Long,
        isDraft: Boolean
    ): Result<CustomerDisplayState> {
        nextUpdateCartError?.let { return Result.failure(it) }
        updateCartCallCount++
        lastCartUpdateLines = lines
        val fin = PosPricingEngine.calculateFinancials(lines, discountPercent, discountAmount, 0.0)
        val sid = sessionId?.ifBlank { null } ?: "sess_fake_01"
        sessionState = sessionState.copy(
            sessionId = sid,
            status = when {
                lines.isEmpty() -> "WELCOME_IDLE"
                isDraft -> "DRAFT"
                else -> "PROMOTION"
            },
            lines = lines,
            finalTotal = fin.grandTotal,
            tipAmount = 0.0
        )
        return Result.success(sessionState)
    }

    override suspend fun chargeOnPixel(deviceId: String, sessionId: String?): Result<Boolean> {
        sessionState = sessionState.copy(status = "WAITING_FOR_TIP", paymentStatus = "UNPAID")
        return Result.success(true)
    }

    override suspend fun cancelCheckout(deviceId: String, sessionId: String?): Result<Boolean> {
        sessionState = sessionState.copy(status = "CANCELLED", tipAmount = 0.0)
        return Result.success(true)
    }

    override suspend fun reconcilePayment(deviceId: String, sessionId: String?, paymentId: String?): Result<org.json.JSONObject> {
        reconcileCallCount++
        if (reconcileResultStatus == "PAID") {
            sessionState = sessionState.copy(
                status = "PAYMENT_SUCCESS",
                paymentStatus = "PAID",
                completedOrderId = reconcileOrderId
            )
        } else if (reconcileUnlocked) {
            sessionState = sessionState.copy(
                status = reconcileResultStatus,
                paymentStatus = "UNPAID",
                completedOrderId = null
            )
        }
        return Result.success(
            org.json.JSONObject().apply {
                put("status", reconcileResultStatus)
                put("completedOrderId", reconcileOrderId)
                put("unlocked", reconcileUnlocked)
                if (reconcileMessage.isNotBlank()) put("message", reconcileMessage)
            }
        )
    }

    override suspend fun resetSession(deviceId: String, sessionId: String?, completedOrderId: String?): Result<Boolean> {
        resetSessionCallCount++
        sessionState = CustomerDisplayState(
            deviceId = deviceId,
            isDeviceConnected = true,
            sessionId = "sess_new_${resetSessionCallCount}",
            status = "WELCOME_IDLE"
        )
        return Result.success(true)
    }

    override suspend fun tenderCash(
        deviceId: String,
        sessionId: String?,
        lines: List<CartLineItem>,
        cashReceived: Double,
        orderType: String,
        customerName: String,
        notes: String,
        discountPercent: Double,
        discountAmount: Double,
        idempotencyKey: String?
    ): Result<CashTenderResult> {
        cashTenderCallCount++
        val fin = PosPricingEngine.calculateFinancials(lines, discountPercent, discountAmount, 0.0)
        return Result.success(
            CashTenderResult(
                success = true,
                orderId = "pos_cash_${cashTenderCallCount}",
                grandTotal = fin.grandTotal,
                cashReceived = cashReceived,
                changeDue = (cashReceived - fin.grandTotal).coerceAtLeast(0.0)
            )
        )
    }

    override suspend fun approvePromotion(deviceId: String, sessionId: String, type: String): Result<Boolean> =
        Result.success(true)

    override suspend fun rejectPromotion(deviceId: String, sessionId: String, reason: String): Result<Boolean> =
        Result.success(true)

    override suspend fun fetchOrders(): Result<List<PosOrder>> =
        Result.success(ordersToReturn)

    override suspend fun updateOrderStatus(orderId: String, status: String, collectionName: String): Result<Boolean> {
        statusUpdateCalls.add(Triple(orderId, status, collectionName))
        return Result.success(true)
    }

    override suspend fun fetchHeldOrders(): Result<List<HeldTicket>> =
        Result.success(heldTicketsToReturn)

    override suspend fun saveHeldOrder(
        customerName: String,
        orderType: String,
        lines: List<CartLineItem>,
        notes: String,
        discountPercent: Double,
        discountAmount: Double
    ): Result<String> = Result.success("draft_99")

    override suspend fun releaseHeldOrder(draftId: String): Result<Boolean> =
        Result.success(true)

    override suspend fun fetchDeviceStatus(deviceId: String): Result<Boolean> =
        Result.success(sessionState.isDeviceConnected)

    var nextCustomValidateError: Throwable? = null
    var splitLedgerState: PaymentLedgerState? = null
    var splitCashRecordCount = 0

    override suspend fun fetchCustomItemConfig(): Result<CustomItemConfig> =
        Result.success(CustomItemConfig())

    override suspend fun validateCustomSaleItem(
        line: CartLineItem,
        managerPin: String
    ): Result<CartLineItem> {
        nextCustomValidateError?.let { return Result.failure(it) }
        if (!line.taxable && managerPin != "1234") {
            return Result.failure(IllegalArgumentException("Manager PIN required for tax-exempt custom items."))
        }
        return Result.success(
            line.copy(
                approvedByManager = !line.taxable,
                managerAuthorized = !line.taxable,
                managerAuthDigest = if (!line.taxable) "fake_digest" else ""
            )
        )
    }

    override suspend fun recordSplitCashTender(
        deviceId: String,
        amountCents: Long,
        cashReceivedCents: Long,
        idempotencyKey: String,
        shareIndex: Int?
    ): Result<SplitCashApiResult> {
        splitCashRecordCount++
        val baseTotal = (sessionState.finalTotal * 100.0).toLong().coerceAtLeast(amountCents)
        val cur = splitLedgerState ?: PaymentLedgerState(
            baseTotalCents = baseTotal,
            splitTargetCents = baseTotal,
            remainingBalanceCents = baseTotal
        )
        val newCash = cur.collectedCashCents + amountCents
        val newRem = (cur.baseTotalCents - newCash - cur.authorizedCardPrincipalCents - cur.capturedCardPrincipalCents).coerceAtLeast(0L)
        val newTender = SplitTenderRecord(
            tenderId = "tnd_cash_$splitCashRecordCount",
            sequence = cur.tenders.size + 1,
            type = "CASH",
            method = "CASH",
            label = "Cash",
            principalCents = amountCents,
            appliedAmountCents = amountCents,
            totalChargedCents = amountCents,
            cashReceivedCents = cashReceivedCents,
            changeDueCents = (cashReceivedCents - amountCents).coerceAtLeast(0L),
            status = "CAPTURED"
        )
        val settled = newRem == 0L
        val nextLedger = cur.copy(
            settled = settled,
            orderSnapshotLocked = true,
            hasCompletedOrAuthorizedTenders = true,
            ledgerStatus = if (settled) "PAID" else "PARTIALLY_PAID",
            collectedCashCents = newCash,
            totalAppliedToBalanceCents = newCash + cur.authorizedCardPrincipalCents + cur.capturedCardPrincipalCents,
            remainingBalanceCents = newRem,
            tenders = cur.tenders + newTender
        )
        splitLedgerState = nextLedger
        sessionState = sessionState.copy(
            status = if (settled) "PAYMENT_SUCCESS" else "PARTIALLY_PAID",
            paymentStatus = if (settled) "PAID" else "PARTIALLY_PAID",
            completedOrderId = if (settled) "pos_split_cash_$splitCashRecordCount" else null,
            paymentLedger = nextLedger
        )
        return Result.success(
            SplitCashApiResult(
                success = true,
                settled = settled,
                orderId = if (settled) "pos_split_cash_$splitCashRecordCount" else null,
                cashReceived = cashReceivedCents / 100.0,
                changeDue = (cashReceivedCents - amountCents).coerceAtLeast(0L) / 100.0,
                amountApplied = amountCents / 100.0,
                paymentLedger = nextLedger
            )
        )
    }

    override suspend fun cancelAndReverseSplit(
        deviceId: String,
        managerPin: String,
        reason: String
    ): Result<PaymentLedgerState> {
        if (managerPin != "1234") {
            return Result.failure(IllegalArgumentException("Invalid Manager PIN"))
        }
        val canceled = PaymentLedgerState(ledgerStatus = "CANCELED", settled = false, hasCompletedOrAuthorizedTenders = false)
        splitLedgerState = null
        sessionState = sessionState.copy(status = "CANCELLED", paymentStatus = "UNPAID", paymentLedger = null)
        return Result.success(canceled)
    }
}

@OptIn(ExperimentalCoroutinesApi::class)
class CashierRegisterViewModelTest {

    private val testDispatcher = StandardTestDispatcher()
    private lateinit var testApp: Application
    private lateinit var fakeApi: FakePosCashierApiClient
    private lateinit var fakeNotifications: RecordingNotificationHelper
    private lateinit var viewModel: CashierRegisterViewModel

    private val sampleChapli = CatalogItem(
        id = "chapli_kabab",
        name = "Authentic Chapli Kabab Plate",
        category = "Traditional Afghan Plates",
        price = 20.00,
        hasModifiers = false
    )

    private val sampleBolaniWithMods = CatalogItem(
        id = "bolani_leek",
        name = "Bigi's Leek Bolani",
        category = "Street Bites & Sides",
        price = 15.00,
        hasModifiers = true,
        modifiers = listOf(
            ModifierGroup(
                name = "Filling Choice",
                required = true,
                options = listOf(ModifierOption("Spiced Leek", 0.0, 0), ModifierOption("Potato", 0.0, 1))
            ),
            ModifierGroup(
                name = "Add-Ons",
                required = false,
                multi = true,
                options = listOf(ModifierOption("Extra Garlic Yogurt Dip", 1.50, 0))
            )
        )
    )

    private val sampleVariant15to17 = CatalogItem(
        id = "dish_15_17",
        name = "Bigi's Kabob Variant Plate",
        category = "Charcoal Kabobs",
        price = 15.00,
        img = "https://www.bigiawasaana.com/m-img/kobideh-kabob.webp?cb=2",
        hasModifiers = true,
        modifiers = listOf(
            ModifierGroup(
                name = "Size / Variant",
                required = true,
                isVariant = true,
                options = listOf(
                    ModifierOption("Regular", 15.00, 0),
                    ModifierOption("Large", 17.00, 1)
                )
            ),
            ModifierGroup(
                name = "Add-Ons",
                required = false,
                multi = true,
                options = listOf(ModifierOption("Extra Sauce", 0.99, 0))
            )
        )
    )

    private val sampleSoldOutItem = CatalogItem(
        id = "sold_out_dish",
        name = "Rare Lamb Shank",
        category = "Traditional Afghan Plates",
        price = 25.00,
        isSoldOut = true
    )

    @Before
    fun setUp() {
        Dispatchers.setMain(testDispatcher)
        testApp = TestApplication()
        fakeApi = FakePosCashierApiClient()
        fakeNotifications = RecordingNotificationHelper(testApp)
        viewModel = CashierRegisterViewModel(
            application = testApp,
            repository = PosCatalogRepository(testApp, fakeApi),
            apiClient = fakeApi,
            notificationHelper = fakeNotifications
        )
    }

    @After
    fun tearDown() {
        viewModel.stopPollersForTest()
        Dispatchers.resetMain()
    }

    // ─── EXISTING REGRESSION TESTS (PRESERVED) ───────────────────────────────

    @Test
    fun testInitialRegisterState() {
        val state = viewModel.uiState.value
        assertEquals(PosRegisterTab.REGISTER, state.currentTab)
        assertEquals("All", state.selectedCategory)
        assertTrue(state.cartLines.isEmpty())
        assertEquals(0.0, state.financials.grandTotal, 0.001)
        assertFalse(state.isPaid)
    }

    @Test
    fun testAddDirectItemToCartCalculatesTaxCorrectly() {
        viewModel.onProductClicked(sampleChapli)

        val state = viewModel.uiState.value
        assertEquals(1, state.cartLines.size)
        val line = state.cartLines.first()
        assertEquals("chapli_kabab", line.itemId)
        assertEquals(20.00, line.unitPrice, 0.001)
        assertEquals(1, line.quantity)
        assertEquals(20.00, line.lineTotal, 0.001)

        // 10.25% CDTFA Tax on $20.00 = $2.05
        assertEquals(20.00, state.financials.baseSubtotal, 0.001)
        assertEquals(2.05, state.financials.salesTax, 0.001)
        assertEquals(22.05, state.financials.grandTotal, 0.001)
    }

    @Test
    fun testIncrementAndDecrementQuantity() {
        viewModel.onProductClicked(sampleChapli)
        val lineId = viewModel.uiState.value.cartLines.first().lineId

        viewModel.updateLineQuantity(lineId, 1)
        var state = viewModel.uiState.value
        assertEquals(2, state.cartLines.first().quantity)
        assertEquals(40.00, state.cartLines.first().lineTotal, 0.001)
        assertEquals(4.10, state.financials.salesTax, 0.001)
        assertEquals(44.10, state.financials.grandTotal, 0.001)

        viewModel.updateLineQuantity(lineId, -1)
        state = viewModel.uiState.value
        assertEquals(1, state.cartLines.first().quantity)
        assertEquals(22.05, state.financials.grandTotal, 0.001)

        viewModel.updateLineQuantity(lineId, -1)
        state = viewModel.uiState.value
        assertTrue(state.cartLines.isEmpty())
        assertEquals(0.0, state.financials.grandTotal, 0.001)
    }

    @Test
    fun testSoldOutItemCannotBeAdded() {
        viewModel.onProductClicked(sampleSoldOutItem)
        val state = viewModel.uiState.value
        assertTrue(state.cartLines.isEmpty())
        assertNotNull(state.toastMessage)
        assertTrue(state.toastMessage!!.contains("86-ed"))
    }

    @Test
    fun testModifierModalOpensAndCalculatesTotal() {
        viewModel.onProductClicked(sampleBolaniWithMods)
        var state = viewModel.uiState.value
        assertNotNull(state.activeModifierModal)
        assertEquals("bolani_leek", state.activeModifierModal!!.item.id)

        viewModel.toggleModifierOption(
            "Add-Ons",
            ModifierOption("Extra Garlic Yogurt Dip", 1.50, 0),
            isMulti = true
        )

        viewModel.confirmModifierModal()
        state = viewModel.uiState.value
        assertNull(state.activeModifierModal)
        assertEquals(1, state.cartLines.size)

        val line = state.cartLines.first()
        assertEquals(16.50, line.unitPrice, 0.001)
        assertEquals(16.50, line.lineTotal, 0.001)
        assertEquals(2, line.modifiers.size)
        assertEquals(1.69, state.financials.salesTax, 0.001)
        assertEquals(18.19, state.financials.grandTotal, 0.001)
    }

    @Test
    fun testOrderTypeChangeDoesNotResetCart() {
        viewModel.onProductClicked(sampleChapli)
        assertEquals(1, viewModel.uiState.value.cartLines.size)

        viewModel.setOrderType(OrderType.PHONE)
        assertEquals(OrderType.PHONE, viewModel.uiState.value.orderType)
        assertEquals(1, viewModel.uiState.value.cartLines.size)
        assertEquals(22.05, viewModel.uiState.value.financials.grandTotal, 0.001)
    }

    @Test
    fun testDiscountsReduceSubtotalAndTax() {
        viewModel.onProductClicked(sampleChapli)

        viewModel.setDiscountAmount(2.00)
        var state = viewModel.uiState.value
        assertEquals(2.00, state.discountAmount, 0.001)
        assertEquals(18.00, state.financials.discountedSubtotal, 0.001)
        assertEquals(1.85, state.financials.salesTax, 0.001)
        assertEquals(19.85, state.financials.grandTotal, 0.001)

        viewModel.setDiscountPercent(10.0)
        state = viewModel.uiState.value
        assertEquals(2.00, state.financials.discountAmount, 0.001)
        assertEquals(19.85, state.financials.grandTotal, 0.001)
    }

    @Test
    fun testCashTenderChangeDueCalculation() {
        viewModel.onProductClicked(sampleChapli)
        viewModel.openCashTenderModal()

        var state = viewModel.uiState.value
        assertTrue(state.activeCashTenderModal)

        viewModel.updateCashReceived(30.00)
        state = viewModel.uiState.value
        assertEquals(30.00, state.cashReceived, 0.001)
        assertEquals(7.95, state.cashChangeDue, 0.001)
    }

    @Test
    fun testStartNewTicketResetsCartAndUnlocksTender() {
        viewModel.onProductClicked(sampleChapli)
        assertEquals(1, viewModel.uiState.value.cartLines.size)

        viewModel.startNewTicket()
        val state = viewModel.uiState.value
        assertTrue(state.cartLines.isEmpty())
        assertEquals(0.0, state.financials.grandTotal, 0.001)
        assertFalse(state.isPaid)
        assertNull(state.paidMethod)
    }

    @Test
    fun testVariantPricingReplacesBasePriceWithoutDoubleCharging() {
        val sampleItemWithVariants = CatalogItem(
            id = "kobideh_kabob",
            name = "Bigi's Kobideh Kabob",
            category = "Traditional Afghan Plates",
            price = 15.00,
            hasModifiers = true,
            modifiers = listOf(
                ModifierGroup(
                    name = "Serving Option",
                    required = true,
                    isVariant = true,
                    options = listOf(
                        ModifierOption("With Fresh Bread", 17.00, 0),
                        ModifierOption("With Qabili Brown Rice", 19.99, 1)
                    )
                ),
                ModifierGroup(
                    name = "Add-Ons",
                    required = false,
                    multi = true,
                    options = listOf(ModifierOption("Extra White Sauce", 0.99, 0))
                )
            )
        )

        viewModel.onProductClicked(sampleItemWithVariants)
        viewModel.toggleModifierOption("Serving Option", ModifierOption("With Qabili Brown Rice", 19.99, 1), isMulti = false)
        viewModel.toggleModifierOption("Add-Ons", ModifierOption("Extra White Sauce", 0.99, 0), isMulti = true)
        viewModel.confirmModifierModal()

        val state = viewModel.uiState.value
        assertEquals(1, state.cartLines.size)
        val line = state.cartLines.first()
        assertEquals(20.98, line.unitPrice, 0.001)
        assertEquals(20.98, line.lineTotal, 0.001)
        assertEquals(2.15, state.financials.salesTax, 0.001)
        assertEquals(23.13, state.financials.grandTotal, 0.001)
    }

    @Test
    fun testEditCartLineReplacesExistingLine() {
        viewModel.onProductClicked(sampleChapli)
        val originalLine = viewModel.uiState.value.cartLines.first()

        viewModel.onEditCartLine(originalLine.lineId)
        val modal = viewModel.uiState.value.activeModifierModal!!
        assertEquals(originalLine.lineId, modal.editingLineId)

        viewModel.setModifierQuantity(3)
        viewModel.setModifierNotes("Extra well done")
        viewModel.confirmModifierModal()

        val state = viewModel.uiState.value
        assertEquals(1, state.cartLines.size)
        val editedLine = state.cartLines.first()
        assertEquals(originalLine.lineId, editedLine.lineId)
        assertEquals(3, editedLine.quantity)
        assertEquals(60.00, editedLine.lineTotal, 0.001)
        assertEquals("Extra well done", editedLine.notes)
    }

    // ─── PRIORITY 1–10 EXTENDED REGRESSION TESTS ─────────────────────────────

    @Test
    fun testVariant15With17OptionQty1AndQty2NeverDoubleCharges() {
        // Qty 1 of $17 variant on $15 base item MUST be $17.00
        viewModel.onProductClicked(sampleVariant15to17)
        viewModel.toggleModifierOption("Size / Variant", ModifierOption("Large", 17.00, 1), isMulti = false)
        viewModel.confirmModifierModal()

        var state = viewModel.uiState.value
        assertEquals(1, state.cartLines.size)
        assertEquals(17.00, state.cartLines[0].unitPrice, 0.001)
        assertEquals(17.00, state.cartLines[0].lineTotal, 0.001)
        assertEquals("replacement", state.cartLines[0].modifiers.first().priceMode)

        // Increase quantity 1 -> 2 -> 3 -> 5
        val lineId = state.cartLines[0].lineId
        viewModel.updateLineQuantity(lineId, 1) // 2
        assertEquals(34.00, viewModel.uiState.value.cartLines[0].lineTotal, 0.001)
        viewModel.updateLineQuantity(lineId, 1) // 3
        assertEquals(51.00, viewModel.uiState.value.cartLines[0].lineTotal, 0.001)
        viewModel.updateLineQuantity(lineId, 2) // 5
        state = viewModel.uiState.value
        assertEquals(85.00, state.cartLines[0].lineTotal, 0.001)
        assertEquals(8.71, state.financials.salesTax, 0.001) // 8500 * 0.1025 = 871.25 -> 871 cents
        assertEquals(93.71, state.financials.grandTotal, 0.001)
    }

    @Test
    fun testSwitchingVariantDoesNotStackPreviousVariantPrice() {
        viewModel.onProductClicked(sampleVariant15to17)
        viewModel.toggleModifierOption("Size / Variant", ModifierOption("Regular", 15.00, 0), isMulti = false)
        viewModel.toggleModifierOption("Size / Variant", ModifierOption("Large", 17.00, 1), isMulti = false)
        viewModel.confirmModifierModal()

        val line = viewModel.uiState.value.cartLines.first()
        assertEquals(17.00, line.unitPrice, 0.001)
        assertEquals(1, line.modifiers.count { it.isVariant })
    }

    @Test
    fun testRapidDoubleTapConfirmAddsOnceWithoutDuplicateCharging() {
        viewModel.onProductClicked(sampleVariant15to17)
        viewModel.toggleModifierOption("Size / Variant", ModifierOption("Large", 17.00, 1), isMulti = false)
        viewModel.confirmModifierModal()
        viewModel.confirmModifierModal() // Rapid second tap after modal atomically closed

        val state = viewModel.uiState.value
        assertEquals(1, state.cartLines.size)
        assertEquals(1, state.cartLines.first().quantity)
        assertEquals(17.00, state.financials.baseSubtotal, 0.001)
    }

    @Test
    fun testDistinctVariantsCreateTwoLinesWhileIdenticalVariantConfigMergesQuantity() {
        // Add Regular ($15)
        viewModel.onProductClicked(sampleVariant15to17)
        viewModel.toggleModifierOption("Size / Variant", ModifierOption("Regular", 15.00, 0), isMulti = false)
        viewModel.confirmModifierModal()

        // Add Large ($17) -> must be a second distinct line
        viewModel.onProductClicked(sampleVariant15to17)
        viewModel.toggleModifierOption("Size / Variant", ModifierOption("Large", 17.00, 1), isMulti = false)
        viewModel.confirmModifierModal()

        assertEquals(2, viewModel.uiState.value.cartLines.size)
        assertEquals(32.00, viewModel.uiState.value.financials.baseSubtotal, 0.001)

        // Add another Large ($17) -> merges into Large line qty = 2
        viewModel.onProductClicked(sampleVariant15to17)
        viewModel.toggleModifierOption("Size / Variant", ModifierOption("Large", 17.00, 1), isMulti = false)
        viewModel.confirmModifierModal()

        val state = viewModel.uiState.value
        assertEquals(2, state.cartLines.size)
        assertEquals(1, state.cartLines[0].quantity)
        assertEquals(2, state.cartLines[1].quantity)
        assertEquals(49.00, state.financials.baseSubtotal, 0.001)
    }

    @Test
    fun testDuplicateOptionNamesResolvedAccuratelyByOptionIndex() {
        val chickenSoup = CatalogItem(
            id = "DOPmbJJnWGQdJXE38jTO",
            name = "Bigi's Chicken Soup",
            category = "Street Bites & Sides",
            price = 6.99,
            hasModifiers = true,
            variants = listOf(
                ModifierOption("Bigi's Chicken Soup - Small", 6.99, 0),
                ModifierOption("Bigi's Chicken Soup - Small", 3.99, 1)
            )
        )

        viewModel.onProductClicked(chickenSoup)
        viewModel.toggleModifierOption(
            "Size / Variant",
            ModifierOption("Bigi's Chicken Soup - Small", 3.99, 1),
            isMulti = false
        )
        viewModel.confirmModifierModal()

        val line = viewModel.uiState.value.cartLines.first()
        assertEquals(3.99, line.unitPrice, 0.001)
        assertEquals(1, line.modifiers.first().optionIndex)
    }

    @Test
    fun testSurchargeVariantWithZeroBaselineAddsOntoBasePrice() {
        val smashBurger = CatalogItem(
            id = "smash_burger",
            name = "Bigi's Smash Burger",
            category = "Burgers & Sandwiches",
            price = 13.00,
            hasModifiers = true,
            modifiers = listOf(
                ModifierGroup(
                    name = "Size / Variant",
                    required = true,
                    isVariant = true,
                    options = listOf(
                        ModifierOption("Single Patty", 0.00, 0),
                        ModifierOption("Double Patty", 3.50, 1)
                    )
                )
            )
        )

        viewModel.onProductClicked(smashBurger)
        viewModel.toggleModifierOption("Size / Variant", ModifierOption("Double Patty", 3.50, 1), isMulti = false)
        viewModel.confirmModifierModal()

        val line = viewModel.uiState.value.cartLines.first()
        assertEquals(16.50, line.unitPrice, 0.001)
        assertEquals("surcharge", line.modifiers.first().priceMode)
    }

    @Test
    fun testCancelModifierModalAddsNothingToCart() {
        viewModel.onProductClicked(sampleVariant15to17)
        assertNotNull(viewModel.uiState.value.activeModifierModal)
        viewModel.cancelModifierModal()
        assertNull(viewModel.uiState.value.activeModifierModal)
        assertTrue(viewModel.uiState.value.cartLines.isEmpty())
    }

    @Test
    fun testCatalogDiskCachePreservesVariantsAndAddOnsAcrossRestarts() = kotlinx.coroutines.runBlocking {
        viewModel.stopPollersForTest()
        val cacheDir = testApp.filesDir
        val repo1 = PosCatalogRepository(testApp, object : PosCashierApiClient() {
            override suspend fun fetchMenu(): Result<Pair<List<String>, List<CatalogItem>>> =
                Result.success(listOf("Charcoal Kabobs") to listOf(sampleVariant15to17))
        })
        repo1.initialize()
        assertTrue(File(cacheDir, "pos_catalog_cache.json").exists())

        val offlineApi = object : PosCashierApiClient() {
            override suspend fun fetchMenu(): Result<Pair<List<String>, List<CatalogItem>>> =
                Result.failure(Exception("Network down"))
        }
        val repo2 = PosCatalogRepository(testApp, offlineApi)
        repo2.initialize()

        val restored = repo2.items.value.firstOrNull { it.id == "dish_15_17" }
        assertNotNull(restored)
        assertTrue(restored!!.hasModifiers)
        assertEquals(2, restored.modifiers.size)
        assertTrue(restored.modifiers[0].usesReplacementPricing())
        assertEquals(17.00, restored.modifiers[0].options[1].price, 0.001)
    }

    @Test
    fun testTwoDeviceTipSequenceAndPaymentSuccessUpdatesFinancialsAccurately() = runTest(testDispatcher) {
        try {
            viewModel.onProductClicked(sampleChapli) // $20.00 + $2.05 tax = $22.05
            testDispatcher.scheduler.advanceTimeBy(300)
            testDispatcher.scheduler.runCurrent()

            viewModel.chargeOnPixel()
            testDispatcher.scheduler.runCurrent()
            assertTrue(viewModel.uiState.value.isChargingOnPixel)

            // Repeated customer tip updates: 10% -> 15% -> No Tip -> 20% -> Custom $3.50 -> Custom $5.00 -> No Tip
            val tipSequence = listOf(
                Triple("10%", 2.00, 1L),
                Triple("15%", 3.00, 2L),
                Triple("no_tip", 0.00, 3L),
                Triple("20%", 4.00, 4L),
                Triple("custom", 3.50, 5L),
                Triple("custom", 5.00, 6L),
                Triple("no_tip", 0.00, 7L)
            )
            tipSequence.forEach { (label, tipAmt, rev) ->
                fakeApi.sessionState = fakeApi.sessionState.copy(
                    status = "READY_FOR_PAYMENT",
                    tipPercent = label,
                    tipAmount = tipAmt,
                    tipRevision = rev,
                    finalTotal = 22.05 + tipAmt
                )
                testDispatcher.scheduler.advanceTimeBy(600)
                testDispatcher.scheduler.runCurrent()
                val s = viewModel.uiState.value
                assertEquals(tipAmt, s.customerTipAmount, 0.001)
                assertEquals(22.05 + tipAmt, s.financials.grandTotal, 0.001)
            }

            // Stale lower tipRevision cannot overwrite newer tip
            fakeApi.sessionState = fakeApi.sessionState.copy(
                tipPercent = "20%",
                tipAmount = 4.00,
                tipRevision = 4L
            )
            testDispatcher.scheduler.advanceTimeBy(600)
            testDispatcher.scheduler.runCurrent()
            assertEquals(0.00, viewModel.uiState.value.customerTipAmount, 0.001)

            // Customer picks $3.50 custom tip and pays immediately
            fakeApi.sessionState = fakeApi.sessionState.copy(
                status = "PAYMENT_SUCCESS",
                paymentStatus = "PAID",
                completedOrderId = "pos_card_777",
                tipPercent = "custom",
                tipAmount = 3.50,
                tipRevision = 8L,
                finalTotal = 25.55,
                paymentDetails = PaymentDetails(method = "Square Card")
            )
            testDispatcher.scheduler.advanceTimeBy(600)
            testDispatcher.scheduler.runCurrent()

            val paidState = viewModel.uiState.value
            assertTrue(paidState.isPaid)
            assertEquals(PaymentState.PAID, paidState.paymentState)
            assertEquals("pos_card_777", paidState.completedOrderId)
            assertEquals(3.50, paidState.customerTipAmount, 0.001)
            assertEquals(25.55, paidState.financials.grandTotal, 0.001)

            // Press Next Customer -> atomically resets & increments remote reset call
            viewModel.startNewTicket()
            testDispatcher.scheduler.runCurrent()
            val resetState = viewModel.uiState.value
            assertFalse(resetState.isPaid)
            assertTrue(resetState.cartLines.isEmpty())
            assertEquals(1, fakeApi.resetSessionCallCount)
        } finally {
            viewModel.stopPollersForTest()
        }
    }

    @Test
    fun testPaymentProcessingLocksCartAndReconcileRecoversLostConfirmation() = runTest(testDispatcher) {
        try {
            viewModel.onProductClicked(sampleChapli)
            viewModel.chargeOnPixel()
            testDispatcher.scheduler.runCurrent()

            fakeApi.sessionState = fakeApi.sessionState.copy(status = "PAYMENT_PROCESSING")
            testDispatcher.scheduler.advanceTimeBy(600)
            testDispatcher.scheduler.runCurrent()
            assertEquals(PaymentState.PAYMENT_PROCESSING, viewModel.uiState.value.paymentState)

            // Attempt to mutate quantity during processing is safely rejected
            val lineId = viewModel.uiState.value.cartLines.first().lineId
            viewModel.updateLineQuantity(lineId, 1)
            assertEquals(1, viewModel.uiState.value.cartLines.first().quantity)

            // Network drop / cashier taps Reconcile -> verifies Square COMPLETED order cleanly
            viewModel.reconcileActivePayment()
            testDispatcher.scheduler.runCurrent()
            assertTrue(viewModel.uiState.value.isPaid)
            assertEquals("pos_reconciled_99", viewModel.uiState.value.completedOrderId)
        } finally {
            viewModel.stopPollersForTest()
        }
    }

    @Test
    fun testPromotionFreeDrinkAndCashDoubleClickIdempotency() = runTest(testDispatcher) {
        try {
            viewModel.onProductClicked(sampleVariant15to17)
            viewModel.toggleModifierOption("Size / Variant", ModifierOption("Large", 17.00, 1), isMulti = false)
            viewModel.confirmModifierModal()
            testDispatcher.scheduler.advanceTimeBy(300)
            testDispatcher.scheduler.runCurrent()

            fakeApi.sessionState = fakeApi.sessionState.copy(
                promotionRequest = PromotionRequest(
                    type = "free_drink",
                    drinkId = "kXWoq1hkNx4azjZcuuf0",
                    drinkName = "Bigi's Doogh",
                    drinkPrice = 4.99,
                    status = "PENDING_APPROVAL"
                )
            )
            testDispatcher.scheduler.advanceTimeBy(1600)
            testDispatcher.scheduler.runCurrent()
            assertNotNull(viewModel.uiState.value.pendingPromotion)

            viewModel.approvePromotion()
            testDispatcher.scheduler.runCurrent()
            assertTrue(viewModel.uiState.value.cartLines.any { it.isPromotionalReward && it.unitPrice == 0.0 })
            // Total stays $17.00 + $1.74 tax = $18.74 despite free $0.00 drink
            assertEquals(18.74, viewModel.uiState.value.financials.grandTotal, 0.001)

            // Cash payment completes cleanly without duplicate charges
            viewModel.openCashTenderModal()
            viewModel.executeCashPayment()
            testDispatcher.scheduler.runCurrent()
            assertTrue(viewModel.uiState.value.isPaid)
            assertEquals(1, fakeApi.cashTenderCallCount)
            viewModel.executeCashPayment() // Second click after paid must no-op
            assertEquals(1, fakeApi.cashTenderCallCount)
        } finally {
            viewModel.stopPollersForTest()
        }
    }

    @Test
    fun testOnlineAndCateringOrderNotificationDeduplicationAndSoundSuppression() = runTest(testDispatcher) {
        try {
            val now = System.currentTimeMillis()
            val incomingOnline = PosOrder(
                orderId = "web_1001",
                orderType = "pickup",
                source = "website",
                customerName = "Ahmad",
                grandTotal = 28.50,
                status = "pending",
                itemCount = 2,
                createdAt = now
            )
            fakeApi.ordersToReturn = listOf(incomingOnline)
            viewModel.loadOrders()
            testDispatcher.scheduler.runCurrent()

            // First arrival triggers OS notification + foreground banner
            assertEquals(listOf("web_1001"), fakeNotifications.alertedOrderIds)
            assertEquals(listOf(false), fakeNotifications.suppressedSoundFlags)
            assertEquals("web_1001", viewModel.uiState.value.activeNewOrderAlert?.orderId)

            // Second poll does NOT duplicate chime for same order
            viewModel.dismissNewOrderAlert()
            viewModel.loadOrders()
            testDispatcher.scheduler.runCurrent()
            assertEquals(1, fakeNotifications.alertedOrderIds.size)
            assertNull(viewModel.uiState.value.activeNewOrderAlert)

            // Incoming catering order while Pixel checkout active suppresses loud chime
            viewModel.onProductClicked(sampleChapli)
            viewModel.chargeOnPixel()
            testDispatcher.scheduler.runCurrent()

            val cateringOrder = PosOrder(
                orderId = "CWB-2026-01",
                orderType = "catering",
                source = "catering_agreement",
                isCatering = true,
                isScheduled = true,
                customerName = "Reseda Community Event",
                grandTotal = 450.00,
                status = "pending",
                itemCount = 1,
                createdAt = now + 1000L
            )
            fakeApi.ordersToReturn = listOf(cateringOrder, incomingOnline)
            viewModel.loadOrders()
            testDispatcher.scheduler.runCurrent()

            assertEquals(2, fakeNotifications.alertedOrderIds.size)
            assertEquals("CWB-2026-01", fakeNotifications.alertedOrderIds.last())
            assertEquals(true, fakeNotifications.suppressedSoundFlags.last())
        } finally {
            viewModel.stopPollersForTest()
        }
    }

    @Test
    fun test409ConflictNeverShowsPixelOfflineOrRawJsonAndRecoversLockedSession() = runTest(testDispatcher) {
        try {
            val rawConflictJson = """{"error":"CANNOT_MODIFY_CART_DURING_PAYMENT: Payment is actively processing.","status":"PAYMENT_PROCESSING","paymentStatus":"UNPAID","completedOrderId":null,"sessionId":"sess_stuck_99"}"""
            fakeApi.nextUpdateCartError = PosApiErrorParser.fromHttpResponse(409, rawConflictJson, "/cart/update")
            fakeApi.sessionState = CustomerDisplayState(
                deviceId = "pixel8a_terminal_01",
                isDeviceConnected = true,
                sessionId = "sess_stuck_99",
                status = "PAYMENT_PROCESSING",
                paymentStatus = "UNPAID",
                lines = listOf(
                    CartLineItem(
                        lineId = "l_rec_1",
                        itemId = sampleChapli.id,
                        name = sampleChapli.name,
                        basePrice = 20.00,
                        unitPrice = 20.00,
                        quantity = 1,
                        lineTotal = 20.00
                    )
                ),
                finalTotal = 22.05
            )
            fakeApi.reconcileResultStatus = "CANCELLED"
            fakeApi.reconcileUnlocked = true
            fakeApi.reconcileMessage = "Verified with Square: no payment was completed. Checkout unlocked."

            viewModel.onProductClicked(sampleChapli)
            testDispatcher.scheduler.advanceTimeBy(400)
            testDispatcher.scheduler.runCurrent()

            val state = viewModel.uiState.value
            // Must stay online (device heartbeat IS connected) and NEVER dump raw JSON
            assertTrue("Online device must not flip to offline on 409 conflict", state.isPixelConnected)
            assertNotEquals(SyncConnectionState.DISCONNECTED, state.syncState)
            val toast = state.toastMessage.orEmpty()
            assertFalse("Toast must not contain raw JSON braces: $toast", toast.contains("{") || toast.contains("}"))
            assertFalse("Toast must not contain raw constant name: $toast", toast.contains("CANNOT_MODIFY_CART"))
            // Recovery should have pulled the server line and unlocked it via reconcile
            assertEquals("sess_stuck_99", state.activeSessionId)
            assertTrue(fakeApi.reconcileCallCount >= 1)
            assertEquals(PaymentState.CANCELED, state.paymentState)
            assertTrue("Diagnostic log must capture technical detail", state.diagnosticLogs.any { it.contains("CANNOT_MODIFY_CART_DURING_PAYMENT") })
        } finally {
            viewModel.stopPollersForTest()
        }
    }

    @Test
    fun testStartupRecoversPaymentProcessingSessionAndAutoReconciles() = runTest(testDispatcher) {
        viewModel.stopPollersForTest()
        val stuckApi = FakePosCashierApiClient().apply {
            sessionState = CustomerDisplayState(
                deviceId = "pixel8a_bound_77",
                boundDeviceId = "pixel8a_bound_77",
                boundAtMs = 999999L,
                isDeviceConnected = false,
                sessionId = "sess_stuck_startup",
                status = "PAYMENT_PROCESSING",
                paymentStatus = "UNPAID",
                lines = listOf(
                    CartLineItem(
                        lineId = "l_kobideh",
                        itemId = "kobideh_1",
                        name = "Bigi's Kobideh Kabob Skewer",
                        basePrice = 19.99,
                        unitPrice = 22.98,
                        quantity = 1,
                        lineTotal = 22.98
                    )
                ),
                finalTotal = 25.34
            )
            reconcileResultStatus = "CANCELLED"
            reconcileUnlocked = true
            reconcileMessage = "Verified with Square: no payment was completed ($0 charged)."
        }
        val freshVm = CashierRegisterViewModel(
            application = testApp,
            repository = PosCatalogRepository(testApp, stuckApi),
            apiClient = stuckApi,
            notificationHelper = fakeNotifications
        )
        try {
            testDispatcher.scheduler.advanceTimeBy(400)
            testDispatcher.scheduler.runCurrent()

            val recovered = freshVm.uiState.value
            assertEquals("pixel8a_bound_77", recovered.pairedDeviceId)
            assertEquals(1, recovered.cartLines.size)
            assertEquals("Bigi's Kobideh Kabob Skewer", recovered.cartLines.first().name)
            assertEquals("sess_stuck_startup", recovered.activeSessionId)
            assertTrue(stuckApi.reconcileCallCount >= 1)
            assertEquals(PaymentState.CANCELED, recovered.paymentState)
        } finally {
            freshVm.stopPollersForTest()
            viewModel.stopPollersForTest()
        }
    }

    @Test
    fun testTransientSinglePollFailureKeepsConnectedWhileReconnectRestoresSession() = runTest(testDispatcher) {
        try {
            fakeApi.sessionState = fakeApi.sessionState.copy(isDeviceConnected = true)
            testDispatcher.scheduler.advanceTimeBy(100)
            testDispatcher.scheduler.runCurrent()
            assertTrue(viewModel.uiState.value.isPixelConnected)

            // Single transient poll failure does NOT flip Pixel Offline
            fakeApi.nextPollError = PosApiErrorParser.fromThrowable(java.net.SocketTimeoutException("timeout"), "/status")
            testDispatcher.scheduler.advanceTimeBy(1600)
            testDispatcher.scheduler.runCurrent()
            assertTrue("Single transient timeout should not immediately show Pixel Offline", viewModel.uiState.value.isPixelConnected)

            // Second consecutive failure flips to offline honestly with friendly message
            testDispatcher.scheduler.advanceTimeBy(1600)
            testDispatcher.scheduler.runCurrent()
            assertFalse(viewModel.uiState.value.isPixelConnected)
            assertEquals(SyncConnectionState.DISCONNECTED, viewModel.uiState.value.syncState)
            assertFalse(viewModel.uiState.value.lastSyncError.orEmpty().contains("SocketTimeoutException"))

            // Manual reconnect restores connection cleanly
            fakeApi.nextPollError = null
            fakeApi.sessionState = fakeApi.sessionState.copy(isDeviceConnected = true)
            viewModel.reconnectPixelTerminal()
            testDispatcher.scheduler.runCurrent()
            assertTrue(viewModel.uiState.value.isPixelConnected)
            assertEquals(SyncConnectionState.CONNECTED, viewModel.uiState.value.syncState)
        } finally {
            viewModel.stopPollersForTest()
        }
    }

    @Test
    fun testEqualSplitSharesHundredDollarsAndValidationBounds() {
        val threeShares = SplitMathEngine.computeEqualSharesCents(10000L, 3)
        assertEquals(listOf(3334L, 3333L, 3333L), threeShares)
        assertEquals(10000L, threeShares.sum())

        val fourShares = SplitMathEngine.computeEqualSharesCents(5000L, 4)
        assertEquals(listOf(1250L, 1250L, 1250L, 1250L), fourShares)

        assertFalse(SplitMathEngine.isValidSplitPaymentAmount(0L, 5000L))
        assertFalse(SplitMathEngine.isValidSplitPaymentAmount(-100L, 5000L))
        assertFalse(SplitMathEngine.isValidSplitPaymentAmount(5001L, 5000L))
        assertTrue(SplitMathEngine.isValidSplitPaymentAmount(2000L, 5000L))
    }

    @Test
    fun testMixedTaxableMenuAndTaxExemptCustomItemCalculationAndPinValidation() = runTest(testDispatcher) {
        try {
            // Add $20.00 taxable menu dish -> tax = 205c ($2.05)
            viewModel.onProductClicked(sampleChapli)
            assertEquals(2.05, viewModel.uiState.value.financials.salesTax, 0.001)

            // Reject tax-exempt custom item when Manager PIN missing/wrong
            var rejectedMsg: String? = null
            viewModel.submitCustomSaleItem(
                description = "Sealed 1L Afghan Saffron Pack",
                unitPriceCents = 1000L,
                quantity = 1,
                taxClassification = TaxClassification.COLD_EXEMPT_GROCERY,
                notes = "Sealed cold grocery item",
                managerPin = "",
                onValidationFailed = { rejectedMsg = it }
            )
            testDispatcher.scheduler.runCurrent()
            assertNotNull(rejectedMsg)
            assertEquals(1, viewModel.uiState.value.cartLines.size)

            // Valid Manager PIN adds custom item cleanly & leaves sales tax strictly at $2.05 (not $3.08!)
            var err2: String? = null
            viewModel.submitCustomSaleItem(
                description = "Sealed 1L Afghan Saffron Pack",
                unitPriceCents = 1000L,
                quantity = 1,
                taxClassification = TaxClassification.COLD_EXEMPT_GROCERY,
                notes = "Sealed cold grocery item",
                managerPin = "1234",
                onValidationFailed = { err2 = it }
            )
            testDispatcher.scheduler.runCurrent()
            assertNull(err2)
            assertEquals(2, viewModel.uiState.value.cartLines.size)
            assertEquals(30.00, viewModel.uiState.value.financials.baseSubtotal, 0.001)
            assertEquals(20.00, viewModel.uiState.value.financials.taxableSubtotal, 0.001)
            assertEquals(10.00, viewModel.uiState.value.financials.nonTaxableSubtotal, 0.001)
            assertEquals(2.05, viewModel.uiState.value.financials.salesTax, 0.001)
            assertEquals(32.05, viewModel.uiState.value.financials.grandTotal, 0.001)
        } finally {
            viewModel.stopPollersForTest()
        }
    }

    @Test
    fun testPartialSplitCashLocksCartAndResetUntilFinalTenderOrVoid() = runTest(testDispatcher) {
        try {
            viewModel.onProductClicked(sampleChapli) // $20.00 + $2.05 tax = $22.05
            fakeApi.sessionState = fakeApi.sessionState.copy(finalTotal = 22.05)

            // 1. Collect $10.00 partial cash (from $20.00 bill -> $10.00 change due)
            viewModel.executeSplitCashTender(amountCents = 1000L, cashReceivedCents = 2000L)
            testDispatcher.scheduler.runCurrent()

            assertFalse(viewModel.uiState.value.isPaid)
            assertEquals(PaymentState.PARTIALLY_PAID, viewModel.uiState.value.paymentState)
            assertEquals(1205L, viewModel.uiState.value.paymentLedger?.remainingBalanceCents)

            // 2. Cart mutation and startNewTicket MUST be blocked once partial tender collected
            val chapliLineId = viewModel.uiState.value.cartLines.first().lineId
            viewModel.updateLineQuantity(chapliLineId, 1)
            viewModel.clearCart()
            viewModel.startNewTicket()
            testDispatcher.scheduler.runCurrent()
            assertEquals(1, viewModel.uiState.value.cartLines.size)
            assertEquals(1, viewModel.uiState.value.cartLines.first().quantity)

            // 3. Collect remaining $12.05 cash -> settles ticket into PAID with mixed tender summary & unlocks Next Customer
            viewModel.executeSplitCashTender(amountCents = 1205L, cashReceivedCents = 1500L)
            testDispatcher.scheduler.runCurrent()
            assertTrue(viewModel.uiState.value.isPaid)
            assertEquals(PaymentState.PAID, viewModel.uiState.value.paymentState)
            assertEquals(2, viewModel.uiState.value.settledReceiptTenders.size)
            assertTrue(viewModel.uiState.value.completedOrderId?.startsWith("pos_split_cash_") == true)

            viewModel.startNewTicket()
            testDispatcher.scheduler.runCurrent()
            assertFalse(viewModel.uiState.value.isPaid)
            assertTrue(viewModel.uiState.value.cartLines.isEmpty())
            assertNull(viewModel.uiState.value.paymentLedger)
        } finally {
            viewModel.stopPollersForTest()
        }
    }

    @Test
    fun testKeypadReplaceOnNextDigitAfterPrefillAndQuickShortcuts() {
        // Simulates opening Split dialog prefilled with "50.00" (replaceOnNextDigit = true)
        val (step1, rep1) = applyDollarKeypadInput("50.00", "2", replaceOnNextDigit = true)
        assertEquals("2", step1)
        assertFalse(rep1)

        val (step2, rep2) = applyDollarKeypadInput(step1, "0", rep1)
        assertEquals("20", step2)
        assertFalse(rep2)

        val (step3, rep3) = applyDollarKeypadInput(step2, ".", rep2)
        val (step4, rep4) = applyDollarKeypadInput(step3, "5", rep3)
        assertEquals("20.5", step4)
        assertFalse(rep4)

        // Simulates tapping "DEL" right from prefill or normal edit
        val (clearedOnDel, _) = applyDollarKeypadInput("25.00", "DEL", replaceOnNextDigit = true)
        assertEquals("", clearedOnDel)
        val (delLast, _) = applyDollarKeypadInput("20.5", "DEL", replaceOnNextDigit = false)
        assertEquals("20.", delLast)
    }
}
