package com.bigiawasaana.pos.cashier.ui.components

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
    onOpenCashTender: () -> Unit,
    onHoldOrder: () -> Unit,
    onClearCart: () -> Unit,
    onApprovePromotion: () -> Unit,
    onRejectPromotion: () -> Unit,
    onStartNewTicket: () -> Unit,
    modifier: Modifier = Modifier
) {
    var orderTypeExpanded by remember { mutableStateOf(false) }
    val lockEdits = isPaid || paymentState == PaymentState.PAYMENT_PROCESSING
    val isCompactHeight = LocalConfiguration.current.screenHeightDp < 520

    Surface(
        color = BigiSurface,
        modifier = modifier
            .fillMaxHeight()
            .border(width = 1.dp, color = BigiBorder)
    ) {
        Column(
            modifier = Modifier.fillMaxSize()
        ) {
            // TOP BAR: Order Type Dropdown + Compact Flat Guest Name Box (no internal vertical clipping)
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .background(BigiLightGray)
                    .border(width = 1.dp, color = BigiBorder)
                    .padding(horizontal = 8.dp, vertical = if (isCompactHeight) 4.dp else 6.dp)
            ) {
                Box(modifier = Modifier.width(if (isCompactHeight) 114.dp else 128.dp)) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(36.dp)
                            .clip(RoundedCornerShape(4.dp))
                            .background(BigiSurface)
                            .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(4.dp))
                            .clickable(enabled = !lockEdits) { orderTypeExpanded = true }
                            .padding(horizontal = 8.dp),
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
                                overflow = TextOverflow.Ellipsis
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
                            DropdownMenuItem(
                                text = {
                                    Text(
                                        text = type.label,
                                        fontWeight = if (type == orderType) FontWeight.Bold else FontWeight.Normal,
                                        color = if (type == orderType) BigiOrange else BigiTextPrimary,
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
                        .height(36.dp)
                        .clip(RoundedCornerShape(4.dp))
                        .background(BigiSurface)
                        .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(4.dp))
                        .padding(horizontal = 10.dp)
                ) {
                    if (customerName.isEmpty()) {
                        Text("Guest Name", fontSize = 12.sp, color = BigiMediumGray)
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

            // Customer Edit Request Alert / Payment Status Banners (Non-blocking flat strips)
            if (customerEditRequested && !isPaid) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiOrangeLight)
                        .border(width = 1.dp, color = BigiOrange)
                        .padding(horizontal = 10.dp, vertical = 6.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.Edit,
                        contentDescription = null,
                        tint = BigiDarkOrange,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(
                        text = "Customer requested an edit on Pixel 8a",
                        color = BigiDarkOrange,
                        fontWeight = FontWeight.Bold,
                        fontSize = 11.5.sp
                    )
                }
            }

            if (paymentState == PaymentState.FAILED && !lastPaymentError.isNullOrBlank()) {
                Row(
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xFFFEF2F2))
                        .border(width = 1.dp, color = Color(0xFFFECACA))
                        .padding(horizontal = 10.dp, vertical = 6.dp)
                ) {
                    Text(
                        text = lastPaymentError,
                        color = BigiRed,
                        fontWeight = FontWeight.Bold,
                        fontSize = 11.5.sp,
                        modifier = Modifier.weight(1f)
                    )
                    TextButton(
                        onClick = onReconcilePayment,
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                    ) {
                        Text("Reconcile", fontWeight = FontWeight.Bold, fontSize = 11.5.sp, color = BigiDarkOrange)
                    }
                }
            }

            // MIDDLE: Cart Items List (independently scrollable even with 10+ items)
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
            ) {
                if (cartLines.isEmpty()) {
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier.fillMaxSize().padding(20.dp)
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Icon(
                                imageVector = Icons.Default.ShoppingCart,
                                contentDescription = null,
                                tint = BigiOrange.copy(alpha = 0.7f),
                                modifier = Modifier.size(44.dp)
                            )
                            Spacer(modifier = Modifier.height(10.dp))
                            Text(
                                text = "Ticket is empty",
                                color = BigiTextPrimary,
                                fontWeight = FontWeight.Black,
                                fontSize = 15.sp
                            )
                            Spacer(modifier = Modifier.height(4.dp))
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
                                .padding(horizontal = 10.dp, vertical = 6.dp)
                        ) {
                            Text(
                                text = "TICKET (${cartLines.sumOf { it.quantity }} ITEMS)",
                                fontWeight = FontWeight.Bold,
                                fontSize = 11.5.sp,
                                color = BigiTextSecondary
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                                if (!lockEdits) {
                                    Text(
                                        text = "HOLD",
                                        color = BigiTextPrimary,
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 11.5.sp,
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(3.dp))
                                            .clickable { onHoldOrder() }
                                            .padding(horizontal = 6.dp, vertical = 4.dp)
                                    )
                                    Text(
                                        text = "CLEAR",
                                        color = BigiRed,
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 11.5.sp,
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(3.dp))
                                            .clickable { onClearCart() }
                                            .padding(horizontal = 6.dp, vertical = 4.dp)
                                    )
                                }
                            }
                        }

                        LazyColumn(
                            modifier = Modifier.fillMaxSize(),
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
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

            // BOTTOM SECTION: Promotion Approval + Financial Breakdown + Payment Controls
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(BigiSurface)
                    .border(width = 1.dp, color = BigiBorder)
                    .padding(horizontal = 10.dp, vertical = if (isCompactHeight) 5.dp else 8.dp)
            ) {
                if (pendingPromotion != null && pendingPromotion.status == "PENDING_APPROVAL") {
                    PromotionApprovalBanner(
                        promotion = pendingPromotion,
                        onApprove = onApprovePromotion,
                        onReject = onRejectPromotion,
                        modifier = Modifier.padding(bottom = if (isCompactHeight) 4.dp else 8.dp)
                    )
                }

                // Clear Server-Parity Financial Breakdown (Subtotal, Discount, Tax 10.25%, Tip, Grand Total)
                if (isCompactHeight) {
                    // Compact horizontal summary for 412dp Pixel 8a Landscape height so cart items stay prominently scrollable
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(bottom = 5.dp)
                    ) {
                        Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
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
                                    color = if (customerTipAmount > 0.0) BigiOrange else BigiGreen,
                                    maxLines = 1
                                )
                            }
                        }

                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                text = if (isPaid) "PAID " else "TOTAL ",
                                fontWeight = FontWeight.Black,
                                fontSize = 13.sp,
                                color = BigiTextPrimary
                            )
                            Text(
                                text = "$${"%.2f".format(financials.grandTotal)}",
                                fontWeight = FontWeight.Black,
                                fontSize = 19.sp,
                                color = if (isPaid) BigiGreen else BigiDarkOrange
                            )
                        }
                    }
                } else {
                    Column(
                        verticalArrangement = Arrangement.spacedBy(3.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(bottom = 8.dp)
                    ) {
                        FinancialRow("Subtotal", financials.baseSubtotal)
                        if (financials.discountAmount > 0.0) {
                            FinancialRow("Discount", -financials.discountAmount, textColor = BigiGreen)
                        }
                        FinancialRow("Sales Tax (10.25%)", financials.salesTax)
                        if (customerTipAmount > 0.0 || isChargingOnPixel || paymentState == PaymentState.WAITING_FOR_CUSTOMER) {
                            val tipSuffix = if (customerTipPercent.isNotBlank() && customerTipPercent != "no_tip") {
                                " ($customerTipPercent)"
                            } else ""
                            FinancialRow(
                                label = "Customer Tip$tipSuffix",
                                amount = customerTipAmount,
                                textColor = if (customerTipAmount > 0.0) BigiOrange else BigiTextSecondary
                            )
                        }
                        HorizontalDivider(color = BigiBorder, modifier = Modifier.padding(vertical = 3.dp))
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
                                color = if (isPaid) BigiGreen else BigiDarkOrange
                            )
                        }
                    }
                }

                if (isPaid) {
                    PaidSuccessCard(
                        paidMethod = paidMethod ?: "Approved",
                        grandTotal = financials.grandTotal,
                        orderId = completedOrderId,
                        onStartNewTicket = onStartNewTicket
                    )
                } else {
                    if (isChargingOnPixel || paymentState == PaymentState.PAYMENT_PROCESSING || paymentState == PaymentState.RECONCILING) {
                        Row(
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(bottom = 6.dp)
                                .clip(RoundedCornerShape(4.dp))
                                .background(BigiOrangeLight)
                                .border(width = 1.dp, color = BigiOrange, shape = RoundedCornerShape(4.dp))
                                .padding(horizontal = 10.dp, vertical = 4.dp)
                        ) {
                            Text(
                                text = paymentState.label,
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.Bold,
                                color = BigiDarkOrange,
                                modifier = Modifier.weight(1f)
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                if (paymentState != PaymentState.PAYMENT_PROCESSING) {
                                    TextButton(
                                        onClick = onCancelPixelCheckout,
                                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                                    ) {
                                        Text("Cancel", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = BigiRed)
                                    }
                                }
                                TextButton(
                                    onClick = onReconcilePayment,
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                                ) {
                                    Text("Reconcile", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = BigiCharcoal)
                                }
                            }
                        }
                    }

                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Button(
                            onClick = onChargeOnPixel,
                            enabled = cartLines.isNotEmpty() && !isChargingOnPixel && paymentState != PaymentState.PAYMENT_PROCESSING,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = BigiOrange,
                                disabledContainerColor = BigiMediumGray.copy(alpha = 0.35f)
                            ),
                            shape = RoundedCornerShape(4.dp),
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                            modifier = Modifier
                                .weight(1.45f)
                                .height(48.dp)
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(
                                    imageVector = Icons.Default.Smartphone,
                                    contentDescription = null,
                                    tint = Color.White,
                                    modifier = Modifier.size(17.dp)
                                )
                                Spacer(modifier = Modifier.width(6.dp))
                                Text(
                                    text = if (isChargingOnPixel && cartLines.isNotEmpty()) "Waiting..." else "Charge Pixel 8a",
                                    fontWeight = FontWeight.Black,
                                    fontSize = 13.5.sp,
                                    color = Color.White,
                                    maxLines = 1,
                                    softWrap = false
                                )
                                if (!isChargingOnPixel) {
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

                        Button(
                            onClick = onOpenCashTender,
                            enabled = cartLines.isNotEmpty() && paymentState != PaymentState.PAYMENT_PROCESSING,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = BigiCharcoal,
                                disabledContainerColor = BigiLightGray
                            ),
                            shape = RoundedCornerShape(4.dp),
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
                            modifier = Modifier
                                .weight(0.95f)
                                .height(48.dp)
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(
                                    imageVector = Icons.Default.Payments,
                                    contentDescription = null,
                                    tint = Color.White,
                                    modifier = Modifier.size(17.dp)
                                )
                                Spacer(modifier = Modifier.width(5.dp))
                                Text(
                                    text = "Cash",
                                    fontWeight = FontWeight.Black,
                                    fontSize = 13.5.sp,
                                    color = Color.White
                                )
                            }
                        }

                        OutlinedButton(
                            onClick = onClearCart,
                            enabled = cartLines.isNotEmpty() && paymentState != PaymentState.PAYMENT_PROCESSING,
                            shape = RoundedCornerShape(4.dp),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = BigiRed),
                            contentPadding = PaddingValues(0.dp),
                            modifier = Modifier.size(48.dp)
                        ) {
                            Icon(Icons.Default.DeleteOutline, contentDescription = "Clear", modifier = Modifier.size(20.dp))
                        }
                    }
                }
            }
        }
    }
}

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
    Surface(
        color = BigiSurface,
        shape = RoundedCornerShape(4.dp),
        modifier = modifier
            .fillMaxWidth()
            .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(4.dp))
            .clickable(enabled = enabled && !line.isPromotionalReward, onClick = onEdit)
            .padding(horizontal = 8.dp, vertical = 6.dp)
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            // Top Line: Photo + Title/Unit Price + 48dp Remove Button
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth()
            ) {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .size(42.dp)
                        .clip(RoundedCornerShape(4.dp))
                        .background(BigiLightGray)
                        .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(4.dp))
                ) {
                    Icon(
                        imageVector = Icons.Default.Fastfood,
                        contentDescription = null,
                        tint = BigiMediumGray,
                        modifier = Modifier.size(18.dp)
                    )
                    if (line.img.isNotBlank()) {
                        AsyncImage(
                            model = ImageRequest.Builder(context)
                                .data(line.img)
                                .crossfade(true)
                                .build(),
                            contentDescription = line.name,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize()
                        )
                    }
                }

                Spacer(modifier = Modifier.width(8.dp))

                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = line.name,
                        fontWeight = FontWeight.Bold,
                        fontSize = 13.5.sp,
                        color = BigiTextPrimary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            text = if (line.isPromotionalReward) "FREE PROMO" else "$${"%.2f".format(line.unitPrice)} each",
                            fontSize = 11.5.sp,
                            fontWeight = if (line.isPromotionalReward) FontWeight.Bold else FontWeight.Normal,
                            color = if (line.isPromotionalReward) BigiGreen else BigiTextSecondary
                        )
                        if (enabled && !line.isPromotionalReward) {
                            Text(
                                text = "Edit",
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold,
                                color = BigiDarkOrange
                            )
                        }
                    }
                }

                IconButton(
                    onClick = onRemove,
                    enabled = enabled,
                    modifier = Modifier.size(48.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.Close,
                        contentDescription = "Remove item",
                        tint = BigiMediumGray,
                        modifier = Modifier.size(20.dp)
                    )
                }
            }

            // Modifiers & Kitchen Notes Badges
            if (line.modifiers.isNotEmpty() || line.notes.isNotBlank()) {
                Column(
                    verticalArrangement = Arrangement.spacedBy(3.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 50.dp)
                ) {
                    line.modifiers.forEach { mod ->
                        val modText = when {
                            mod.isVariant && mod.priceMode == "replacement" && mod.price > 0 ->
                                "${mod.name} ($${"%.2f".format(mod.price)})"
                            mod.price > 0 -> "${mod.name} (+$${"%.2f".format(mod.price)})"
                            else -> mod.name
                        }
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(3.dp))
                                .background(if (mod.isVariant) BigiOrangeLight else BigiLightGray)
                                .border(
                                    width = 1.dp,
                                    color = if (mod.isVariant) BigiOrange.copy(alpha = 0.45f) else BigiBorder,
                                    shape = RoundedCornerShape(3.dp)
                                )
                                .padding(horizontal = 6.dp, vertical = 2.dp)
                        ) {
                            Text(
                                text = modText,
                                fontSize = 11.sp,
                                color = if (mod.isVariant) BigiDarkOrange else BigiTextSecondary,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }
                    if (line.notes.isNotBlank()) {
                        Text(
                            text = "Note: ${line.notes}",
                            fontSize = 11.sp,
                            color = BigiTextSecondary,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }

            // Bottom Line: Large 48dp Accessible Quantity Stepper [-] [qty] [+] + Line Total
            Row(
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .clip(RoundedCornerShape(4.dp))
                        .background(BigiLightGray)
                        .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(4.dp))
                ) {
                    IconButton(
                        onClick = { onQuantityChanged(-1) },
                        enabled = enabled,
                        modifier = Modifier.size(48.dp)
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
                        fontSize = 14.5.sp,
                        color = BigiTextPrimary,
                        modifier = Modifier.padding(horizontal = 8.dp)
                    )
                    IconButton(
                        onClick = { onQuantityChanged(1) },
                        enabled = enabled && !line.isPromotionalReward,
                        modifier = Modifier.size(48.dp)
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
                    fontSize = 15.5.sp,
                    color = BigiTextPrimary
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
        Text(text = label, fontSize = 12.5.sp, color = textColor)
        Text(
            text = (if (amount < 0) "-$${"%.2f".format(-amount)}" else "$${"%.2f".format(amount)}"),
            fontSize = 12.5.sp,
            fontWeight = FontWeight.Bold,
            color = textColor
        )
    }
}
