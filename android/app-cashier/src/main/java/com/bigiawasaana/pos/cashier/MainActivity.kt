package com.bigiawasaana.pos.cashier

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.bigiawasaana.pos.cashier.data.model.PosRegisterTab
import com.bigiawasaana.pos.cashier.ui.components.*
import com.bigiawasaana.pos.cashier.ui.theme.*
import com.bigiawasaana.pos.cashier.util.PosOrderNotificationHelper
import com.bigiawasaana.pos.cashier.viewmodel.CashierRegisterViewModel

class MainActivity : ComponentActivity() {

    private val viewModel: CashierRegisterViewModel by viewModels()

    private val notificationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { _ -> }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        requestNotificationPermissionIfNeeded()
        handleNotificationIntent(intent)

        setContent {
            BigiCashierTheme {
                val uiState by viewModel.uiState.collectAsState()

                Scaffold(
                    topBar = {
                        TopToolbar(
                            currentTab = uiState.currentTab,
                            onTabSelected = { viewModel.selectTab(it) },
                            isPixelConnected = uiState.isPixelConnected,
                            syncState = uiState.syncState,
                            heldCount = uiState.heldDrafts.size,
                            unreadOrderCount = uiState.unreadOrderCount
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
                    Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(innerPadding)
                            .navigationBarsPadding()
                            .background(BigiLightGray)
                    ) {
                        // Incoming Online Order Alert Banner (Non-blocking flat amber alert)
                        uiState.activeNewOrderAlert?.let { alertOrder ->
                            Row(
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .background(Color(0xFFFFFBEB))
                                    .border(width = 1.dp, color = Color(0xFFFDE68A))
                                    .padding(horizontal = 12.dp, vertical = 8.dp)
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    modifier = Modifier.weight(1f)
                                ) {
                                    Icon(
                                        imageVector = Icons.Default.Notifications,
                                        contentDescription = null,
                                        tint = Color(0xFFB45309),
                                        modifier = Modifier.size(18.dp)
                                    )
                                    val num = alertOrder.displayNumber.ifBlank { alertOrder.orderId.takeLast(6).uppercase() }
                                    Text(
                                        text = "NEW ${alertOrder.orderType.uppercase()} ORDER #$num • ${alertOrder.customerName} ($${"%.2f".format(alertOrder.grandTotal)})",
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 12.sp,
                                        color = Color(0xFF92400E)
                                    )
                                }

                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Button(
                                        onClick = { viewModel.openOrderFromNotification(alertOrder.orderId) },
                                        colors = ButtonDefaults.buttonColors(containerColor = BigiDarkOrange),
                                        shape = RoundedCornerShape(4.dp),
                                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                                        modifier = Modifier.height(38.dp)
                                    ) {
                                        Text(text = "View", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 12.sp)
                                    }

                                    OutlinedButton(
                                        onClick = { viewModel.dismissNewOrderAlert() },
                                        shape = RoundedCornerShape(4.dp),
                                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFF92400E)),
                                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                        modifier = Modifier.height(38.dp)
                                    ) {
                                        Text(text = "Dismiss", fontSize = 12.sp)
                                    }
                                }
                            }
                        }

                        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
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
                                        selectedOrderDetails = uiState.selectedOrderDetails,
                                        onSelectOrderDetails = { viewModel.selectOrderDetails(it) },
                                        onRefresh = { viewModel.loadOrders() },
                                        onUpdateStatus = { id, st, col -> viewModel.updateOrderStatus(id, st, col) }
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
                                        syncState = uiState.syncState,
                                        pixelSessionStatus = uiState.pixelSessionStatus,
                                        activeSessionId = uiState.activeSessionId,
                                        lastSyncLatencyMs = uiState.lastSyncLatencyMs,
                                        onCheckStatus = { viewModel.checkDeviceStatus() },
                                        onReconcilePayment = { viewModel.reconcileActivePayment() },
                                        onGenerateCode = { callback -> viewModel.generatePairingCode(callback) }
                                    )
                                }
                                PosRegisterTab.DIAGNOSTICS -> {
                                    DiagnosticsScreen(
                                        registerId = "reg_pixel8a_01",
                                        pairedDeviceId = uiState.pairedDeviceId,
                                        activeSessionId = uiState.activeSessionId,
                                        isPixelConnected = uiState.isPixelConnected,
                                        diagnosticLogs = uiState.diagnosticLogs
                                    )
                                }
                            }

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
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleNotificationIntent(intent)
    }

    private fun handleNotificationIntent(intent: Intent?) {
        val targetOrderId = intent?.getStringExtra(PosOrderNotificationHelper.EXTRA_ORDER_ID)
        if (!targetOrderId.isNullOrBlank()) {
            viewModel.openOrderFromNotification(targetOrderId)
            intent.removeExtra(PosOrderNotificationHelper.EXTRA_ORDER_ID)
        }
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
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
    val configuration = LocalConfiguration.current
    val isLandscape = configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
    var showPortraitCart by rememberSaveable { mutableStateOf(false) }

    if (isLandscape) {
        // Landscape Mode: 58% Catalog (2 columns) / 42% Active Cart
        Row(modifier = modifier.fillMaxSize()) {
            Column(
                modifier = Modifier
                    .weight(0.58f)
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
                    columns = 2,
                    modifier = Modifier.weight(1f)
                )
            }

            ActiveCartPanel(
                cartLines = uiState.cartLines,
                orderType = uiState.orderType,
                customerName = uiState.customerName,
                notes = uiState.notes,
                financials = uiState.financials,
                customerTipAmount = uiState.customerTipAmount,
                customerTipPercent = uiState.customerTipPercent,
                customerEditRequested = uiState.customerEditRequested,
                paymentState = uiState.paymentState,
                lastPaymentError = uiState.lastPaymentError,
                pendingPromotion = uiState.pendingPromotion,
                isPaid = uiState.isPaid,
                paidMethod = uiState.paidMethod,
                completedOrderId = uiState.completedOrderId,
                isChargingOnPixel = uiState.isChargingOnPixel,
                onOrderTypeChanged = { viewModel.setOrderType(it) },
                onCustomerNameChanged = { viewModel.setCustomerName(it) },
                onQuantityChanged = { lineId, delta -> viewModel.updateLineQuantity(lineId, delta) },
                onEditLine = { lineId -> viewModel.onEditCartLine(lineId) },
                onRemoveLine = { lineId -> viewModel.removeLine(lineId) },
                onChargeOnPixel = { viewModel.chargeOnPixel() },
                onCancelPixelCheckout = { viewModel.cancelPixelCheckout() },
                onReconcilePayment = { viewModel.reconcileActivePayment() },
                onOpenCashTender = { viewModel.openCashTenderModal() },
                onHoldOrder = { viewModel.holdOrder() },
                onClearCart = { viewModel.clearCart() },
                onApprovePromotion = { viewModel.approvePromotion() },
                onRejectPromotion = { viewModel.rejectPromotion() },
                onStartNewTicket = { viewModel.startNewTicket() },
                modifier = Modifier
                    .weight(0.42f)
                    .fillMaxHeight()
            )
        }
    } else {
        // Portrait Mode: Adaptive Full-Width Catalog + Toggleable Full-Screen Cart Sheet
        if (showPortraitCart) {
            Column(modifier = modifier.fillMaxSize()) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiSurface)
                        .border(width = 1.dp, color = BigiBorder)
                        .clickable { showPortraitCart = false }
                        .padding(horizontal = 14.dp, vertical = 14.dp)
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                        contentDescription = "Back",
                        tint = BigiOrange,
                        modifier = Modifier.size(20.dp)
                    )
                    Spacer(modifier = Modifier.width(10.dp))
                    Text(
                        text = "BACK TO CATALOG",
                        fontWeight = FontWeight.Bold,
                        fontSize = 13.5.sp,
                        color = BigiTextPrimary
                    )
                }

                ActiveCartPanel(
                    cartLines = uiState.cartLines,
                    orderType = uiState.orderType,
                    customerName = uiState.customerName,
                    notes = uiState.notes,
                    financials = uiState.financials,
                    customerTipAmount = uiState.customerTipAmount,
                    customerTipPercent = uiState.customerTipPercent,
                    customerEditRequested = uiState.customerEditRequested,
                    paymentState = uiState.paymentState,
                    lastPaymentError = uiState.lastPaymentError,
                    pendingPromotion = uiState.pendingPromotion,
                    isPaid = uiState.isPaid,
                    paidMethod = uiState.paidMethod,
                    completedOrderId = uiState.completedOrderId,
                    isChargingOnPixel = uiState.isChargingOnPixel,
                    onOrderTypeChanged = { viewModel.setOrderType(it) },
                    onCustomerNameChanged = { viewModel.setCustomerName(it) },
                    onQuantityChanged = { lineId, delta -> viewModel.updateLineQuantity(lineId, delta) },
                    onEditLine = { lineId -> viewModel.onEditCartLine(lineId) },
                    onRemoveLine = { lineId -> viewModel.removeLine(lineId) },
                    onChargeOnPixel = { viewModel.chargeOnPixel() },
                    onCancelPixelCheckout = { viewModel.cancelPixelCheckout() },
                    onReconcilePayment = { viewModel.reconcileActivePayment() },
                    onOpenCashTender = { viewModel.openCashTenderModal() },
                    onHoldOrder = {
                        viewModel.holdOrder()
                        showPortraitCart = false
                    },
                    onClearCart = { viewModel.clearCart() },
                    onApprovePromotion = { viewModel.approvePromotion() },
                    onRejectPromotion = { viewModel.rejectPromotion() },
                    onStartNewTicket = {
                        viewModel.startNewTicket()
                        showPortraitCart = false
                    },
                    modifier = Modifier.weight(1f).fillMaxWidth()
                )
            }
        } else {
            Column(modifier = modifier.fillMaxSize()) {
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
                    columns = 2,
                    modifier = Modifier.weight(1f)
                )

                val totalItems = uiState.cartLines.sumOf { it.quantity }
                Surface(
                    color = if (uiState.isPaid) BigiGreen else BigiCharcoal,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(54.dp)
                        .clickable { showPortraitCart = true }
                ) {
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(horizontal = 14.dp)
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(
                                imageVector = Icons.Default.ShoppingCart,
                                contentDescription = null,
                                tint = Color.White,
                                modifier = Modifier.size(18.dp)
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = if (uiState.isPaid) "ORDER #${uiState.completedOrderId ?: ""} PAID" else "$totalItems ITEMS",
                                fontWeight = FontWeight.Bold,
                                fontSize = 13.sp,
                                color = Color.White
                            )
                        }

                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                text = "$${"%.2f".format(uiState.financials.grandTotal)}",
                                fontWeight = FontWeight.Black,
                                fontSize = 16.sp,
                                color = if (uiState.isPaid) Color.White else BigiOrange
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = if (uiState.isPaid) "RECEIPT" else "VIEW CART",
                                fontWeight = FontWeight.Black,
                                fontSize = 12.sp,
                                color = Color.White
                            )
                            Spacer(modifier = Modifier.width(4.dp))
                            Icon(
                                imageVector = Icons.AutoMirrored.Filled.ArrowForward,
                                contentDescription = null,
                                tint = Color.White,
                                modifier = Modifier.size(15.dp)
                            )
                        }
                    }
                }
            }
        }
    }
}
