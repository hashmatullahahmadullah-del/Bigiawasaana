package com.bigiawasaana.pos.cashier

import android.os.Bundle
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.bigiawasaana.pos.cashier.data.model.PosRegisterTab
import com.bigiawasaana.pos.cashier.ui.components.*
import com.bigiawasaana.pos.cashier.ui.theme.BigiCashierTheme
import com.bigiawasaana.pos.cashier.ui.theme.BigiCharcoal
import com.bigiawasaana.pos.cashier.ui.theme.BigiLightGray
import com.bigiawasaana.pos.cashier.viewmodel.CashierRegisterViewModel

class MainActivity : ComponentActivity() {

    private val viewModel: CashierRegisterViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        setContent {
            BigiCashierTheme {
                val uiState by viewModel.uiState.collectAsState()

                Scaffold(
                    topBar = {
                        TopToolbar(
                            currentTab = uiState.currentTab,
                            onTabSelected = { viewModel.selectTab(it) },
                            isPixelConnected = uiState.isPixelConnected,
                            heldCount = uiState.heldDrafts.size
                        )
                    },
                    snackbarHost = {
                        uiState.toastMessage?.let { msg ->
                            Box(
                                modifier = Modifier
                                    .fillMaxSize()
                                    .padding(bottom = 16.dp),
                                contentAlignment = Alignment.BottomCenter
                            ) {
                                Snackbar(
                                    containerColor = BigiCharcoal,
                                    contentColor = Color.White,
                                    modifier = Modifier.padding(16.dp)
                                ) {
                                    Text(text = msg)
                                }
                            }
                        }
                    }
                ) { innerPadding ->
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(innerPadding)
                            .background(BigiLightGray)
                    ) {
                        when (uiState.currentTab) {
                            PosRegisterTab.REGISTER -> {
                                RegisterScreen(
                                    uiState = uiState,
                                    viewModel = viewModel
                                )
                            }
                            PosRegisterTab.ORDERS -> {
                                OrdersScreen(
                                    orders = uiState.recentOrders,
                                    onRefresh = { viewModel.loadOrders() }
                                )
                            }
                            PosRegisterTab.HELD_ORDERS -> {
                                HeldOrdersScreen(
                                    drafts = uiState.heldDrafts,
                                    onResumeOrder = { viewModel.resumeHeldOrder(it) },
                                    onRefresh = { viewModel.loadHeldOrders() }
                                )
                            }
                            PosRegisterTab.DEVICES -> {
                                DevicePairingScreen(
                                    pairedDeviceId = uiState.pairedDeviceId,
                                    isPixelConnected = uiState.isPixelConnected,
                                    pixelSessionStatus = uiState.pixelSessionStatus,
                                    onCheckStatus = { viewModel.checkDeviceStatus() },
                                    onGenerateCode = { callback -> viewModel.generatePairingCode(callback) }
                                )
                            }
                            PosRegisterTab.DIAGNOSTICS -> {
                                DiagnosticsScreen(
                                    registerId = "reg_chromebook_01",
                                    pairedDeviceId = uiState.pairedDeviceId,
                                    activeSessionId = uiState.activeSessionId,
                                    isPixelConnected = uiState.isPixelConnected,
                                    diagnosticLogs = uiState.diagnosticLogs
                                )
                            }
                        }

                        // Active Modifier Dialog
                        uiState.activeModifierModal?.let { modalState ->
                            ModifierDialog(
                                modalState = modalState,
                                onOptionToggled = { gName, opt, multi ->
                                    viewModel.toggleModifierOption(gName, opt, multi)
                                },
                                onQuantityChanged = { viewModel.setModifierQuantity(it) },
                                onNotesChanged = { viewModel.setModifierNotes(it) },
                                onCancel = { viewModel.cancelModifierModal() },
                                onConfirm = { viewModel.confirmModifierModal() }
                            )
                        }

                        // Active Cash Tender Dialog
                        if (uiState.activeCashTenderModal) {
                            CashTenderDialog(
                                grandTotal = uiState.financials.grandTotal,
                                cashReceived = uiState.cashReceived,
                                changeDue = uiState.cashChangeDue,
                                onCashReceivedChanged = { viewModel.updateCashReceived(it) },
                                onCompleteCashPayment = { viewModel.executeCashPayment() },
                                onDismiss = { viewModel.closeCashTenderModal() }
                            )
                        }
                    }
                }
            }
        }
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        return when (keyCode) {
            KeyEvent.KEYCODE_F2 -> {
                viewModel.clearCart()
                true
            }
            KeyEvent.KEYCODE_F4 -> {
                viewModel.holdOrder()
                true
            }
            else -> super.onKeyDown(keyCode, event)
        }
    }
}

@Composable
fun RegisterScreen(
    uiState: com.bigiawasaana.pos.cashier.viewmodel.CashierUiState,
    viewModel: CashierRegisterViewModel,
    modifier: Modifier = Modifier
) {
    // 64% Catalog Grid / 36% Active Cart Split for 1024x600 primary target
    Row(
        modifier = modifier.fillMaxSize()
    ) {
        // Left Column (64%): Category Bar + Product Catalog Grid
        Column(
            modifier = Modifier
                .weight(0.64f)
                .fillMaxHeight()
        ) {
            CategoryFilterBar(
                categories = uiState.categories,
                selectedCategory = uiState.selectedCategory,
                onCategorySelected = { viewModel.selectCategory(it) },
                searchQuery = uiState.searchQuery,
                onSearchQueryChanged = { viewModel.updateSearchQuery(it) }
            )

            ProductCatalogGrid(
                items = uiState.filteredItems,
                onItemClick = { viewModel.onProductClicked(it) },
                modifier = Modifier.weight(1f)
            )
        }

        // Right Column (36%): Fixed Cart & Checkout Panel
        ActiveCartPanel(
            cartLines = uiState.cartLines,
            orderType = uiState.orderType,
            customerName = uiState.customerName,
            notes = uiState.notes,
            financials = uiState.financials,
            customerTipAmount = uiState.customerTipAmount,
            customerTipPercent = uiState.customerTipPercent,
            pendingPromotion = uiState.pendingPromotion,
            isPaid = uiState.isPaid,
            paidMethod = uiState.paidMethod,
            completedOrderId = uiState.completedOrderId,
            isChargingOnPixel = uiState.isChargingOnPixel,
            onOrderTypeChanged = { viewModel.setOrderType(it) },
            onCustomerNameChanged = { viewModel.setCustomerName(it) },
            onQuantityChanged = { lineId, delta -> viewModel.updateLineQuantity(lineId, delta) },
            onRemoveLine = { lineId -> viewModel.removeLine(lineId) },
            onChargeOnPixel = { viewModel.chargeOnPixel() },
            onOpenCashTender = { viewModel.openCashTenderModal() },
            onHoldOrder = { viewModel.holdOrder() },
            onClearCart = { viewModel.clearCart() },
            onApprovePromotion = { viewModel.approvePromotion() },
            onRejectPromotion = { viewModel.rejectPromotion() },
            onStartNewTicket = { viewModel.startNewTicket() },
            modifier = Modifier
                .weight(0.36f)
                .fillMaxHeight()
        )
    }
}
