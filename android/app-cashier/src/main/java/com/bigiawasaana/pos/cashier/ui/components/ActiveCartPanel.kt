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

    Surface(
        color = BigiSurface,
        modifier = modifier
            .fillMaxHeight()
            .border(width = 1.dp, color = BigiBorder)
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // TOP BAR: Order Type Dropdown + Compact Flat Guest Name Box
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                modifier = Modifier
                    .fillMaxWidth()
                    .background(BigiLightGray)
                    .border(width = 1.dp, color = BigiBorder)
                    .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
            ) {
                Box(modifier = Modifier.width(if (isCompactHeight) 114.dp else 132.dp)) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .defaultMinSize(minHeight = 40.dp)
                            .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                            .background(BigiSurface)
                            .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                            .clickable(enabled = !lockEdits) { orderTypeExpanded = true }
                            .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs),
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
                                fontSize = 12.sp,
                                color = BigiTextPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f)
                            )
                            Icon(
                                imageVector = Icons.Default.ArrowDropDown,
                                contentDescription = "Select Order Type",
                                tint = BigiTextSecondary,
                                modifier = Modifier.size(18.dp)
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

                Box(
                    contentAlignment = Alignment.CenterStart,
                    modifier = Modifier
                        .weight(1f)
                        .defaultMinSize(minHeight = 40.dp)
                        .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                        .background(BigiSurface)
                        .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                        .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
                ) {
                    if (customerName.isEmpty()) {
                        Text("Guest Name", fontSize = 12.sp, color = BigiTextSecondary, maxLines = 1)
                    }
                    BasicTextField(
                        value = customerName,
                        onValueChange = { if (!lockEdits) onCustomerNameChanged(it) },
                        enabled = !lockEdits,
                        singleLine = true,
                        cursorBrush = SolidColor(BigiOrange),
                        textStyle = TextStyle(
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.Medium,
                            color = BigiTextPrimary
                        ),
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            }

            // Customer Edit Request Alert / Payment Error Banners (Opaque solid white + thick border, no pastel fills)
            if (customerEditRequested && !isPaid) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiAccessibleOrange)
                        .padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.xs)
                ) {
                    Icon(
                        imageVector = Icons.Default.Edit,
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(modifier = Modifier.width(BigiSpacing.xs))
                    Text(
                        text = "Customer requested an edit on Pixel 8a",
                        color = Color.White,
                        fontWeight = FontWeight.Bold,
                        fontSize = 12.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            if (!isPixelConnected && !isPaid) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiSurface)
                        .border(width = 1.5.dp, color = BigiRed)
                        .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
                ) {
                    Text(
                        text = "Customer terminal offline. Reconnecting...",
                        color = BigiRed,
                        fontWeight = FontWeight.Bold,
                        fontSize = 11.5.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                    OutlinedButton(
                        onClick = onReconnectPixel,
                        border = BorderStroke(1.dp, BigiAccessibleOrange),
                        shape = RoundedCornerShape(BigiSizes.RadiusSm),
                        contentPadding = PaddingValues(horizontal = BigiSpacing.sm, vertical = 0.dp),
                        modifier = Modifier.defaultMinSize(minHeight = 36.dp)
                    ) {
                        Text("Reconnect", fontWeight = FontWeight.Bold, fontSize = 11.5.sp, color = BigiAccessibleOrange, maxLines = 1, softWrap = false)
                    }
                }
            }

            if (paymentState == PaymentState.FAILED && !lastPaymentError.isNullOrBlank()) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiSurface)
                        .border(width = 2.dp, color = BigiRed)
                        .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
                ) {
                    Text(
                        text = lastPaymentError,
                        color = BigiRed,
                        fontWeight = FontWeight.Bold,
                        fontSize = 11.5.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                    OutlinedButton(
                        onClick = onReconcilePayment,
                        border = BorderStroke(1.dp, BigiAccessibleOrange),
                        shape = RoundedCornerShape(BigiSizes.RadiusSm),
                        contentPadding = PaddingValues(horizontal = BigiSpacing.sm, vertical = 0.dp),
                        modifier = Modifier.defaultMinSize(minHeight = 36.dp)
                    ) {
                        Text("Check Payment", fontWeight = FontWeight.Bold, fontSize = 11.5.sp, color = BigiAccessibleOrange, maxLines = 1, softWrap = false)
                    }
                }
            }

            // MIDDLE: Independently Scrollable Current Order List
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
            ) {
                if (cartLines.isEmpty()) {
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier.fillMaxSize().padding(BigiSpacing.lg)
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Icon(
                                imageVector = Icons.Default.ShoppingCart,
                                contentDescription = null,
                                tint = BigiOrange,
                                modifier = Modifier.size(44.dp)
                            )
                            Spacer(modifier = Modifier.height(BigiSpacing.sm))
                            Text(
                                text = "Ticket is empty",
                                color = BigiTextPrimary,
                                fontWeight = FontWeight.Black,
                                fontSize = 15.sp
                            )
                            Spacer(modifier = Modifier.height(BigiSpacing.xs))
                            Text(
                                text = "Tap any dish to add it to this order",
                                color = BigiTextSecondary,
                                fontSize = 12.5.sp
                            )
                        }
                    }
                } else {
                    Column(modifier = Modifier.fillMaxSize()) {
                        Row(
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(BigiLightGray)
                                .border(width = 1.dp, color = BigiBorder)
                                .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
                        ) {
                            Text(
                                text = "CURRENT ORDER (${cartLines.sumOf { it.quantity }})",
                                fontWeight = FontWeight.Black,
                                fontSize = 11.5.sp,
                                color = BigiTextPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f)
                            )
                            if (!lockEdits) {
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    OutlinedButton(
                                        onClick = onHoldOrder,
                                        border = BorderStroke(1.dp, BigiBorder),
                                        shape = RoundedCornerShape(BigiSizes.RadiusSm),
                                        colors = ButtonDefaults.outlinedButtonColors(
                                            containerColor = BigiSurface,
                                            contentColor = BigiTextPrimary
                                        ),
                                        contentPadding = PaddingValues(horizontal = BigiSpacing.sm, vertical = 0.dp),
                                        modifier = Modifier.defaultMinSize(minHeight = 36.dp)
                                    ) {
                                        Text("HOLD", fontWeight = FontWeight.Bold, fontSize = 11.5.sp)
                                    }
                                    OutlinedButton(
                                        onClick = onClearCart,
                                        border = BorderStroke(1.dp, BigiRed),
                                        shape = RoundedCornerShape(BigiSizes.RadiusSm),
                                        colors = ButtonDefaults.outlinedButtonColors(
                                            containerColor = BigiSurface,
                                            contentColor = BigiRed
                                        ),
                                        contentPadding = PaddingValues(horizontal = BigiSpacing.sm, vertical = 0.dp),
                                        modifier = Modifier.defaultMinSize(minHeight = 36.dp)
                                    ) {
                                        Text("CLEAR", fontWeight = FontWeight.Bold, fontSize = 11.5.sp)
                                    }
                                }
                            }
                        }

                        LazyColumn(
                            modifier = Modifier.fillMaxSize(),
                            contentPadding = PaddingValues(BigiSpacing.sm),
                            verticalArrangement = Arrangement.spacedBy(BigiSpacing.sm)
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
            }

            // BOTTOM SECTION: Permanently Visible Financial Summary + Payment Actions
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(BigiSurface)
                    .border(width = 1.dp, color = BigiBorder)
                    .padding(horizontal = BigiSpacing.md, vertical = if (isCompactHeight) BigiSpacing.xs else BigiSpacing.sm)
            ) {
                if (!isPaid && pendingPromotion != null && pendingPromotion.status == "PENDING_APPROVAL") {
                    PromotionApprovalBanner(
                        promotion = pendingPromotion,
                        onApprove = onApprovePromotion,
                        onReject = onRejectPromotion,
                        modifier = Modifier.padding(bottom = BigiSpacing.xs)
                    )
                }

                if (isCompactHeight) {
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(bottom = BigiSpacing.xs)
                    ) {
                        Column(modifier = Modifier.weight(1f).padding(end = BigiSpacing.sm)) {
                            Text(
                                text = "Sub $${"%.2f".format(financials.baseSubtotal)} • Tax $${"%.2f".format(financials.salesTax)}",
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.Medium,
                                color = BigiTextSecondary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            val tipAndDiscParts = buildList {
                                if (financials.discountAmount > 0.0) add("Disc -$${"%.2f".format(financials.discountAmount)}")
                                if (customerTipAmount > 0.0 || isChargingOnPixel || paymentState == PaymentState.WAITING_FOR_CUSTOMER) {
                                    add("Tip $${"%.2f".format(customerTipAmount)}")
                                }
                            }
                            if (tipAndDiscParts.isNotEmpty()) {
                                Text(
                                    text = tipAndDiscParts.joinToString(" • "),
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
                                fontSize = 13.sp,
                                color = BigiTextPrimary,
                                maxLines = 1,
                                softWrap = false
                            )
                            Text(
                                text = "$${"%.2f".format(financials.grandTotal)}",
                                fontWeight = FontWeight.Black,
                                fontSize = 19.sp,
                                color = if (isPaid) BigiGreen else BigiAccessibleOrange,
                                maxLines = 1,
                                softWrap = false
                            )
                        }
                    }
                } else {
                    Column(
                        verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(bottom = BigiSpacing.sm)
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
                            verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(bottom = BigiSpacing.xs)
                                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                .background(BigiSurface)
                                .border(width = 2.dp, color = BigiAccessibleOrange, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                                .padding(BigiSpacing.sm)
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
                                    text = "${paymentLedger.tenders.count { it.status == "CAPTURED" || it.status == "AUTHORIZED" }} tender(s)",
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = BigiTextSecondary
                                )
                            }
                            Row(
                                horizontalArrangement = Arrangement.SpaceBetween,
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(
                                    text = "Paid: $${"%.2f".format(paidAndAuthorized / 100.0)}",
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = BigiGreen
                                )
                                Text(
                                    text = "Remaining: $${"%.2f".format(remainingDue / 100.0)}",
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Black,
                                    color = BigiTextPrimary
                                )
                            }
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Button(
                                    onClick = onOpenSplitPayment,
                                    colors = ButtonDefaults.buttonColors(containerColor = BigiAccessibleOrange),
                                    shape = RoundedCornerShape(BigiSizes.RadiusSm),
                                    modifier = Modifier
                                        .weight(1.4f)
                                        .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                                ) {
                                    Text(
                                        text = "Resume Split ($${"%.2f".format(remainingDue / 100.0)})",
                                        fontWeight = FontWeight.Black,
                                        fontSize = 12.5.sp,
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
                                    modifier = Modifier
                                        .weight(0.9f)
                                        .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                                ) {
                                    Text(
                                        text = "Void/Refund",
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 11.5.sp,
                                        maxLines = 1,
                                        softWrap = false
                                    )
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
                                .padding(bottom = BigiSpacing.xs)
                                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                .background(BigiSurface)
                                .border(width = 2.dp, color = BigiAccessibleOrange, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                                .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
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
                            Row(horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs)) {
                                if (paymentState != PaymentState.PAYMENT_PROCESSING) {
                                    TextButton(
                                        onClick = onCancelPixelCheckout,
                                        contentPadding = PaddingValues(horizontal = BigiSpacing.sm, vertical = 2.dp),
                                        modifier = Modifier.defaultMinSize(minHeight = 36.dp)
                                    ) {
                                        Text("Cancel", fontSize = 11.5.sp, fontWeight = FontWeight.Bold, color = BigiRed)
                                    }
                                }
                                TextButton(
                                    onClick = onReconcilePayment,
                                    contentPadding = PaddingValues(horizontal = BigiSpacing.sm, vertical = 2.dp),
                                    modifier = Modifier.defaultMinSize(minHeight = 36.dp)
                                ) {
                                    Text("Check Payment", fontSize = 11.5.sp, fontWeight = FontWeight.Bold, color = BigiCharcoal, maxLines = 1, softWrap = false)
                                }
                            }
                        }
                    }

                    Row(
                        horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                        modifier = Modifier.fillMaxWidth()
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
                            contentPadding = PaddingValues(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs),
                            modifier = Modifier
                                .weight(1.45f)
                                .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(
                                    imageVector = Icons.Default.Smartphone,
                                    contentDescription = null,
                                    modifier = Modifier.size(17.dp)
                                )
                                Spacer(modifier = Modifier.width(BigiSpacing.xs))
                                Text(
                                    text = if (isChargingOnPixel && cartLines.isNotEmpty()) "Waiting..." else "Pay by Card",
                                    fontWeight = FontWeight.Black,
                                    fontSize = 13.5.sp,
                                    maxLines = 1,
                                    softWrap = false
                                )
                                if (!isChargingOnPixel) {
                                    Spacer(modifier = Modifier.width(BigiSpacing.xs))
                                    Icon(
                                        imageVector = Icons.AutoMirrored.Filled.ArrowForward,
                                        contentDescription = null,
                                        modifier = Modifier.size(15.dp)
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
                            contentPadding = PaddingValues(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs),
                            modifier = Modifier
                                .weight(0.9f)
                                .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(
                                    imageVector = Icons.Default.Payments,
                                    contentDescription = null,
                                    modifier = Modifier.size(17.dp)
                                )
                                Spacer(modifier = Modifier.width(BigiSpacing.xs))
                                Text(
                                    text = "Pay by Cash",
                                    fontWeight = FontWeight.Black,
                                    fontSize = 13.5.sp,
                                    maxLines = 1,
                                    softWrap = false
                                )
                            }
                        }

                        val clearEnabled = cartLines.isNotEmpty() &&
                            paymentState != PaymentState.PAYMENT_PROCESSING &&
                            !hasPartialTenders
                        OutlinedButton(
                            onClick = onClearCart,
                            enabled = clearEnabled,
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            border = BorderStroke(
                                1.dp,
                                if (clearEnabled) BigiRed else BigiBorder
                            ),
                            colors = ButtonDefaults.outlinedButtonColors(
                                contentColor = BigiRed,
                                disabledContentColor = BigiDisabledText
                            ),
                            contentPadding = PaddingValues(0.dp),
                            modifier = Modifier.size(BigiSizes.TouchTargetMin)
                        ) {
                            Icon(Icons.Default.DeleteOutline, contentDescription = "Clear", modifier = Modifier.size(20.dp))
                        }
                    }

                    if (!hasPartialTenders) {
                        Spacer(modifier = Modifier.height(BigiSpacing.xs))
                        val splitEnabled = cartLines.isNotEmpty() &&
                            paymentState != PaymentState.PAYMENT_PROCESSING
                        OutlinedButton(
                            onClick = onOpenSplitPayment,
                            enabled = splitEnabled,
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            border = BorderStroke(
                                1.5.dp,
                                if (splitEnabled) BigiCharcoal else BigiBorder
                            ),
                            colors = ButtonDefaults.outlinedButtonColors(
                                containerColor = BigiSurface,
                                contentColor = BigiCharcoal,
                                disabledContentColor = BigiDisabledText
                            ),
                            contentPadding = PaddingValues(horizontal = BigiSpacing.md, vertical = BigiSpacing.xs),
                            modifier = Modifier
                                .fillMaxWidth()
                                .defaultMinSize(minHeight = BigiSizes.SecondaryButtonHeight)
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.Center
                            ) {
                                Icon(
                                    imageVector = Icons.AutoMirrored.Filled.CallSplit,
                                    contentDescription = null,
                                    modifier = Modifier.size(16.dp)
                                )
                                Spacer(modifier = Modifier.width(BigiSpacing.xs))
                                Text(
                                    text = "Split Payment",
                                    fontWeight = FontWeight.Black,
                                    fontSize = 13.sp,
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
            .padding(BigiSpacing.sm)
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs)) {
            // Top Line: Thumbnail + Title & Unit Price + Explicit 48dp Edit & Remove Controls
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth()
            ) {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .size(48.dp)
                        .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                        .background(BigiLightGray)
                        .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                ) {
                    Icon(
                        imageVector = Icons.Default.Fastfood,
                        contentDescription = null,
                        tint = BigiTextSecondary,
                        modifier = Modifier.size(20.dp)
                    )
                    if (line.img.isNotBlank()) {
                        AsyncImage(
                            model = ImageRequest.Builder(context)
                                .data(line.img)
                                .crossfade(false)
                                .build(),
                            contentDescription = line.name,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize()
                        )
                    }
                }

                Spacer(modifier = Modifier.width(BigiSpacing.sm))

                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = line.name,
                        fontWeight = FontWeight.Bold,
                        fontSize = 13.5.sp,
                        color = BigiTextPrimary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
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
                                    Text("CUSTOM", fontSize = 9.5.sp, fontWeight = FontWeight.Black, color = Color.White)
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
                                    Text("0% TAX-EXEMPT", fontSize = 9.5.sp, fontWeight = FontWeight.Bold, color = BigiTextSecondary)
                                }
                            }
                        }
                    }
                }

                if (enabled && !line.isPromotionalReward && !line.isCustomItem) {
                    IconButton(
                        onClick = onEdit,
                        modifier = Modifier.size(BigiSizes.TouchTargetMin)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Edit,
                            contentDescription = "Edit item",
                            tint = BigiAccessibleOrange,
                            modifier = Modifier.size(20.dp)
                        )
                    }
                }

                IconButton(
                    onClick = onRemove,
                    enabled = enabled,
                    modifier = Modifier.size(BigiSizes.TouchTargetMin)
                ) {
                    Icon(
                        imageVector = Icons.Default.DeleteOutline,
                        contentDescription = "Remove item",
                        tint = BigiRed,
                        modifier = Modifier.size(20.dp)
                    )
                }
            }

            // Selected Variant & Modifier Summary (Wraps cleanly without horizontal clipping)
            if (variantMods.isNotEmpty() || addonMods.isNotEmpty() || line.notes.isNotBlank()) {
                Column(
                    verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 56.dp)
                ) {
                    if (variantMods.isNotEmpty()) {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                            verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs)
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
                                        .padding(horizontal = 6.dp, vertical = 2.dp)
                                ) {
                                    Text(
                                        text = label,
                                        fontSize = 11.sp,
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
                            maxLines = 3,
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

            // Bottom Line: Accessible 48dp [-] [qty] [+] Stepper + Non-truncated Line Total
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
                        modifier = Modifier.size(BigiSizes.TouchTargetMin)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Remove,
                            contentDescription = "Decrease quantity",
                            tint = BigiTextPrimary,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                    Text(
                        text = "${line.quantity}",
                        fontWeight = FontWeight.Black,
                        fontSize = 15.sp,
                        color = BigiTextPrimary,
                        modifier = Modifier.padding(horizontal = BigiSpacing.sm)
                    )
                    IconButton(
                        onClick = { onQuantityChanged(1) },
                        enabled = enabled && !line.isPromotionalReward,
                        modifier = Modifier.size(BigiSizes.TouchTargetMin)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Add,
                            contentDescription = "Increase quantity",
                            tint = BigiTextPrimary,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }

                Text(
                    text = "$${"%.2f".format(line.lineTotal)}",
                    fontWeight = FontWeight.Black,
                    fontSize = 16.sp,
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
