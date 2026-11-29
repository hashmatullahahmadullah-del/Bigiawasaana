package com.bigiawasaana.pos.cashier.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Fastfood
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.bigiawasaana.pos.cashier.data.model.PosOrder
import com.bigiawasaana.pos.cashier.ui.theme.*
import com.bigiawasaana.pos.design.BigiSizes
import com.bigiawasaana.pos.design.BigiSpacing
import java.text.SimpleDateFormat
import java.util.*

@Composable
fun OrdersScreen(
    orders: List<PosOrder>,
    selectedOrderDetails: PosOrder? = null,
    onSelectOrderDetails: (PosOrder?) -> Unit = {},
    onRefresh: () -> Unit,
    onUpdateStatus: (orderId: String, newStatus: String, collectionName: String) -> Unit = { _, _, _ -> },
    modifier: Modifier = Modifier
) {
    val dateFormat = remember { SimpleDateFormat("h:mm a • MM/dd", Locale.US) }
    var selectedFilter by remember { mutableStateOf("All") }
    var localViewingOrderId by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(selectedOrderDetails?.orderId) {
        if (selectedOrderDetails != null) {
            localViewingOrderId = selectedOrderDetails.orderId
        }
    }

    val viewingOrder = remember(orders, selectedOrderDetails, localViewingOrderId) {
        val targetId = selectedOrderDetails?.orderId ?: localViewingOrderId
        if (targetId != null) orders.find { it.orderId == targetId } ?: selectedOrderDetails else null
    }

    val filteredOrders = remember(orders, selectedFilter) {
        when (selectedFilter) {
            "Pending" -> orders.filter { it.status.equals("pending", ignoreCase = true) || it.status.equals("new", ignoreCase = true) }
            "Preparing" -> orders.filter { it.status.equals("preparing", ignoreCase = true) }
            "Ready" -> orders.filter { it.status.equals("ready", ignoreCase = true) }
            "Scheduled" -> orders.filter { it.isScheduled || it.orderType.equals("scheduled", ignoreCase = true) || it.orderType.equals("preorder", ignoreCase = true) }
            "Catering" -> orders.filter { it.isCatering || it.orderType.equals("catering", ignoreCase = true) }
            "Completed" -> orders.filter { it.status.equals("completed", ignoreCase = true) }
            "Canceled" -> orders.filter { it.status.equals("canceled", ignoreCase = true) || it.status.equals("cancelled", ignoreCase = true) }
            else -> orders
        }
    }

    Surface(
        color = BigiLightGray,
        modifier = modifier.fillMaxSize()
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(BigiSpacing.md)
        ) {
            Row(
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = BigiSpacing.md)
            ) {
                Column(modifier = Modifier.weight(1f).padding(end = BigiSpacing.sm)) {
                    Text(
                        text = "Orders & Kitchen Fulfillment",
                        fontWeight = FontWeight.Black,
                        fontSize = 17.sp,
                        color = BigiTextPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = "${orders.size} total • ${orders.count { it.status == "pending" || it.status == "new" }} pending • ${orders.count { it.isCatering }} catering",
                        fontSize = 12.sp,
                        color = BigiTextSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                Button(
                    onClick = onRefresh,
                    colors = ButtonDefaults.buttonColors(containerColor = BigiCharcoal),
                    shape = RoundedCornerShape(BigiSizes.RadiusSm),
                    contentPadding = PaddingValues(horizontal = BigiSpacing.md, vertical = BigiSpacing.sm),
                    modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                ) {
                    Icon(Icons.Default.Refresh, contentDescription = "Refresh", modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(BigiSpacing.xs))
                    Text(text = "Refresh", fontSize = 12.5.sp, fontWeight = FontWeight.Bold)
                }
            }

            val filterScrollState = rememberScrollState()
            Row(
                horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(filterScrollState)
                    .padding(bottom = BigiSpacing.md)
            ) {
                listOf("All", "Pending", "Preparing", "Ready", "Scheduled", "Catering", "Completed", "Canceled").forEach { filter ->
                    val isSelected = selectedFilter == filter
                    val count = when (filter) {
                        "Pending" -> orders.count { it.status.equals("pending", ignoreCase = true) || it.status.equals("new", ignoreCase = true) }
                        "Preparing" -> orders.count { it.status.equals("preparing", ignoreCase = true) }
                        "Ready" -> orders.count { it.status.equals("ready", ignoreCase = true) }
                        "Scheduled" -> orders.count { it.isScheduled || it.orderType.equals("scheduled", ignoreCase = true) }
                        "Catering" -> orders.count { it.isCatering || it.orderType.equals("catering", ignoreCase = true) }
                        "Completed" -> orders.count { it.status.equals("completed", ignoreCase = true) }
                        "Canceled" -> orders.count { it.status.equals("canceled", ignoreCase = true) || it.status.equals("cancelled", ignoreCase = true) }
                        else -> orders.size
                    }
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .defaultMinSize(minHeight = 40.dp)
                            .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                            .background(if (isSelected) BigiAccessibleOrange else BigiSurface)
                            .border(
                                width = if (isSelected) 1.5.dp else 1.dp,
                                color = if (isSelected) BigiAccessibleOrange else BigiBorder,
                                shape = RoundedCornerShape(BigiSizes.RadiusSm)
                            )
                            .clickable { selectedFilter = filter }
                            .padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.sm)
                    ) {
                        Text(
                            text = if (filter == "All") "All ($count)" else "$filter ($count)",
                            fontWeight = FontWeight.Bold,
                            fontSize = 12.sp,
                            color = if (isSelected) Color.White else BigiTextPrimary,
                            maxLines = 1,
                            softWrap = false
                        )
                    }
                }
            }

            if (filteredOrders.isEmpty()) {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier.weight(1f).fillMaxWidth()
                ) {
                    Text(
                        text = "No orders matching '$selectedFilter'.",
                        color = BigiTextSecondary,
                        fontSize = 14.sp
                    )
                }
            } else {
                LazyColumn(
                    verticalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                    modifier = Modifier.weight(1f).fillMaxWidth()
                ) {
                    items(filteredOrders, key = { "${it.collectionName}_${it.orderId}" }) { order ->
                        OrderSummaryCard(
                            order = order,
                            dateFormat = dateFormat,
                            onClick = {
                                localViewingOrderId = order.orderId
                                onSelectOrderDetails(order)
                            }
                        )
                    }
                }
            }
        }

        if (viewingOrder != null) {
            OrderDetailsDialog(
                order = viewingOrder,
                dateFormat = dateFormat,
                onDismiss = {
                    localViewingOrderId = null
                    onSelectOrderDetails(null)
                },
                onUpdateStatus = { newStatus ->
                    onUpdateStatus(viewingOrder.orderId, newStatus, viewingOrder.collectionName)
                }
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun OrderSummaryCard(
    order: PosOrder,
    dateFormat: SimpleDateFormat,
    onClick: () -> Unit
) {
    val context = LocalContext.current
    val statusBg = when (order.status.lowercase()) {
        "completed" -> BigiGreen
        "ready" -> BigiInfo
        "preparing" -> BigiAccessibleOrange
        "canceled", "cancelled" -> BigiRed
        else -> BigiAccessibleOrange
    }

    val channelLabel = when {
        order.isCatering -> "CATERING"
        order.orderType.equals("delivery", ignoreCase = true) -> "DELIVERY"
        order.orderType.equals("pickup", ignoreCase = true) -> "PICKUP"
        order.orderType.equals("scheduled", ignoreCase = true) || order.isScheduled -> "SCHEDULED"
        order.orderType.equals("phone", ignoreCase = true) -> "PHONE"
        order.source.contains("website", ignoreCase = true) || order.source.contains("online", ignoreCase = true) -> "WEBSITE"
        else -> order.orderType.uppercase()
    }
    val isOnlineChannel = channelLabel != "WALK_IN" && channelLabel != "WALK-IN"
    val previewImg = order.lines.firstOrNull { it.img.isNotBlank() }?.img ?: ""
    val numLabel = order.displayNumber.ifBlank { order.orderId.takeLast(8).uppercase() }

    Surface(
        color = BigiSurface,
        shape = RoundedCornerShape(BigiSizes.RadiusMd),
        modifier = Modifier
            .fillMaxWidth()
            .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusMd))
            .clip(RoundedCornerShape(BigiSizes.RadiusMd))
            .clickable(onClick = onClick)
    ) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.md),
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .padding(BigiSpacing.md)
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
                if (previewImg.isNotBlank()) {
                    AsyncImage(
                        model = ImageRequest.Builder(context)
                            .data(previewImg)
                            .crossfade(false)
                            .build(),
                        contentDescription = order.customerName,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize()
                    )
                }
            }

            Column(
                verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                modifier = Modifier.weight(1f)
            ) {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                    verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs)
                ) {
                    Text(
                        text = "#$numLabel",
                        fontWeight = FontWeight.Black,
                        fontSize = 13.5.sp,
                        color = BigiTextPrimary
                    )

                    SolidBadge(
                        text = channelLabel,
                        background = if (isOnlineChannel) BigiCharcoal else BigiAccessibleOrange,
                        textColor = Color.White
                    )

                    SolidBadge(
                        text = order.status.uppercase(),
                        background = statusBg,
                        textColor = Color.White
                    )

                    SolidBadge(
                        text = "${order.paymentStatus} • ${order.tenderType}",
                        background = if (order.paymentStatus == "PAID") BigiGreen else BigiSurface,
                        textColor = if (order.paymentStatus == "PAID") Color.White else BigiAccessibleOrange,
                        borderColor = if (order.paymentStatus == "PAID") BigiGreen else BigiAccessibleOrange
                    )
                }

                Text(
                    text = "${order.customerName} • ${order.itemCount} items • ${dateFormat.format(Date(order.createdAt))}",
                    fontSize = 12.sp,
                    color = BigiTextSecondary,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
                if (order.scheduledTime.isNotBlank()) {
                    Text(
                        text = "Scheduled: ${order.scheduledTime}",
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.Bold,
                        color = BigiAccessibleOrange
                    )
                }
                if (order.deliveryAddress.isNotBlank()) {
                    Text(
                        text = "Deliver to: ${order.deliveryAddress}",
                        fontSize = 11.5.sp,
                        color = BigiTextSecondary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            Column(horizontalAlignment = Alignment.End) {
                Text(
                    text = "$${"%.2f".format(order.grandTotal)}",
                    fontWeight = FontWeight.Black,
                    fontSize = 16.sp,
                    color = BigiAccessibleOrange,
                    maxLines = 1,
                    softWrap = false
                )
                if (order.isCatering && order.balanceDue > 0.0) {
                    Text(
                        text = "Due: $${"%.2f".format(order.balanceDue)}",
                        fontSize = 10.5.sp,
                        fontWeight = FontWeight.Bold,
                        color = BigiTextSecondary,
                        maxLines = 1,
                        softWrap = false
                    )
                }
            }
        }
    }
}

@Composable
private fun SolidBadge(
    text: String,
    background: Color,
    textColor: Color,
    borderColor: Color = background
) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(BigiSizes.RadiusSm))
            .background(background)
            .border(1.dp, borderColor, RoundedCornerShape(BigiSizes.RadiusSm))
            .padding(horizontal = 6.dp, vertical = 2.dp)
    ) {
        Text(
            text = text,
            color = textColor,
            fontWeight = FontWeight.Bold,
            fontSize = 10.sp,
            maxLines = 1,
            softWrap = false
        )
    }
}

@Composable
fun OrderDetailsDialog(
    order: PosOrder,
    dateFormat: SimpleDateFormat,
    onDismiss: () -> Unit,
    onUpdateStatus: (String) -> Unit
) {
    val context = LocalContext.current
    val numLabel = order.displayNumber.ifBlank { order.orderId }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(
            color = BigiSurface,
            shape = RoundedCornerShape(BigiSizes.RadiusMd),
            modifier = Modifier
                .fillMaxWidth(0.94f)
                .fillMaxHeight(0.88f)
                .widthIn(max = 720.dp)
                .padding(BigiSpacing.sm)
                .border(width = 1.dp, color = BigiBorderDark, shape = RoundedCornerShape(BigiSizes.RadiusMd))
        ) {
            Column(modifier = Modifier.fillMaxSize()) {
                Row(
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiLightGray)
                        .border(width = 1.dp, color = BigiBorder)
                        .padding(horizontal = BigiSpacing.lg, vertical = BigiSpacing.md)
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "Order #$numLabel (${order.orderType.uppercase()})",
                            fontWeight = FontWeight.Black,
                            fontSize = 15.sp,
                            color = BigiTextPrimary,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = "${order.customerName} • ${dateFormat.format(Date(order.createdAt))}",
                            fontSize = 12.sp,
                            color = BigiTextSecondary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }

                    IconButton(
                        onClick = onDismiss,
                        modifier = Modifier.size(BigiSizes.TouchTargetMin)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Close,
                            contentDescription = "Close",
                            tint = BigiTextPrimary,
                            modifier = Modifier.size(22.dp)
                        )
                    }
                }

                LazyColumn(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .padding(horizontal = BigiSpacing.lg, vertical = BigiSpacing.md),
                    verticalArrangement = Arrangement.spacedBy(BigiSpacing.sm)
                ) {
                    item {
                        Surface(
                            color = BigiLightGray,
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            modifier = Modifier
                                .fillMaxWidth()
                                .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                        ) {
                            Column(
                                verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                                modifier = Modifier.padding(BigiSpacing.md)
                            ) {
                                Text(
                                    text = "Channel: ${order.source.uppercase()} • Status: ${order.status.uppercase()} • Payment: ${order.paymentStatus} (${order.tenderType})",
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = BigiTextPrimary
                                )
                                if (order.customerPhone.isNotBlank()) {
                                    Text("Phone: ${order.customerPhone}", fontSize = 12.sp, color = BigiTextSecondary)
                                }
                                if (order.customerEmail.isNotBlank()) {
                                    Text("Email: ${order.customerEmail}", fontSize = 12.sp, color = BigiTextSecondary)
                                }
                                if (order.scheduledTime.isNotBlank()) {
                                    Text("Scheduled Time: ${order.scheduledTime}", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = BigiAccessibleOrange)
                                }
                                if (order.deliveryAddress.isNotBlank()) {
                                    Text("Delivery Address: ${order.deliveryAddress}", fontSize = 12.sp, color = BigiTextPrimary)
                                }
                                if (order.driverNote.isNotBlank()) {
                                    Text("Delivery Note: ${order.driverNote}", fontSize = 11.5.sp, color = BigiTextSecondary)
                                }
                                if (order.notes.isNotBlank()) {
                                    Text("Order Notes: ${order.notes}", fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = BigiAccessibleOrange)
                                }
                            }
                        }
                    }

                    items(order.lines) { line ->
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.md),
                            verticalAlignment = Alignment.Top,
                            modifier = Modifier
                                .fillMaxWidth()
                                .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                                .padding(BigiSpacing.sm)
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
                                    modifier = Modifier.size(18.dp)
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

                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = "${line.quantity}x ${line.name}",
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 13.5.sp,
                                    color = BigiTextPrimary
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
                                                    .padding(horizontal = 6.dp, vertical = 2.dp)
                                            ) {
                                                Text("CUSTOM ITEM", fontSize = 10.sp, fontWeight = FontWeight.Black, color = Color.White)
                                            }
                                        }
                                        if (!line.taxable) {
                                            Box(
                                                modifier = Modifier
                                                    .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                                    .background(BigiLightGray)
                                                    .border(1.dp, BigiBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                                                    .padding(horizontal = 6.dp, vertical = 2.dp)
                                            ) {
                                                Text("0% TAX-EXEMPT", fontSize = 10.sp, fontWeight = FontWeight.Bold, color = BigiTextSecondary)
                                            }
                                        }
                                    }
                                }
                                line.modifiers.forEach { mod ->
                                    val modPriceText = when {
                                        mod.isVariant && mod.priceMode == "replacement" && mod.price > 0 ->
                                            "${mod.name} ($${"%.2f".format(mod.price)})"
                                        mod.price > 0 -> "${mod.name} (+$${"%.2f".format(mod.price)})"
                                        else -> mod.name
                                    }
                                    Text(
                                        text = "- $modPriceText",
                                        fontSize = 11.5.sp,
                                        color = BigiTextSecondary
                                    )
                                }
                                if (line.notes.isNotBlank()) {
                                    Text(
                                        text = "Prep: ${line.notes}",
                                        fontSize = 11.5.sp,
                                        color = BigiAccessibleOrange
                                    )
                                }
                            }

                            Text(
                                text = "$${"%.2f".format(line.lineTotal)}",
                                fontWeight = FontWeight.Bold,
                                fontSize = 13.5.sp,
                                color = BigiTextPrimary,
                                maxLines = 1,
                                softWrap = false
                            )
                        }
                    }

                    item {
                        Surface(
                            color = BigiLightGray,
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            modifier = Modifier
                                .fillMaxWidth()
                                .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                        ) {
                            Column(
                                verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                                modifier = Modifier.padding(BigiSpacing.md)
                            ) {
                                OrderMoneyRow("Subtotal", order.baseSubtotal)
                                if (order.discountTotal > 0.0) {
                                    OrderMoneyRow("Discount", -order.discountTotal, BigiGreen)
                                }
                                OrderMoneyRow("Sales Tax", order.salesTax)
                                if (order.tipAmount > 0.0) {
                                    OrderMoneyRow("Customer Tip", order.tipAmount, BigiAccessibleOrange)
                                }
                                HorizontalDivider(color = BigiBorder, modifier = Modifier.padding(vertical = 3.dp))
                                OrderMoneyRow("Grand Total", order.grandTotal, BigiAccessibleOrange, isBold = true)
                                if (order.isCatering) {
                                    OrderMoneyRow("Deposit Paid", order.depositPaid, BigiGreen)
                                    OrderMoneyRow("Remaining Balance Due", order.balanceDue, BigiTextPrimary, isBold = true)
                                }
                                if (order.cashCollected > 0.0 || order.cardCollected > 0.0 || order.refundedAmount > 0.0) {
                                    HorizontalDivider(color = BigiBorder, modifier = Modifier.padding(vertical = 3.dp))
                                    if (order.cashCollected > 0.0) {
                                        OrderMoneyRow("Cash Collected", order.cashCollected, BigiGreen)
                                    }
                                    if (order.cardCollected > 0.0) {
                                        OrderMoneyRow("Card Collected", order.cardCollected, BigiTextPrimary)
                                    }
                                    if (order.refundedAmount > 0.0) {
                                        OrderMoneyRow("Refunded", -order.refundedAmount, BigiRed)
                                    }
                                }
                                if (order.squareOrderId.isNotBlank()) {
                                    Text(
                                        text = "Square Order ID: ${order.squareOrderId}",
                                        fontSize = 11.sp,
                                        color = BigiTextSecondary
                                    )
                                }
                            }
                        }
                    }

                    if (order.tenders.isNotEmpty()) {
                        item {
                            Surface(
                                color = BigiSurface,
                                shape = RoundedCornerShape(BigiSizes.RadiusSm),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                            ) {
                                Column(
                                    verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                                    modifier = Modifier.padding(BigiSpacing.md)
                                ) {
                                    Text(
                                        text = if (order.tenders.size > 1) {
                                            "PAYMENT TENDERS (${order.tenders.size})"
                                        } else {
                                            "PAYMENT TENDER"
                                        },
                                        fontWeight = FontWeight.Black,
                                        fontSize = 11.5.sp,
                                        color = BigiTextSecondary
                                    )
                                    order.tenders.forEach { t ->
                                        val label = buildString {
                                            append("#${t.sequence} ")
                                            when {
                                                t.type == "CASH" -> append("Cash")
                                                t.cardBrand.isNotBlank() && t.last4.isNotBlank() ->
                                                    append("${t.cardBrand} ending in ${t.last4}")
                                                t.label.isNotBlank() -> append(t.label)
                                                else -> append(t.method)
                                            }
                                            append(" (${t.status})")
                                        }
                                        val amountStr = buildString {
                                            append("$${"%.2f".format(t.appliedAmountCents / 100.0)}")
                                            if (t.tipAmountCents > 0L) {
                                                append(" + $${"%.2f".format(t.tipAmountCents / 100.0)} tip")
                                            }
                                        }
                                        Column(
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .background(BigiLightGray, RoundedCornerShape(BigiSizes.RadiusSm))
                                                .border(1.dp, BigiBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                                                .padding(BigiSpacing.sm)
                                        ) {
                                            Row(
                                                horizontalArrangement = Arrangement.SpaceBetween,
                                                modifier = Modifier.fillMaxWidth()
                                            ) {
                                                Text(
                                                    text = label,
                                                    fontSize = 12.sp,
                                                    fontWeight = FontWeight.Bold,
                                                    color = BigiTextPrimary,
                                                    modifier = Modifier.weight(1f)
                                                )
                                                Text(
                                                    text = amountStr,
                                                    fontSize = 12.sp,
                                                    fontWeight = FontWeight.Black,
                                                    color = BigiTextPrimary
                                                )
                                            }
                                            if (t.squarePaymentId.isNotBlank() || t.changeDueCents > 0L) {
                                                val meta = buildList {
                                                    if (t.squarePaymentId.isNotBlank()) add("Sq: ${t.squarePaymentId}")
                                                    if (t.changeDueCents > 0L) add("Change: $${"%.2f".format(t.changeDueCents / 100.0)}")
                                                }.joinToString(" • ")
                                                Text(
                                                    text = meta,
                                                    fontSize = 10.5.sp,
                                                    color = BigiTextSecondary
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                val scrollRow = rememberScrollState()
                Row(
                    horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiLightGray)
                        .border(width = 1.dp, color = BigiBorder)
                        .horizontalScroll(scrollRow)
                        .padding(horizontal = BigiSpacing.lg, vertical = BigiSpacing.md)
                ) {
                    Button(
                        onClick = { onUpdateStatus("preparing") },
                        colors = ButtonDefaults.buttonColors(containerColor = BigiAccessibleOrange),
                        shape = RoundedCornerShape(BigiSizes.RadiusSm),
                        modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                    ) {
                        Text(text = "Preparing", fontSize = 12.5.sp, fontWeight = FontWeight.Bold, color = Color.White)
                    }

                    Button(
                        onClick = { onUpdateStatus("ready") },
                        colors = ButtonDefaults.buttonColors(containerColor = BigiGreen),
                        shape = RoundedCornerShape(BigiSizes.RadiusSm),
                        modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                    ) {
                        Text(text = "Mark Ready", fontSize = 12.5.sp, fontWeight = FontWeight.Bold, color = Color.White)
                    }

                    Button(
                        onClick = { onUpdateStatus("completed") },
                        colors = ButtonDefaults.buttonColors(containerColor = BigiCharcoal),
                        shape = RoundedCornerShape(BigiSizes.RadiusSm),
                        modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                    ) {
                        Text(text = "Completed", fontSize = 12.5.sp, fontWeight = FontWeight.Bold, color = Color.White)
                    }

                    OutlinedButton(
                        onClick = { onUpdateStatus("canceled") },
                        border = BorderStroke(1.dp, BigiRed),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = BigiRed),
                        shape = RoundedCornerShape(BigiSizes.RadiusSm),
                        modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                    ) {
                        Text(text = "Cancel Order", fontSize = 12.5.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
    }
}

@Composable
private fun OrderMoneyRow(
    label: String,
    amount: Double,
    color: Color = BigiTextSecondary,
    isBold: Boolean = false
) {
    Row(
        horizontalArrangement = Arrangement.SpaceBetween,
        modifier = Modifier.fillMaxWidth()
    ) {
        Text(
            text = label,
            fontSize = if (isBold) 14.sp else 12.5.sp,
            fontWeight = if (isBold) FontWeight.Black else FontWeight.Medium,
            color = color
        )
        Text(
            text = if (amount < 0) "-$${"%.2f".format(-amount)}" else "$${"%.2f".format(amount)}",
            fontSize = if (isBold) 14.sp else 12.5.sp,
            fontWeight = if (isBold) FontWeight.Black else FontWeight.Bold,
            color = color,
            maxLines = 1,
            softWrap = false
        )
    }
}
