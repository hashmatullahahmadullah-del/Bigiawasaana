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
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.automirrored.filled.ExitToApp
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Fullscreen
import androidx.compose.material.icons.filled.FullscreenExit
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.core.content.ContextCompat
import com.bigiawasaana.pos.cashier.data.model.PaymentState
import com.bigiawasaana.pos.cashier.data.model.PosRegisterTab
import com.bigiawasaana.pos.cashier.ui.components.*
import com.bigiawasaana.pos.cashier.ui.theme.*
import com.bigiawasaana.pos.cashier.util.PosOrderNotificationHelper
import com.bigiawasaana.pos.cashier.viewmodel.CashierRegisterViewModel
import com.bigiawasaana.pos.design.BigiSizes
import com.bigiawasaana.pos.design.BigiSpacing
import com.bigiawasaana.pos.design.ImmersiveFullscreenHelper
import com.bigiawasaana.pos.design.MaintainImmersiveFullscreen
import com.bigiawasaana.pos.design.safeCutoutPadding
import com.bigiawasaana.pos.design.safeHorizontalBottomCutoutPadding
import com.bigiawasaana.pos.design.safeTopHorizontalCutoutPadding

class MainActivity : ComponentActivity() {

    private val viewModel: CashierRegisterViewModel by viewModels()

    private val notificationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { _ -> }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ImmersiveFullscreenHelper.applyWindowFullscreen(window, fullscreen = true)
        requestNotificationPermissionIfNeeded()
        handleNotificationIntent(intent)

        setContent {
            var isFullscreenEnabled by rememberSaveable { mutableStateOf(true) }
            var showStaffControlDialog by rememberSaveable { mutableStateOf(false) }

            MaintainImmersiveFullscreen(enabled = isFullscreenEnabled)

            BigiCashierTheme {
                val uiState by viewModel.uiState.collectAsState()

                Scaffold(
                    containerColor = BigiLightGray,
                    contentWindowInsets = WindowInsets(0, 0, 0, 0),
                    topBar = {
                        TopToolbar(
                            currentTab = uiState.currentTab,
                            onTabSelected = { viewModel.selectTab(it) },
                            isPixelConnected = uiState.isPixelConnected,
                            syncState = uiState.syncState,
                            heldCount = uiState.heldDrafts.size,
                            unreadOrderCount = uiState.unreadOrderCount,
                            isFullscreen = isFullscreenEnabled,
                            onOpenStaffControls = { showStaffControlDialog = true },
                            onStatusClick = { viewModel.reconnectPixelTerminal() },
                            modifier = Modifier.safeTopHorizontalCutoutPadding()
                        )
                    },
                    snackbarHost = {
                        uiState.toastMessage?.let { msg ->
                            Box(
                                modifier = Modifier
                                    .fillMaxSize()
                                    .safeHorizontalBottomCutoutPadding()
                                    .padding(bottom = BigiSpacing.lg),
                                contentAlignment = Alignment.BottomCenter
                            ) {
                                Surface(
                                    color = BigiCharcoal,
                                    shape = RoundedCornerShape(BigiSizes.RadiusSm),
                                    modifier = Modifier
                                        .padding(horizontal = BigiSpacing.lg)
                                        .border(1.dp, BigiBorderDark, RoundedCornerShape(BigiSizes.RadiusSm))
                                ) {
                                    Text(
                                        text = msg,
                                        color = Color.White,
                                        fontWeight = FontWeight.SemiBold,
                                        fontSize = 13.sp,
                                        maxLines = 3,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.padding(horizontal = BigiSpacing.lg, vertical = BigiSpacing.md)
                                    )
                                }
                            }
                        }
                    }
                ) { innerPadding ->
                    Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(innerPadding)
                            .safeHorizontalBottomCutoutPadding()
                            .background(BigiLightGray)
                    ) {
                        // Incoming Online Order Alert Banner (Opaque solid border + accessible contrast)
                        uiState.activeNewOrderAlert?.let { alertOrder ->
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .background(BigiSurface)
                                    .border(width = 2.dp, color = BigiAccessibleOrange)
                                    .padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.sm)
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Notifications,
                                    contentDescription = null,
                                    tint = BigiAccessibleOrange,
                                    modifier = Modifier.size(20.dp)
                                )
                                val num = alertOrder.displayNumber.ifBlank { alertOrder.orderId.takeLast(6).uppercase() }
                                Text(
                                    text = "NEW ${alertOrder.orderType.uppercase()} #$num • ${alertOrder.customerName} ($${"%.2f".format(alertOrder.grandTotal)})",
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 13.sp,
                                    color = BigiTextPrimary,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f)
                                )

                                Button(
                                    onClick = { viewModel.openOrderFromNotification(alertOrder.orderId) },
                                    colors = ButtonDefaults.buttonColors(containerColor = BigiAccessibleOrange),
                                    shape = RoundedCornerShape(BigiSizes.RadiusSm),
                                    contentPadding = PaddingValues(horizontal = BigiSpacing.md, vertical = 0.dp),
                                    modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                                ) {
                                    Text(text = "View", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                                }

                                OutlinedButton(
                                    onClick = { viewModel.dismissNewOrderAlert() },
                                    shape = RoundedCornerShape(BigiSizes.RadiusSm),
                                    border = BorderStroke(1.dp, BigiBorderDark),
                                    colors = ButtonDefaults.outlinedButtonColors(contentColor = BigiTextPrimary),
                                    contentPadding = PaddingValues(horizontal = BigiSpacing.md, vertical = 0.dp),
                                    modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                                ) {
                                    Text(text = "Dismiss", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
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
                                        onCheckStatus = { viewModel.reconnectPixelTerminal() },
                                        onReconcilePayment = { viewModel.reconcileActivePayment() },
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

                            if (uiState.activeCustomItemModal) {
                                CustomSaleItemDialog(
                                    config = uiState.customItemConfig,
                                    isLoading = uiState.isCustomItemSubmitting,
                                    onDismiss = { viewModel.closeCustomItemModal() },
                                    onSubmit = { desc, unitCents, qty, taxClass, notes, pin, onErr ->
                                        viewModel.submitCustomSaleItem(
                                            description = desc,
                                            unitPriceCents = unitCents,
                                            quantity = qty,
                                            taxClassification = taxClass,
                                            notes = notes,
                                            managerPin = pin,
                                            onValidationFailed = onErr
                                        )
                                    }
                                )
                            }

                            if (uiState.activeSplitModal) {
                                uiState.paymentLedger?.let { activeLedger ->
                                    SplitPaymentDialog(
                                        ledger = activeLedger,
                                        paymentState = uiState.paymentState,
                                        isChargingOnPixel = uiState.isChargingOnPixel,
                                        isPixelConnected = uiState.isPixelConnected,
                                        isNetworkLoading = uiState.isNetworkLoading,
                                        lastPaymentError = uiState.lastPaymentError,
                                        onTipModeSelected = { viewModel.setSplitTipMode(it) },
                                        onCreateEqualPlan = { viewModel.createEqualSplitPlan(it) },
                                        onRecordCashSplit = { amtCents, recvCents, shareIdx ->
                                            viewModel.executeSplitCashTender(amtCents, recvCents, shareIdx)
                                        },
                                        onChargeCardSplit = { amtCents, shareIdx ->
                                            viewModel.startSplitCardOnPixel(amtCents, shareIdx)
                                        },
                                        onCheckPaymentStatus = { viewModel.reconcileActivePayment() },
                                        onCancelSplitCardPrompt = { viewModel.cancelPendingSplitCard() },
                                        onOpenVoidPinModal = { viewModel.openSplitVoidPinModal() },
                                        onDismiss = { viewModel.closeSplitPaymentModal() }
                                    )
                                }
                            }

                            if (uiState.activeSplitVoidPinModal) {
                                SplitVoidManagerPinDialog(
                                    isLoading = uiState.isNetworkLoading,
                                    onDismiss = { viewModel.closeSplitVoidPinModal() },
                                    onConfirmVoid = { pin, reason ->
                                        viewModel.cancelAndReverseSplit(pin, reason)
                                    }
                                )
                            }

                            if (showStaffControlDialog) {
                                CashierStaffControlDialog(
                                    isFullscreen = isFullscreenEnabled,
                                    onToggleFullscreen = {
                                        isFullscreenEnabled = !isFullscreenEnabled
                                        showStaffControlDialog = false
                                    },
                                    onExitCashierApp = {
                                        showStaffControlDialog = false
                                        finishAffinity()
                                    },
                                    onDismiss = { showStaffControlDialog = false }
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
private fun CashierStaffControlDialog(
    isFullscreen: Boolean,
    onToggleFullscreen: () -> Unit,
    onExitCashierApp: () -> Unit,
    onDismiss: () -> Unit
) {
    Dialog(onDismissRequest = onDismiss) {
        Surface(
            color = BigiSurface,
            shape = RoundedCornerShape(BigiSizes.RadiusMd),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, BigiBorderDark, RoundedCornerShape(BigiSizes.RadiusMd))
        ) {
            Column(
                verticalArrangement = Arrangement.spacedBy(BigiSpacing.md),
                modifier = Modifier.padding(BigiSpacing.lg)
            ) {
                Row(
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = "Employee Display Controls",
                        fontWeight = FontWeight.Black,
                        fontSize = 17.sp,
                        color = BigiTextPrimary
                    )
                    IconButton(
                        onClick = onDismiss,
                        modifier = Modifier.size(BigiSizes.TouchTargetMin)
                    ) {
                        Icon(Icons.Default.Close, contentDescription = "Close", tint = BigiTextSecondary)
                    }
                }

                Text(
                    text = "Manage register fullscreen display or close the Cashier application.",
                    fontSize = 13.sp,
                    color = BigiTextSecondary
                )

                Button(
                    onClick = onToggleFullscreen,
                    colors = ButtonDefaults.buttonColors(containerColor = BigiAccessibleOrange),
                    shape = RoundedCornerShape(BigiSizes.RadiusSm),
                    modifier = Modifier
                        .fillMaxWidth()
                        .defaultMinSize(minHeight = BigiSizes.ActionButtonHeight)
                ) {
                    Icon(
                        imageVector = if (isFullscreen) Icons.Default.FullscreenExit else Icons.Default.Fullscreen,
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(modifier = Modifier.width(BigiSpacing.sm))
                    Text(
                        text = if (isFullscreen) "Exit Fullscreen Mode" else "Enter Fullscreen Mode",
                        fontWeight = FontWeight.Bold,
                        color = Color.White,
                        fontSize = 14.sp
                    )
                }

                OutlinedButton(
                    onClick = onExitCashierApp,
                    border = BorderStroke(1.5.dp, BigiRed),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = BigiRed),
                    shape = RoundedCornerShape(BigiSizes.RadiusSm),
                    modifier = Modifier
                        .fillMaxWidth()
                        .defaultMinSize(minHeight = BigiSizes.SecondaryButtonHeight)
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.ExitToApp,
                        contentDescription = null,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(modifier = Modifier.width(BigiSpacing.sm))
                    Text(
                        text = "Exit Cashier Application",
                        fontWeight = FontWeight.Bold,
                        fontSize = 14.sp
                    )
                }
            }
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
        Row(modifier = modifier.fillMaxSize()) {
            Column(
                modifier = Modifier
                    .weight(0.56f)
                    .fillMaxHeight()
            ) {
                CategoryFilterBar(
                    categories = uiState.categories,
                    selectedCategory = uiState.selectedCategory,
                    onCategorySelected = { viewModel.selectCategory(it) },
                    searchQuery = uiState.searchQuery,
                    onSearchQueryChanged = { viewModel.updateSearchQuery(it) },
                    onOpenCustomItem = { viewModel.openCustomItemModal() },
                    customItemEnabled = !uiState.isPaid &&
                        uiState.paymentState != PaymentState.PAYMENT_PROCESSING &&
                        uiState.paymentLedger?.hasCompletedOrAuthorizedTenders != true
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
                isPixelConnected = uiState.isPixelConnected,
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
                onReconnectPixel = { viewModel.reconnectPixelTerminal() },
                onOpenCashTender = { viewModel.openCashTenderModal() },
                onOpenSplitPayment = { viewModel.openSplitPaymentModal() },
                onOpenSplitVoid = { viewModel.openSplitVoidPinModal() },
                onHoldOrder = { viewModel.holdOrder() },
                onClearCart = { viewModel.clearCart() },
                onApprovePromotion = { viewModel.approvePromotion() },
                onRejectPromotion = { viewModel.rejectPromotion() },
                onStartNewTicket = { viewModel.startNewTicket() },
                paymentLedger = uiState.paymentLedger,
                settledReceiptTenders = uiState.settledReceiptTenders,
                modifier = Modifier
                    .weight(0.44f)
                    .fillMaxHeight()
            )
        }
    } else {
        if (showPortraitCart) {
            Column(modifier = modifier.fillMaxSize()) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                        .background(BigiSurface)
                        .border(width = 1.dp, color = BigiBorder)
                        .clickable { showPortraitCart = false }
                        .padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.sm)
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                        contentDescription = "Back",
                        tint = BigiAccessibleOrange,
                        modifier = Modifier.size(20.dp)
                    )
                    Spacer(modifier = Modifier.width(BigiSpacing.sm))
                    Text(
                        text = "BACK TO CATALOG",
                        fontWeight = FontWeight.Bold,
                        fontSize = 14.sp,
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
                    isPixelConnected = uiState.isPixelConnected,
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
                    onReconnectPixel = { viewModel.reconnectPixelTerminal() },
                    onOpenCashTender = { viewModel.openCashTenderModal() },
                    onOpenSplitPayment = { viewModel.openSplitPaymentModal() },
                    onOpenSplitVoid = { viewModel.openSplitVoidPinModal() },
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
                    paymentLedger = uiState.paymentLedger,
                    settledReceiptTenders = uiState.settledReceiptTenders,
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
                    onSearchQueryChanged = { viewModel.updateSearchQuery(it) },
                    onOpenCustomItem = { viewModel.openCustomItemModal() },
                    customItemEnabled = !uiState.isPaid &&
                        uiState.paymentState != PaymentState.PAYMENT_PROCESSING &&
                        uiState.paymentLedger?.hasCompletedOrAuthorizedTenders != true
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
                        .defaultMinSize(minHeight = 56.dp)
                        .clickable { showPortraitCart = true }
                ) {
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = BigiSpacing.lg, vertical = BigiSpacing.md)
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.weight(1f).padding(end = BigiSpacing.sm)
                        ) {
                            Icon(
                                imageVector = Icons.Default.ShoppingCart,
                                contentDescription = null,
                                tint = Color.White,
                                modifier = Modifier.size(18.dp)
                            )
                            Spacer(modifier = Modifier.width(BigiSpacing.sm))
                            Text(
                                text = if (uiState.isPaid) "ORDER #${uiState.completedOrderId ?: ""} PAID" else "$totalItems ITEMS",
                                fontWeight = FontWeight.Bold,
                                fontSize = 13.sp,
                                color = Color.White,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }

                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                text = "$${"%.2f".format(uiState.financials.grandTotal)}",
                                fontWeight = FontWeight.Black,
                                fontSize = 16.sp,
                                color = Color.White,
                                maxLines = 1,
                                softWrap = false
                            )
                            Spacer(modifier = Modifier.width(BigiSpacing.sm))
                            Surface(
                                color = if (uiState.isPaid) Color.White else BigiAccessibleOrange,
                                shape = RoundedCornerShape(BigiSizes.RadiusSm)
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier.padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
                                ) {
                                    Text(
                                        text = if (uiState.isPaid) "RECEIPT" else "VIEW CART",
                                        fontWeight = FontWeight.Black,
                                        fontSize = 12.sp,
                                        color = if (uiState.isPaid) BigiGreen else Color.White,
                                        maxLines = 1,
                                        softWrap = false
                                    )
                                    Spacer(modifier = Modifier.width(BigiSpacing.xs))
                                    Icon(
                                        imageVector = Icons.AutoMirrored.Filled.ArrowForward,
                                        contentDescription = null,
                                        tint = if (uiState.isPaid) BigiGreen else Color.White,
                                        modifier = Modifier.size(15.dp)
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
