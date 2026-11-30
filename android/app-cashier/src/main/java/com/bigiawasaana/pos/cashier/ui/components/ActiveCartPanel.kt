package com.bigiawasaana.pos.cashier.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.automirrored.filled.CallSplit
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.bigiawasaana.pos.cashier.data.model.*
import com.bigiawasaana.pos.cashier.ui.theme.*
import com.bigiawasaana.pos.cashier.util.LocalMenuImageResolver
import com.bigiawasaana.pos.design.BigiSizes
import com.bigiawasaana.pos.design.BigiSpacing

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ActiveCartPanel(
    cartLines: List<CartLineItem>,
    orderType: OrderType,
    customerName: String,
    notes: String,
    financials: FinancialSnapshot,
    customerTipAmount: Double,
    customerTipPercent: String,
    customerEditRequested: Boolean = false,
    paymentState: PaymentState = PaymentState.UNPAID,
    lastPaymentError: String? = null,
    isPixelConnected: Boolean = true,
    pendingPromotion: PromotionRequest?,
    isPaid: Boolean,
    paidMethod: String?,
    completedOrderId: String?,
    isChargingOnPixel: Boolean,
    onOrderTypeChanged: (OrderType) -> Unit,
    onCustomerNameChanged: (String) -> Unit,
    onQuantityChanged: (String, Int) -> Unit,
    onEditLine: (String) -> Unit,
    onRemoveLine: (String) -> Unit,
    onChargeOnPixel: () -> Unit,
    onCancelPixelCheckout: () -> Unit = {},
    onReconcilePayment: () -> Unit = {},
    onReconnectPixel: () -> Unit = {},
    onOpenCashTender: () -> Unit,
    onOpenSplitPayment: () -> Unit = {},
    onOpenSplitVoid: () -> Unit = {},
    onHoldOrder: () -> Unit,
    onClearCart: () -> Unit,
    onApprovePromotion: () -> Unit,
    onRejectPromotion: () -> Unit,
    onStartNewTicket: () -> Unit,
    paymentLedger: PaymentLedgerState? = null,
    settledReceiptTenders: List<SplitTenderRecord> = emptyList(),
    modifier: Modifier = Modifier
) {
    var orderTypeExpanded by remember { mutableStateOf(false) }
    val hasPartialTenders = paymentLedger?.hasCompletedOrAuthorizedTenders == true
    val lockEdits = isPaid || paymentState == PaymentState.PAYMENT_PROCESSING || hasPartialTenders
    val isCompactHeight = LocalConfiguration.current.screenHeightDp < 520
    val totalItems = cartLines.sumOf { it.quantity }

    Surface(
        color = BigiSurface,
        modifier = modifier
            .fillMaxHeight()
            .border(width = 1.dp, color = BigiBorder)
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // UNIFIED TOP BAR: Compact Single-Row Header (Order Type, Guest Name, Items Count, Hold, Clear)
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .background(BigiLightGray)
                    .border(width = 1.dp, color = BigiBorder)
                    .padding(horizontal = 8.dp, vertical = 4.dp)
            ) {
                // 1. Order Type Dropdown
                Box(modifier = Modifier.width(if (isCompactHeight) 92.dp else 114.dp)) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(36.dp)
                            .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                            .background(BigiSurface)
                            .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                            .clickable(enabled = !lockEdits) { orderTypeExpanded = true }
                            .padding(horizontal = 6.dp, vertical = 2.dp),
                        contentAlignment = Alignment.CenterStart
                    ) {
                        Row(
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                text = orderType.label,
                                fontWeight = FontWeight.Bold,
                                fontSize = 11.5.sp,
                                color = BigiTextPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f)
                            )
                            Icon(
                                imageVector = Icons.Default.ArrowDropDown,
                                contentDescription = "Order Type",
                                tint = BigiTextSecondary,
                                modifier = Modifier.size(16.dp)
                            )
                        }
                    }

                    DropdownMenu(
                        expanded = orderTypeExpanded,
                        onDismissRequest = { orderTypeExpanded = false },
                        modifier = Modifier.background(BigiSurface)
                    ) {
                        OrderType.entries.forEach { type ->
                            val isSelectedType = type == orderType
                            DropdownMenuItem(
                                text = {
                                    Text(
                                        text = type.label,
                                        fontWeight = if (isSelectedType) FontWeight.Bold else FontWeight.Normal,
                                        color = if (isSelectedType) BigiAccessibleOrange else BigiTextPrimary,
                                        fontSize = 13.sp
                                    )
                                },
                                onClick = {
                                    onOrderTypeChanged(type)
                                    orderTypeExpanded = false
                                }
                            )
                        }
                    }
                }

                // 2. Guest Name Text Field
                Box(
                    contentAlignment = Alignment.CenterStart,
                    modifier = Modifier
                        .weight(1f)
                        .height(36.dp)
                        .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                        .background(BigiSurface)
                        .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                        .padding(horizontal = 8.dp, vertical = 2.dp)
                ) {
                    if (customerName.isEmpty()) {
                        Text("Guest Name", fontSize = 11.5.sp, color = BigiTextSecondary, maxLines = 1)
                    }
                    BasicTextField(
                        value = customerName,
                        onValueChange = { if (!lockEdits) onCustomerNameChanged(it) },
                        enabled = !lockEdits,
                        singleLine = true,
                        cursorBrush = SolidColor(BigiOrange),
                        textStyle = TextStyle(
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            color = BigiTextPrimary
                        ),
                        modifier = Modifier.fillMaxWidth()
                    )
                }

                // 3. Items Count Badge
                Text(
                    text = "$totalItems item${if (totalItems == 1) "" else "s"}",
                    fontWeight = FontWeight.Bold,
                    fontSize = 12.sp,
                    color = BigiTextSecondary,
                    maxLines = 1
                )

                // 4. Quick Hold & Clear Actions
                if (!lockEdits && cartLines.isNotEmpty()) {
                    OutlinedButton(
                        onClick = onHoldOrder,
                        border = BorderStroke(1.dp, BigiBorder),
                        shape = RoundedCornerShape(BigiSizes.RadiusSm),
                        colors = ButtonDefaults.outlinedButtonColors(
                            containerColor = BigiSurface,
                            contentColor = BigiTextPrimary
                        ),
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                        modifier = Modifier.height(36.dp)
                    ) {
                        Text("Hold", fontWeight = FontWeight.Bold, fontSize = 11.5.sp)
                    }

                    OutlinedButton(
                        onClick = onClearCart,
                        border = BorderStroke(1.dp, BigiRed),
                        shape = RoundedCornerShape(BigiSizes.RadiusSm),
                        colors = ButtonDefaults.outlinedButtonColors(
                            containerColor = BigiSurface,
                            contentColor = BigiRed
                        ),
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                        modifier = Modifier.height(36.dp)
                    ) {
                        Text("Clear", fontWeight = FontWeight.Bold, fontSize = 11.5.sp)
                    }
                }
            }

            // COMPACT STATUS BANNERS (Slim, maximum vertical room for cart items)
            if (customerEditRequested && !isPaid) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiAccessibleOrange)
                        .padding(horizontal = 8.dp, vertical = 3.dp)
                ) {
                    Icon(Icons.Default.Edit, contentDescription = null, tint = Color.White, modifier = Modifier.size(14.dp))
                    Spacer(modifier = Modifier.width(4.dp))
                    Text(
                        text = "Customer requested edit on Pixel 8a",
                        color = Color.White,
                        fontWeight = FontWeight.Bold,
                        fontSize = 11.5.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            if (!isPixelConnected && !isPaid && !isCompactHeight) {
                Row(
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiSurface)
                        .border(width = 1.dp, color = BigiRed)
                        .padding(horizontal = 8.dp, vertical = 3.dp)
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                        Box(
                            modifier = Modifier
                                .size(6.dp)
                                .clip(RoundedCornerShape(3.dp))
                                .background(BigiRed)
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        Text(
                            text = "Customer Pixel offline",
                            color = BigiRed,
                            fontWeight = FontWeight.Bold,
                            fontSize = 11.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    Text(
                        text = "Reconnect",
                        color = BigiAccessibleOrange,
                        fontWeight = FontWeight.Bold,
                        fontSize = 11.sp,
                        modifier = Modifier.clickable { onReconnectPixel() }
                    )
                }
            }

            if (paymentState == PaymentState.FAILED && !lastPaymentError.isNullOrBlank()) {
                Row(
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiSurface)
                        .border(width = 1.5.dp, color = BigiRed)
                        .padding(horizontal = 8.dp, vertical = 3.dp)
                ) {
                    Text(
                        text = lastPaymentError,
                        color = BigiRed,
                        fontWeight = FontWeight.Bold,
                        fontSize = 11.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                    Text(
                        text = "Check Payment",
                        color = BigiAccessibleOrange,
                        fontWeight = FontWeight.Bold,
                        fontSize = 11.sp,
                        modifier = Modifier.clickable { onReconcilePayment() }
                    )
                }
            }

            // MIDDLE: PROMINENT CURRENT ORDER LIST (Guaranteed 220dp+ vertical space)
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
            ) {
                if (cartLines.isEmpty()) {
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(BigiSpacing.md)
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Icon(
                                imageVector = Icons.Default.ShoppingCart,
                                contentDescription = null,
                                tint = BigiAccessibleOrange,
                                modifier = Modifier.size(38.dp)
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = "Current Ticket is Empty",
                                color = BigiTextPrimary,
                                fontWeight = FontWeight.Bold,
                                fontSize = 14.5.sp
                            )
                            Text(
                                text = "Tap any dish in the catalog to add it",
                                color = BigiTextSecondary,
                                fontSize = 12.sp
                            )
                        }
                    }
                } else {
                    LazyColumn(
                        modifier = Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(horizontal = 6.dp, vertical = 4.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        items(
                            items = cartLines,
                            key = { it.lineId }
                        ) { line ->
                            CartLineItemRow(
                                line = line,
                                enabled = !lockEdits,
                                onQuantityChanged = { delta -> onQuantityChanged(line.lineId, delta) },
                                onRemove = { onRemoveLine(line.lineId) },
                                onEdit = { onEditLine(line.lineId) }
                            )
                        }
                    }
                }
            }

            // BOTTOM DOCK: Accessible Financial Summary + Unified 48dp Payment Actions
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(BigiSurface)
                    .border(width = 1.dp, color = BigiBorder)
                    .padding(horizontal = 8.dp, vertical = 4.dp)
            ) {
                if (!isPaid && pendingPromotion != null && pendingPromotion.status == "PENDING_APPROVAL") {
                    PromotionApprovalBanner(
                        promotion = pendingPromotion,
                        onApprove = onApprovePromotion,
                        onReject = onRejectPromotion,
                        modifier = Modifier.padding(bottom = 4.dp)
                    )
                }

                // TIER 1: Accessible Financial Summary
                if (isCompactHeight) {
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 4.dp, vertical = 2.dp)
                    ) {
                        Column(modifier = Modifier.weight(1f).padding(end = 4.dp)) {
                            Text(
                                text = "Sub $${"%.2f".format(financials.baseSubtotal)} • Tax $${"%.2f".format(financials.salesTax)}",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = BigiTextSecondary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            val tipAndDisc = buildList {
                                if (financials.discountAmount > 0.0) add("Disc -$${"%.2f".format(financials.discountAmount)}")
                                if (customerTipAmount > 0.0 || isChargingOnPixel || paymentState == PaymentState.WAITING_FOR_CUSTOMER) {
                                    add("Tip $${"%.2f".format(customerTipAmount)}")
                                }
                            }
                            if (tipAndDisc.isNotEmpty()) {
                                Text(
                                    text = tipAndDisc.joinToString(" • "),
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = if (customerTipAmount > 0.0) BigiAccessibleOrange else BigiGreen,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }

                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                text = if (isPaid) "PAID " else "TOTAL ",
                                fontWeight = FontWeight.Black,
                                fontSize = 13.5.sp,
                                color = BigiTextPrimary,
                                maxLines = 1,
                                softWrap = false
                            )
                            Text(
                                text = "$${"%.2f".format(financials.grandTotal)}",
                                fontWeight = FontWeight.Black,
                                fontSize = 20.sp,
                                color = if (isPaid) BigiGreen else BigiAccessibleOrange,
                                maxLines = 1,
                                softWrap = false
                            )
                        }
                    }
                } else {
                    Column(
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(bottom = 4.dp)
                    ) {
                        FinancialRow("Subtotal", financials.baseSubtotal)
                        if (financials.discountAmount > 0.0) {
                            FinancialRow("Discount", -financials.discountAmount, textColor = BigiGreen)
                        }
                        FinancialRow("Sales Tax (10.25%)", financials.salesTax)
                        if (customerTipAmount > 0.0 || isChargingOnPixel || paymentState == PaymentState.WAITING_FOR_CUSTOMER) {
                            val tipSuffix = if (customerTipPercent.isNotBlank() &&
                                customerTipPercent != "no_tip" &&
                                customerTipPercent != "tip_not_selected"
                            ) {
                                " ($customerTipPercent)"
                            } else ""
                            FinancialRow(
                                label = "Customer Tip$tipSuffix",
                                amount = customerTipAmount,
                                textColor = if (customerTipAmount > 0.0) BigiAccessibleOrange else BigiTextSecondary
                            )
                        }
                        HorizontalDivider(color = BigiBorder, modifier = Modifier.padding(vertical = 2.dp))
                        Row(
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                text = if (isPaid) "TOTAL PAID" else "TOTAL",
                                fontWeight = FontWeight.Black,
                                fontSize = 15.sp,
                                color = BigiTextPrimary
                            )
                            Text(
                                text = "$${"%.2f".format(financials.grandTotal)}",
                                fontWeight = FontWeight.Black,
                                fontSize = 22.sp,
                                color = if (isPaid) BigiGreen else BigiAccessibleOrange,
                                maxLines = 1,
                                softWrap = false
                            )
                        }
                    }
                }

                // TIER 2: Payment Status & Action Buttons
                if (isPaid) {
                    PaidSuccessCard(
                        paidMethod = paidMethod ?: "Approved",
                        grandTotal = financials.grandTotal,
                        orderId = completedOrderId,
                        tenders = settledReceiptTenders,
                        onStartNewTicket = onStartNewTicket
                    )
                } else {
                    if (hasPartialTenders && paymentLedger != null) {
                        val paidAndAuthorized = paymentLedger.collectedCashCents +
                            paymentLedger.authorizedCardPrincipalCents +
                            paymentLedger.capturedCardPrincipalCents +
                            paymentLedger.collectedTipSoFarCents
                        val remainingDue = paymentLedger.remainingBalanceCents.coerceAtLeast(0L)
                        Column(
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(bottom = 4.dp)
                                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                .background(BigiSurface)
                                .border(width = 1.5.dp, color = BigiAccessibleOrange, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                                .padding(6.dp)
                        ) {
                            Row(
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(
                                    text = "SPLIT ACTIVE • CART LOCKED",
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Black,
                                    color = BigiAccessibleOrange
                                )
                                Text(
                                    text = "Paid: $${"%.2f".format(paidAndAuthorized / 100.0)} • Remaining: $${"%.2f".format(remainingDue / 100.0)}",
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = BigiTextPrimary
                                )
                            }
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Button(
                                    onClick = onOpenSplitPayment,
                                    colors = ButtonDefaults.buttonColors(containerColor = BigiAccessibleOrange),
                                    shape = RoundedCornerShape(BigiSizes.RadiusSm),
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                                    modifier = Modifier.weight(1.4f).height(42.dp)
                                ) {
                                    Text(
                                        text = "Resume Split ($${"%.2f".format(remainingDue / 100.0)})",
                                        fontWeight = FontWeight.Black,
                                        fontSize = 12.sp,
                                        color = Color.White,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                                OutlinedButton(
                                    onClick = onOpenSplitVoid,
                                    shape = RoundedCornerShape(BigiSizes.RadiusSm),
                                    border = BorderStroke(1.dp, BigiRed),
                                    colors = ButtonDefaults.outlinedButtonColors(contentColor = BigiRed),
                                    contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
                                    modifier = Modifier.weight(0.9f).height(42.dp)
                                ) {
                                    Text("Void/Refund", fontWeight = FontWeight.Bold, fontSize = 11.5.sp, maxLines = 1)
                                }
                            }
                        }
                    }

                    if (isChargingOnPixel || paymentState == PaymentState.PAYMENT_PROCESSING || paymentState == PaymentState.RECONCILING) {
                        Row(
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(bottom = 4.dp)
                                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                .background(BigiSurface)
                                .border(width = 1.5.dp, color = BigiAccessibleOrange, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                                .padding(horizontal = 8.dp, vertical = 3.dp)
                        ) {
                            Text(
                                text = paymentState.label,
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.Bold,
                                color = BigiAccessibleOrange,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f)
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                if (paymentState != PaymentState.PAYMENT_PROCESSING) {
                                    TextButton(
                                        onClick = onCancelPixelCheckout,
                                        contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
                                        modifier = Modifier.height(32.dp)
                                    ) {
                                        Text("Cancel", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = BigiRed)
                                    }
                                }
                                TextButton(
                                    onClick = onReconcilePayment,
                                    contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
                                    modifier = Modifier.height(32.dp)
                                ) {
                                    Text("Check Payment", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = BigiCharcoal, maxLines = 1)
                                }
                            }
                        }
                    }

                    // UNIFIED SINGLE-ROW PAYMENT ACTIONS: [Charge Pixel ➔] | [Cash] | [Split]
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 2.dp)
                    ) {
                        val chargeEnabled = cartLines.isNotEmpty() &&
                            !isChargingOnPixel &&
                            paymentState != PaymentState.PAYMENT_PROCESSING &&
                            !hasPartialTenders
                        Button(
                            onClick = onChargeOnPixel,
                            enabled = chargeEnabled,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = BigiAccessibleOrange,
                                contentColor = Color.White,
                                disabledContainerColor = BigiDisabledBg,
                                disabledContentColor = BigiDisabledText
                            ),
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                            modifier = Modifier
                                .weight(1.35f)
                                .height(BigiSizes.SecondaryButtonHeight)
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(
                                    imageVector = Icons.Default.Smartphone,
                                    contentDescription = null,
                                    modifier = Modifier.size(16.dp)
                                )
                                Spacer(modifier = Modifier.width(4.dp))
                                Text(
                                    text = if (isChargingOnPixel && cartLines.isNotEmpty()) "Waiting..." else "Charge Pixel",
                                    fontWeight = FontWeight.Black,
                                    fontSize = 13.sp,
                                    maxLines = 1,
                                    softWrap = false
                                )
                                if (!isChargingOnPixel) {
                                    Spacer(modifier = Modifier.width(3.dp))
                                    Icon(
                                        imageVector = Icons.AutoMirrored.Filled.ArrowForward,
                                        contentDescription = null,
                                        modifier = Modifier.size(14.dp)
                                    )
                                }
                            }
                        }

                        val cashEnabled = cartLines.isNotEmpty() &&
                            paymentState != PaymentState.PAYMENT_PROCESSING &&
                            !hasPartialTenders
                        Button(
                            onClick = onOpenCashTender,
                            enabled = cashEnabled,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = BigiCharcoal,
                                contentColor = Color.White,
                                disabledContainerColor = BigiDisabledBg,
                                disabledContentColor = BigiDisabledText
                            ),
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                            modifier = Modifier
                                .weight(1.0f)
                                .height(BigiSizes.SecondaryButtonHeight)
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(
                                    imageVector = Icons.Default.Payments,
                                    contentDescription = null,
                                    modifier = Modifier.size(16.dp)
                                )
                                Spacer(modifier = Modifier.width(4.dp))
                                Text(
                                    text = "Cash",
                                    fontWeight = FontWeight.Black,
                                    fontSize = 13.sp,
                                    maxLines = 1,
                                    softWrap = false
                                )
                            }
                        }

                        val splitEnabled = cartLines.isNotEmpty() &&
                            paymentState != PaymentState.PAYMENT_PROCESSING &&
                            !hasPartialTenders
                        OutlinedButton(
                            onClick = onOpenSplitPayment,
                            enabled = splitEnabled,
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            border = BorderStroke(
                                1.5.dp,
                                if (splitEnabled) BigiBorderDark else BigiBorder
                            ),
                            colors = ButtonDefaults.outlinedButtonColors(
                                containerColor = BigiSurface,
                                contentColor = BigiTextPrimary,
                                disabledContentColor = BigiDisabledText
                            ),
                            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
                            modifier = Modifier
                                .weight(0.95f)
                                .height(BigiSizes.SecondaryButtonHeight)
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.Center
                            ) {
                                Icon(
                                    imageVector = Icons.AutoMirrored.Filled.CallSplit,
                                    contentDescription = null,
                                    modifier = Modifier.size(15.dp)
                                )
                                Spacer(modifier = Modifier.width(3.dp))
                                Text(
                                    text = "Split",
                                    fontWeight = FontWeight.Black,
                                    fontSize = 12.5.sp,
                                    maxLines = 1,
                                    softWrap = false
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CartLineItemRow(
    line: CartLineItem,
    enabled: Boolean = true,
    onQuantityChanged: (Int) -> Unit,
    onRemove: () -> Unit,
    onEdit: () -> Unit,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val variantMods = line.modifiers.filter { it.isVariant }
    val addonMods = line.modifiers.filter { !it.isVariant }

    Surface(
        color = BigiSurface,
        shape = RoundedCornerShape(BigiSizes.RadiusSm),
        modifier = modifier
            .fillMaxWidth()
            .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusSm))
            .clickable(enabled = enabled && !line.isPromotionalReward && !line.isCustomItem, onClick = onEdit)
            .padding(horizontal = 8.dp, vertical = 4.dp)
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            // Top Row: Thumbnail + Item Name & Unit Price + Edit & Delete Buttons
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth()
            ) {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .size(40.dp)
                        .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                        .background(BigiLightGray)
                        .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                ) {
                    Icon(
                        imageVector = Icons.Default.Fastfood,
                        contentDescription = null,
                        tint = BigiTextSecondary,
                        modifier = Modifier.size(18.dp)
                    )
                    val imageUri = LocalMenuImageResolver.resolve(line.img, line.name)
                    AsyncImage(
                        model = ImageRequest.Builder(context)
                            .data(imageUri)
                            .crossfade(false)
                            .build(),
                        contentDescription = line.name,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize()
                    )
                }

                Spacer(modifier = Modifier.width(8.dp))

                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = line.name,
                        fontWeight = FontWeight.Bold,
                        fontSize = 14.sp,
                        color = BigiTextPrimary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        lineHeight = 18.sp
                    )
                    Text(
                        text = if (line.isPromotionalReward) "FREE PROMO" else "$${"%.2f".format(line.unitPrice)} each",
                        fontSize = 12.sp,
                        fontWeight = if (line.isPromotionalReward) FontWeight.Bold else FontWeight.Medium,
                        color = if (line.isPromotionalReward) BigiGreen else BigiTextSecondary,
                        maxLines = 1
                    )
                    if (line.isCustomItem || !line.taxable) {
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                            modifier = Modifier.padding(top = 2.dp)
                        ) {
                            if (line.isCustomItem) {
                                Box(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                        .background(BigiCharcoal)
                                        .padding(horizontal = 5.dp, vertical = 1.dp)
                                ) {
                                    Text("CUSTOM", fontSize = 9.sp, fontWeight = FontWeight.Black, color = Color.White)
                                }
                            }
                            if (!line.taxable) {
                                Box(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                        .background(BigiLightGray)
                                        .border(1.dp, BigiBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                                        .padding(horizontal = 5.dp, vertical = 1.dp)
                                ) {
                                    Text("0% TAX-EXEMPT", fontSize = 9.sp, fontWeight = FontWeight.Bold, color = BigiTextSecondary)
                                }
                            }
                        }
                    }
                }

                if (enabled && !line.isPromotionalReward && !line.isCustomItem) {
                    IconButton(
                        onClick = onEdit,
                        modifier = Modifier.size(36.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Edit,
                            contentDescription = "Edit item",
                            tint = BigiAccessibleOrange,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }

                IconButton(
                    onClick = onRemove,
                    enabled = enabled,
                    modifier = Modifier.size(36.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.DeleteOutline,
                        contentDescription = "Remove item",
                        tint = BigiRed,
                        modifier = Modifier.size(18.dp)
                    )
                }
            }

            // Middle Row: Selected Variant & Modifier Summary
            if (variantMods.isNotEmpty() || addonMods.isNotEmpty() || line.notes.isNotBlank()) {
                Column(
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 48.dp)
                ) {
                    if (variantMods.isNotEmpty()) {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                            verticalArrangement = Arrangement.spacedBy(2.dp)
                        ) {
                            variantMods.forEach { mod ->
                                val label = if (mod.priceMode == "replacement" && mod.price > 0) {
                                    "${mod.name} ($${"%.2f".format(mod.price)})"
                                } else if (mod.price > 0) {
                                    "${mod.name} (+$${"%.2f".format(mod.price)})"
                                } else mod.name

                                Box(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                        .background(BigiCharcoal)
                                        .padding(horizontal = 5.dp, vertical = 1.dp)
                                ) {
                                    Text(
                                        text = label,
                                        fontSize = 10.5.sp,
                                        color = Color.White,
                                        fontWeight = FontWeight.Bold
                                    )
                                }
                            }
                        }
                    }

                    if (addonMods.isNotEmpty()) {
                        val summary = addonMods.joinToString(", ") { mod ->
                            if (mod.price > 0) "${mod.name} (+$${"%.2f".format(mod.price)})" else mod.name
                        }
                        Text(
                            text = "Mods: $summary",
                            fontSize = 11.5.sp,
                            color = BigiTextSecondary,
                            fontWeight = FontWeight.Medium,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                    }

                    if (line.notes.isNotBlank()) {
                        Text(
                            text = "Note: ${line.notes}",
                            fontSize = 11.5.sp,
                            color = BigiAccessibleOrange,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }

            // Bottom Line: Accessible Stepper [-] [qty] [+] + Non-truncated Line Total
            Row(
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                        .background(BigiLightGray)
                        .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                ) {
                    IconButton(
                        onClick = { onQuantityChanged(-1) },
                        enabled = enabled,
                        modifier = Modifier.size(34.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Remove,
                            contentDescription = "Decrease quantity",
                            tint = BigiTextPrimary,
                            modifier = Modifier.size(16.dp)
                        )
                    }
                    Text(
                        text = "${line.quantity}",
                        fontWeight = FontWeight.Black,
                        fontSize = 15.sp,
                        color = BigiTextPrimary,
                        modifier = Modifier.padding(horizontal = 8.dp)
                    )
                    IconButton(
                        onClick = { onQuantityChanged(1) },
                        enabled = enabled && !line.isPromotionalReward,
                        modifier = Modifier.size(34.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Add,
                            contentDescription = "Increase quantity",
                            tint = BigiTextPrimary,
                            modifier = Modifier.size(16.dp)
                        )
                    }
                }

                Text(
                    text = "$${"%.2f".format(line.lineTotal)}",
                    fontWeight = FontWeight.Black,
                    fontSize = 16.5.sp,
                    color = BigiTextPrimary,
                    maxLines = 1,
                    softWrap = false
                )
            }
        }
    }
}

@Composable
private fun FinancialRow(
    label: String,
    amount: Double,
    textColor: Color = BigiTextSecondary
) {
    Row(
        horizontalArrangement = Arrangement.SpaceBetween,
        modifier = Modifier.fillMaxWidth()
    ) {
        Text(
            text = label,
            fontSize = 12.5.sp,
            color = textColor,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f).padding(end = BigiSpacing.sm)
        )
        Text(
            text = if (amount < 0) "-$${"%.2f".format(-amount)}" else "$${"%.2f".format(amount)}",
            fontSize = 12.5.sp,
            fontWeight = FontWeight.Bold,
            color = textColor,
            maxLines = 1,
            softWrap = false
        )
    }
}
