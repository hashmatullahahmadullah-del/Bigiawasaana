package com.bigiawasaana.pos.cashier.ui.components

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
                .padding(14.dp)
        ) {
            Row(
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth().padding(bottom = 10.dp)
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Orders & Kitchen Fulfillment",
                        fontWeight = FontWeight.Black,
                        fontSize = 17.sp,
                        color = BigiTextPrimary
                    )
                    Text(
                        text = "${orders.size} total • ${orders.count { it.status == "pending" || it.status == "new" }} pending • ${orders.count { it.isCatering }} catering",
                        fontSize = 11.5.sp,
                        color = BigiTextSecondary
                    )
                }

                Button(
                    onClick = onRefresh,
                    colors = ButtonDefaults.buttonColors(containerColor = BigiCharcoal),
                    shape = RoundedCornerShape(4.dp),
                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
                    modifier = Modifier.height(42.dp)
                ) {
                    Icon(Icons.Default.Refresh, contentDescription = "Refresh", modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(text = "Refresh", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                }
            }

            // Horizontally Scrollable Filter Chips Row (Supports Portrait & Landscape cleanly)
            val filterScrollState = rememberScrollState()
            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(filterScrollState)
                    .padding(bottom = 10.dp)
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
                        modifier = Modifier
                            .clip(RoundedCornerShape(4.dp))
                            .background(if (isSelected) BigiOrange else BigiSurface)
                            .border(
                                width = 1.dp,
                                color = if (isSelected) BigiOrange else BigiBorder,
                                shape = RoundedCornerShape(4.dp)
                            )
                            .clickable { selectedFilter = filter }
                            .padding(horizontal = 12.dp, vertical = 8.dp)
                    ) {
                        Text(
                            text = if (filter == "All") "All ($count)" else "$filter ($count)",
                            fontWeight = FontWeight.Bold,
                            fontSize = 11.5.sp,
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
                    verticalArrangement = Arrangement.spacedBy(8.dp),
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

@Composable
private fun OrderSummaryCard(
    order: PosOrder,
    dateFormat: SimpleDateFormat,
    onClick: () -> Unit
) {
    val context = LocalContext.current
    val statusColor = when (order.status.lowercase()) {
        "completed" -> BigiGreen
        "ready" -> Color(0xFF0284C7)
        "preparing" -> BigiOrange
        "canceled", "cancelled" -> BigiRed
        else -> BigiDarkOrange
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
        shape = RoundedCornerShape(6.dp),
        modifier = Modifier
            .fillMaxWidth()
            .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(6.dp))
            .clickable(onClick = onClick)
            .padding(12.dp)
    ) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.fillMaxWidth()
        ) {
            // Item Preview Thumbnail
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .size(48.dp)
                    .clip(RoundedCornerShape(4.dp))
                    .background(BigiLightGray)
                    .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(4.dp))
            ) {
                Icon(
                    imageVector = Icons.Default.Fastfood,
                    contentDescription = null,
                    tint = BigiMediumGray,
                    modifier = Modifier.size(20.dp)
                )
                if (previewImg.isNotBlank()) {
                    AsyncImage(
                        model = ImageRequest.Builder(context)
                            .data(previewImg)
                            .crossfade(true)
                            .build(),
                        contentDescription = order.customerName,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize()
                    )
                }
            }

            Column(modifier = Modifier.weight(1f)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                    modifier = Modifier.horizontalScroll(rememberScrollState())
                ) {
                    Text(
                        text = "#$numLabel",
                        fontWeight = FontWeight.Black,
                        fontSize = 13.sp,
                        color = BigiTextPrimary
                    )

                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(3.dp))
                            .background(if (isOnlineChannel) Color(0xFFEFF6FF) else BigiOrangeLight)
                            .padding(horizontal = 6.dp, vertical = 2.dp)
                    ) {
                        Text(
                            text = channelLabel,
                            color = if (isOnlineChannel) Color(0xFF1D4ED8) else BigiDarkOrange,
                            fontWeight = FontWeight.Bold,
                            fontSize = 9.5.sp
                        )
                    }

                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(3.dp))
                            .background(statusColor.copy(alpha = 0.14f))
                            .padding(horizontal = 6.dp, vertical = 2.dp)
                    ) {
                        Text(
                            text = order.status.uppercase(),
                            color = statusColor,
                            fontWeight = FontWeight.Bold,
                            fontSize = 9.5.sp
                        )
                    }

                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(3.dp))
                            .background(if (order.paymentStatus == "PAID") BigiGreenLight else BigiOrangeLight)
                            .padding(horizontal = 6.dp, vertical = 2.dp)
                    ) {
                        Text(
                            text = "${order.paymentStatus} • ${order.tenderType}",
                            color = if (order.paymentStatus == "PAID") BigiGreen else BigiDarkOrange,
                            fontWeight = FontWeight.Bold,
                            fontSize = 9.5.sp
                        )
                    }
                }

                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = "${order.customerName} • ${order.itemCount} items • ${dateFormat.format(Date(order.createdAt))}",
                    fontSize = 11.5.sp,
                    color = BigiTextSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                if (order.scheduledTime.isNotBlank()) {
                    Text(
                        text = "Scheduled: ${order.scheduledTime}",
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = BigiOrange
                    )
                }
                if (order.deliveryAddress.isNotBlank()) {
                    Text(
                        text = "Deliver to: ${order.deliveryAddress}",
                        fontSize = 11.sp,
                        color = BigiTextSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            Column(horizontalAlignment = Alignment.End) {
                Text(
                    text = "$${"%.2f".format(order.grandTotal)}",
                    fontWeight = FontWeight.Black,
                    fontSize = 15.5.sp,
                    color = BigiDarkOrange
                )
                if (order.isCatering && order.balanceDue > 0.0) {
                    Text(
                        text = "Due: $${"%.2f".format(order.balanceDue)}",
                        fontSize = 10.sp,
                        fontWeight = FontWeight.Bold,
                        color = BigiTextSecondary
                    )
                }
            }
        }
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
            shape = RoundedCornerShape(8.dp),
            modifier = Modifier
                .fillMaxWidth(0.94f)
                .fillMaxHeight(0.88f)
                .padding(10.dp)
                .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(8.dp))
        ) {
            Column(modifier = Modifier.fillMaxSize()) {
                // Header
                Row(
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiLightGray)
                        .border(width = 1.dp, color = BigiBorder)
                        .padding(horizontal = 14.dp, vertical = 10.dp)
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "Order #$numLabel (${order.orderType.uppercase()})",
                            fontWeight = FontWeight.Black,
                            fontSize = 15.sp,
                            color = BigiTextPrimary
                        )
                        Text(
                            text = "${order.customerName} • ${dateFormat.format(Date(order.createdAt))}",
                            fontSize = 12.sp,
                            color = BigiTextSecondary
                        )
                    }

                    IconButton(
                        onClick = onDismiss,
                        modifier = Modifier.size(48.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Close,
                            contentDescription = "Close",
                            tint = BigiTextSecondary,
                            modifier = Modifier.size(22.dp)
                        )
                    }
                }

                // Body: Metadata, Item Thumbnails & Modifiers, Financial Summary
                LazyColumn(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    item {
                        Surface(
                            color = BigiLightGray,
                            shape = RoundedCornerShape(4.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(4.dp))
                                .padding(10.dp)
                        ) {
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(
                                    text = "Channel: ${order.source.uppercase()} • Status: ${order.status.uppercase()} • Payment: ${order.paymentStatus} (${order.tenderType})",
                                    fontSize = 11.5.sp,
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
                                    Text("Scheduled Time: ${order.scheduledTime}", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = BigiDarkOrange)
                                }
                                if (order.deliveryAddress.isNotBlank()) {
                                    Text("Delivery Address: ${order.deliveryAddress}", fontSize = 12.sp, color = BigiTextPrimary)
                                }
                                if (order.driverNote.isNotBlank()) {
                                    Text("Delivery Note: ${order.driverNote}", fontSize = 11.5.sp, color = BigiTextSecondary)
                                }
                                if (order.notes.isNotBlank()) {
                                    Text("Order Notes: ${order.notes}", fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = BigiDarkOrange)
                                }
                            }
                        }
                    }

                    items(order.lines) { line ->
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalAlignment = Alignment.Top,
                            modifier = Modifier
                                .fillMaxWidth()
                                .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(4.dp))
                                .padding(8.dp)
                        ) {
                            Box(
                                contentAlignment = Alignment.Center,
                                modifier = Modifier
                                    .size(44.dp)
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

                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = "${line.quantity}x ${line.name}",
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 13.sp,
                                    color = BigiTextPrimary
                                )
                                line.modifiers.forEach { mod ->
                                    val modPriceText = when {
                                        mod.isVariant && mod.priceMode == "replacement" && mod.price > 0 ->
                                            "${mod.name} ($${"%.2f".format(mod.price)})"
                                        mod.price > 0 -> "${mod.name} (+$${"%.2f".format(mod.price)})"
                                        else -> mod.name
                                    }
                                    Text(
                                        text = "- $modPriceText",
                                        fontSize = 11.sp,
                                        color = BigiTextSecondary
                                    )
                                }
                                if (line.notes.isNotBlank()) {
                                    Text(
                                        text = "Prep: ${line.notes}",
                                        fontSize = 11.sp,
                                        color = BigiDarkOrange
                                    )
                                }
                            }

                            Text(
                                text = "$${"%.2f".format(line.lineTotal)}",
                                fontWeight = FontWeight.Bold,
                                fontSize = 13.sp,
                                color = BigiTextPrimary
                            )
                        }
                    }

                    // Order Financial Breakdown Card
                    item {
                        Surface(
                            color = BigiLightGray,
                            shape = RoundedCornerShape(4.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(4.dp))
                                .padding(10.dp)
                        ) {
                            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                OrderMoneyRow("Subtotal", order.baseSubtotal)
                                if (order.discountTotal > 0.0) {
                                    OrderMoneyRow("Discount", -order.discountTotal, BigiGreen)
                                }
                                OrderMoneyRow("Sales Tax", order.salesTax)
                                if (order.tipAmount > 0.0) {
                                    OrderMoneyRow("Customer Tip", order.tipAmount, BigiOrange)
                                }
                                HorizontalDivider(color = BigiBorder, modifier = Modifier.padding(vertical = 3.dp))
                                OrderMoneyRow("Grand Total", order.grandTotal, BigiDarkOrange, isBold = true)
                                if (order.isCatering) {
                                    OrderMoneyRow("Deposit Paid", order.depositPaid, BigiGreen)
                                    OrderMoneyRow("Remaining Balance Due", order.balanceDue, BigiTextPrimary, isBold = true)
                                }
                            }
                        }
                    }
                }

                // Footer Actions: Fulfillment Transitions ONLY (never re-charges paid orders)
                val scrollRow = rememberScrollState()
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiLightGray)
                        .border(width = 1.dp, color = BigiBorder)
                        .horizontalScroll(scrollRow)
                        .padding(horizontal = 14.dp, vertical = 10.dp)
                ) {
                    Button(
                        onClick = { onUpdateStatus("preparing") },
                        colors = ButtonDefaults.buttonColors(containerColor = BigiOrange),
                        shape = RoundedCornerShape(4.dp),
                        modifier = Modifier.height(44.dp)
                    ) {
                        Text(text = "Preparing", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Color.White)
                    }

                    Button(
                        onClick = { onUpdateStatus("ready") },
                        colors = ButtonDefaults.buttonColors(containerColor = BigiGreen),
                        shape = RoundedCornerShape(4.dp),
                        modifier = Modifier.height(44.dp)
                    ) {
                        Text(text = "Mark Ready", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Color.White)
                    }

                    Button(
                        onClick = { onUpdateStatus("completed") },
                        colors = ButtonDefaults.buttonColors(containerColor = BigiCharcoal),
                        shape = RoundedCornerShape(4.dp),
                        modifier = Modifier.height(44.dp)
                    ) {
                        Text(text = "Completed", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Color.White)
                    }

                    OutlinedButton(
                        onClick = { onUpdateStatus("canceled") },
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = BigiRed),
                        shape = RoundedCornerShape(4.dp),
                        modifier = Modifier.height(44.dp)
                    ) {
                        Text(text = "Cancel Order", fontSize = 12.sp, fontWeight = FontWeight.Bold)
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
            fontSize = if (isBold) 13.5.sp else 12.sp,
            fontWeight = if (isBold) FontWeight.Black else FontWeight.Medium,
            color = color
        )
        Text(
            text = if (amount < 0) "-$${"%.2f".format(-amount)}" else "$${"%.2f".format(amount)}",
            fontSize = if (isBold) 13.5.sp else 12.sp,
            fontWeight = if (isBold) FontWeight.Black else FontWeight.Bold,
            color = color
        )
    }
}
