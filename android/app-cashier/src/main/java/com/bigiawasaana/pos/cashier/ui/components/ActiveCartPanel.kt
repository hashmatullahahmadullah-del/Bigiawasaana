package com.bigiawasaana.pos.cashier.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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
    pendingPromotion: PromotionRequest?,
    isPaid: Boolean,
    paidMethod: String?,
    completedOrderId: String?,
    isChargingOnPixel: Boolean,
    onOrderTypeChanged: (OrderType) -> Unit,
    onCustomerNameChanged: (String) -> Unit,
    onQuantityChanged: (String, Int) -> Unit,
    onRemoveLine: (String) -> Unit,
    onChargeOnPixel: () -> Unit,
    onOpenCashTender: () -> Unit,
    onHoldOrder: () -> Unit,
    onClearCart: () -> Unit,
    onApprovePromotion: () -> Unit,
    onRejectPromotion: () -> Unit,
    onStartNewTicket: () -> Unit,
    modifier: Modifier = Modifier
) {
    var orderTypeExpanded by remember { mutableStateOf(false) }

    Surface(
        color = BigiSurface,
        modifier = modifier
            .fillMaxHeight()
            .border(width = 1.dp, color = BigiBorder)
    ) {
        Column(
            modifier = Modifier.fillMaxSize()
        ) {
            // TOP BAR: Order Type Dropdown + Customer Name
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .background(BigiLightGray)
                    .border(width = 1.dp, color = BigiBorder)
                    .padding(horizontal = 10.dp, vertical = 6.dp)
            ) {
                // Compact Order Type Dropdown
                Box(
                    modifier = Modifier.width(130.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(32.dp)
                            .clip(RoundedCornerShape(4.dp))
                            .background(BigiSurface)
                            .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(4.dp))
                            .clickable { orderTypeExpanded = true }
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
                                fontSize = 11.5.sp,
                                color = BigiTextPrimary
                            )
                            Icon(
                                imageVector = Icons.Default.ArrowDropDown,
                                contentDescription = null,
                                tint = BigiMediumGray,
                                modifier = Modifier.size(16.dp)
                            )
                        }
                    }

                    DropdownMenu(
                        expanded = orderTypeExpanded,
                        onDismissRequest = { orderTypeExpanded = false },
                        modifier = Modifier.background(BigiSurface)
                    ) {
                        OrderType.values().forEach { ot ->
                            DropdownMenuItem(
                                text = {
                                    Text(
                                        text = ot.label,
                                        fontWeight = if (ot == orderType) FontWeight.Bold else FontWeight.Medium,
                                        color = if (ot == orderType) BigiOrange else BigiTextPrimary,
                                        fontSize = 12.sp
                                    )
                                },
                                onClick = {
                                    onOrderTypeChanged(ot)
                                    orderTypeExpanded = false
                                }
                            )
                        }
                    }
                }

                // Customer Name Input
                OutlinedTextField(
                    value = customerName,
                    onValueChange = onCustomerNameChanged,
                    placeholder = { Text("Guest Name", fontSize = 11.sp, color = BigiMediumGray) },
                    singleLine = true,
                    modifier = Modifier
                        .weight(1f)
                        .height(34.dp),
                    textStyle = LocalTextStyle.current.copy(
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.Medium,
                        color = BigiTextPrimary
                    )
                )
            }

            // MIDDLE: Cart Items List (or Empty State)
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
            ) {
                if (cartLines.isEmpty()) {
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier.fillMaxSize().padding(16.dp)
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Icon(
                                imageVector = Icons.Default.ShoppingCart,
                                contentDescription = null,
                                tint = BigiMediumGray.copy(alpha = 0.5f),
                                modifier = Modifier.size(40.dp)
                            )
                            Spacer(modifier = Modifier.height(8.dp))
                            Text(
                                text = "Ticket is empty",
                                color = BigiTextSecondary,
                                fontWeight = FontWeight.Bold,
                                fontSize = 13.sp
                            )
                            Text(
                                text = "Select dishes on the left to begin order",
                                color = BigiMediumGray,
                                fontSize = 11.sp
                            )
                        }
                    }
                } else {
                    LazyColumn(
                        modifier = Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        items(
                            items = cartLines,
                            key = { it.lineId }
                        ) { line ->
                            CartLineItemRow(
                                line = line,
                                onQuantityChanged = { delta -> onQuantityChanged(line.lineId, delta) },
                                onRemove = { onRemoveLine(line.lineId) }
                            )
                        }
                    }
                }
            }

            // BOTTOM SECTION: Promotion Banner + Financials + Action Controls
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(BigiLightGray)
                    .border(width = 1.dp, color = BigiBorder)
                    .padding(horizontal = 12.dp, vertical = 8.dp)
            ) {
                // Pending Promotion Approval
                if (pendingPromotion != null && pendingPromotion.status == "PENDING_APPROVAL") {
                    PromotionApprovalBanner(
                        promotion = pendingPromotion,
                        onApprove = onApprovePromotion,
                        onReject = onRejectPromotion,
                        modifier = Modifier.padding(bottom = 8.dp)
                    )
                }

                // Financial Summary Rows
                Column(
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    FinancialRow(label = "Subtotal", amount = financials.baseSubtotal)

                    if (financials.discountAmount > 0.0) {
                        FinancialRow(
                            label = if (financials.discountPercent > 0) "Discount (${financials.discountPercent}%)" else "Discount",
                            amount = -financials.discountAmount,
                            textColor = BigiGreen
                        )
                    }

                    FinancialRow(label = "Sales Tax (10.25%)", amount = financials.salesTax)

                    if (customerTipAmount > 0.0) {
                        FinancialRow(
                            label = if (customerTipPercent.isNotBlank()) "Tip ($customerTipPercent)" else "Customer Tip",
                            amount = customerTipAmount,
                            textColor = BigiOrange
                        )
                    }

                    HorizontalDivider(color = BigiBorder, thickness = 1.dp, modifier = Modifier.padding(vertical = 4.dp))

                    // Grand Total
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = "TOTAL",
                            fontWeight = FontWeight.Black,
                            fontSize = 14.sp,
                            color = BigiTextPrimary
                        )
                        Text(
                            text = "$${"%.2f".format(financials.grandTotal)}",
                            fontWeight = FontWeight.Black,
                            fontSize = 19.sp,
                            color = BigiDarkOrange
                        )
                    }
                }

                Spacer(modifier = Modifier.height(10.dp))

                // ACTIONS SECTION
                if (isPaid) {
                    // Paid Card Locks Out Other Payments
                    PaidSuccessCard(
                        paidMethod = paidMethod ?: "Approved",
                        grandTotal = financials.grandTotal,
                        orderId = completedOrderId,
                        onStartNewTicket = onStartNewTicket
                    )
                } else {
                    // 1. Primary Action: Charge on Pixel 8a
                    Button(
                        onClick = onChargeOnPixel,
                        enabled = cartLines.isNotEmpty() && !isChargingOnPixel,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = BigiOrange,
                            disabledContainerColor = BigiMediumGray
                        ),
                        shape = RoundedCornerShape(4.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(42.dp)
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(
                                imageVector = Icons.Default.Smartphone,
                                contentDescription = null,
                                tint = Color.White,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(
                                text = if (isChargingOnPixel) "Waiting for Customer on Pixel 8a..." else "Charge on Pixel 8a ➔",
                                fontWeight = FontWeight.Bold,
                                fontSize = 13.sp,
                                color = Color.White
                            )
                        }
                    }

                    Spacer(modifier = Modifier.height(6.dp))

                    // 2. Secondary Actions: Cash Tender, Hold, Clear
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        // Cash Tender Button
                        Button(
                            onClick = onOpenCashTender,
                            enabled = cartLines.isNotEmpty(),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = BigiCharcoal,
                                disabledContainerColor = BigiMediumGray
                            ),
                            shape = RoundedCornerShape(4.dp),
                            contentPadding = PaddingValues(horizontal = 4.dp, vertical = 2.dp),
                            modifier = Modifier
                                .weight(1f)
                                .height(34.dp)
                        ) {
                            Icon(Icons.Default.Payments, contentDescription = null, modifier = Modifier.size(13.dp))
                            Spacer(modifier = Modifier.width(3.dp))
                            Text(text = "Cash", fontWeight = FontWeight.Bold, fontSize = 11.5.sp, maxLines = 1, softWrap = false)
                        }

                        // Hold Order Button
                        OutlinedButton(
                            onClick = onHoldOrder,
                            enabled = cartLines.isNotEmpty(),
                            shape = RoundedCornerShape(4.dp),
                            contentPadding = PaddingValues(horizontal = 4.dp, vertical = 2.dp),
                            modifier = Modifier
                                .weight(1f)
                                .height(34.dp)
                        ) {
                            Icon(Icons.Default.Pause, contentDescription = null, modifier = Modifier.size(13.dp))
                            Spacer(modifier = Modifier.width(3.dp))
                            Text(text = "Hold", fontWeight = FontWeight.Medium, fontSize = 11.5.sp, maxLines = 1, softWrap = false)
                        }

                        // Clear Button
                        OutlinedButton(
                            onClick = onClearCart,
                            enabled = cartLines.isNotEmpty(),
                            shape = RoundedCornerShape(4.dp),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = BigiRed),
                            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 2.dp),
                            modifier = Modifier.height(34.dp)
                        ) {
                            Icon(Icons.Default.DeleteOutline, contentDescription = null, modifier = Modifier.size(14.dp))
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
    onQuantityChanged: (Int) -> Unit,
    onRemove: () -> Unit,
    modifier: Modifier = Modifier
) {
    Surface(
        color = BigiSurface,
        shape = RoundedCornerShape(4.dp),
        modifier = modifier
            .fillMaxWidth()
            .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(4.dp))
            .padding(8.dp)
    ) {
        Column {
            Row(
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.Top,
                modifier = Modifier.fillMaxWidth()
            ) {
                // Item Name & Unit Price
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = line.name,
                        fontWeight = FontWeight.Bold,
                        fontSize = 12.sp,
                        color = BigiTextPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = "$${"%.2f".format(line.unitPrice)} each",
                        fontSize = 10.5.sp,
                        color = BigiTextSecondary
                    )
                }

                // Line Total & Remove [x]
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = "$${"%.2f".format(line.lineTotal)}",
                        fontWeight = FontWeight.Black,
                        fontSize = 12.5.sp,
                        color = BigiTextPrimary
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Icon(
                        imageVector = Icons.Default.Close,
                        contentDescription = "Remove",
                        tint = BigiMediumGray,
                        modifier = Modifier
                            .size(16.dp)
                            .clickable(onClick = onRemove)
                    )
                }
            }

            // Modifiers Tags
            if (line.modifiers.isNotEmpty()) {
                Spacer(modifier = Modifier.height(3.dp))
                Row(
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    line.modifiers.forEach { mod ->
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(3.dp))
                                .background(BigiLightGray)
                                .padding(horizontal = 4.dp, vertical = 2.dp)
                        ) {
                            Text(
                                text = if (mod.price > 0) "${mod.name} (+$${"%.2f".format(mod.price)})" else mod.name,
                                fontSize = 9.5.sp,
                                color = BigiTextSecondary,
                                fontWeight = FontWeight.Medium
                            )
                        }
                    }
                }
            }

            // Notes
            if (line.notes.isNotBlank()) {
                Spacer(modifier = Modifier.height(2.dp))
                Text(
                    text = "Note: ${line.notes}",
                    fontSize = 10.sp,
                    color = BigiTextSecondary,
                    fontStyle = androidx.compose.ui.text.font.FontStyle.Italic
                )
            }

            Spacer(modifier = Modifier.height(6.dp))

            // Stepper [-] [qty] [+]
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.End,
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .clip(RoundedCornerShape(3.dp))
                        .background(BigiLightGray)
                        .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(3.dp))
                ) {
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .size(26.dp)
                            .clickable { onQuantityChanged(-1) }
                    ) {
                        Icon(Icons.Default.Remove, contentDescription = "Decrease", modifier = Modifier.size(13.dp))
                    }
                    Text(
                        text = "${line.quantity}",
                        fontWeight = FontWeight.Bold,
                        fontSize = 12.sp,
                        modifier = Modifier.padding(horizontal = 8.dp)
                    )
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .size(26.dp)
                            .clickable { onQuantityChanged(1) }
                    ) {
                        Icon(Icons.Default.Add, contentDescription = "Increase", modifier = Modifier.size(13.dp))
                    }
                }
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
        Text(text = label, fontSize = 11.sp, color = textColor)
        Text(
            text = (if (amount < 0) "-$${"%.2f".format(-amount)}" else "$${"%.2f".format(amount)}"),
            fontSize = 11.sp,
            fontWeight = FontWeight.Medium,
            color = textColor
        )
    }
}
