package com.bigiawasaana.pos.cashier

import android.app.Application
import com.bigiawasaana.pos.cashier.data.model.*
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
        val f = File(System.getProperty("java.io.tmpdir"), "bigi_cashier_test_${System.currentTimeMillis()}")
        f.mkdirs()
        f
    }
    override fun getFilesDir(): File = tempDir
}

@OptIn(ExperimentalCoroutinesApi::class)
class CashierRegisterViewModelTest {

    private val testDispatcher = StandardTestDispatcher()
    private lateinit var testApp: Application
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
                options = listOf(ModifierOption("Spiced Leek", 0.0), ModifierOption("Potato", 0.0))
            ),
            ModifierGroup(
                name = "Add-Ons",
                required = false,
                multi = true,
                options = listOf(ModifierOption("Extra Garlic Yogurt Dip", 1.50))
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
        viewModel = CashierRegisterViewModel(testApp)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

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

        // Increment quantity to 2
        viewModel.updateLineQuantity(lineId, 1)
        var state = viewModel.uiState.value
        assertEquals(2, state.cartLines.first().quantity)
        assertEquals(40.00, state.cartLines.first().lineTotal, 0.001)
        assertEquals(4.10, state.financials.salesTax, 0.001) // 40.00 * 0.1025 = 4.10
        assertEquals(44.10, state.financials.grandTotal, 0.001)

        // Decrement quantity back to 1
        viewModel.updateLineQuantity(lineId, -1)
        state = viewModel.uiState.value
        assertEquals(1, state.cartLines.first().quantity)
        assertEquals(22.05, state.financials.grandTotal, 0.001)

        // Decrement below 1 removes item from cart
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

        // Toggle add-on ($1.50)
        viewModel.toggleModifierOption(
            "Add-Ons",
            ModifierOption("Extra Garlic Yogurt Dip", 1.50),
            isMulti = true
        )

        // Confirm modal
        viewModel.confirmModifierModal()
        state = viewModel.uiState.value
        assertNull(state.activeModifierModal)
        assertEquals(1, state.cartLines.size)

        val line = state.cartLines.first()
        // Unit price = 15.00 + 1.50 = 16.50
        assertEquals(16.50, line.unitPrice, 0.001)
        assertEquals(16.50, line.lineTotal, 0.001)
        assertEquals(2, line.modifiers.size)
        assertTrue(line.modifiers.any { it.name == "Spiced Leek" })
        assertTrue(line.modifiers.any { it.name == "Extra Garlic Yogurt Dip" })

        // Tax = 16.50 * 0.1025 = 1.69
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
        viewModel.onProductClicked(sampleChapli) // $20.00

        // Apply $2.00 flat discount
        viewModel.setDiscountAmount(2.00)
        var state = viewModel.uiState.value
        assertEquals(2.00, state.discountAmount, 0.001)
        assertEquals(18.00, state.financials.discountedSubtotal, 0.001)
        // Tax on 18.00 = 18.00 * 0.1025 = 1.85
        assertEquals(1.85, state.financials.salesTax, 0.001)
        assertEquals(19.85, state.financials.grandTotal, 0.001)

        // Apply 10% discount
        viewModel.setDiscountPercent(10.0)
        state = viewModel.uiState.value
        // 10% of 20.00 = $2.00
        assertEquals(2.00, state.financials.discountAmount, 0.001)
        assertEquals(19.85, state.financials.grandTotal, 0.001)
    }

    @Test
    fun testCashTenderChangeDueCalculation() {
        viewModel.onProductClicked(sampleChapli) // Total $22.05
        viewModel.openCashTenderModal()

        var state = viewModel.uiState.value
        assertTrue(state.activeCashTenderModal)

        // Customer hands $30.00
        viewModel.updateCashReceived(30.00)
        state = viewModel.uiState.value
        assertEquals(30.00, state.cashReceived, 0.001)
        // Change due = 30.00 - 22.05 = 7.95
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
}
