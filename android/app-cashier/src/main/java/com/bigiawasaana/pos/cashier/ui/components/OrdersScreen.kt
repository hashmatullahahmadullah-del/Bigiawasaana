package com.bigiawasaana.pos.cashier.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.bigiawasaana.pos.cashier.data.model.PosOrder
import com.bigiawasaana.pos.cashier.ui.theme.*
import java.text.SimpleDateFormat
import java.util.*

@Composable
fun OrdersScreen(
    orders: List<PosOrder>,
    onRefresh: () -> Unit,
    modifier: Modifier = Modifier
) {
    val dateFormat = SimpleDateFormat("h:mm a • MM/dd", Locale.US)

    Surface(
        color = BigiLightGray,
        modifier = modifier.fillMaxSize()
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(16.dp)
        ) {
            // Header Row
            Row(
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp)
            ) {
                Column {
                    Text(
                        text = "Recent Kitchen & POS Orders",
                        fontWeight = FontWeight.Black,
                        fontSize = 17.sp,
                        color = BigiTextPrimary
                    )
                    Text(
                        text = "${orders.size} orders recorded on staging database",
                        fontSize = 12.sp,
                        color = BigiTextSecondary
                    )
                }

                Button(
                    onClick = onRefresh,
                    colors = ButtonDefaults.buttonColors(containerColor = BigiCharcoal),
                    shape = RoundedCornerShape(4.dp),
                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp)
                ) {
                    Icon(Icons.Default.Refresh, contentDescription = "Refresh", modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(text = "Refresh", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                }
            }

            if (orders.isEmpty()) {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier.weight(1f).fillMaxWidth()
                ) {
                    Text(
                        text = "No orders recorded yet.",
                        color = BigiTextSecondary,
                        fontSize = 14.sp
                    )
                }
            } else {
                LazyColumn(
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.weight(1f).fillMaxWidth()
                ) {
                    items(orders, key = { it.orderId }) { order ->
                        OrderRowCard(order = order, dateFormat = dateFormat)
                    }
                }
            }
        }
    }
}

@Composable
private fun OrderRowCard(
    order: PosOrder,
    dateFormat: SimpleDateFormat
) {
    Surface(
        color = BigiSurface,
        shape = RoundedCornerShape(6.dp),
        modifier = Modifier
            .fillMaxWidth()
            .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(6.dp))
            .padding(12.dp)
    ) {
        Row(
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.fillMaxWidth()
        ) {
            Column {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = "#${order.orderId}",
                        fontWeight = FontWeight.Black,
                        fontSize = 13.sp,
                        color = BigiTextPrimary
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(3.dp))
                            .background(BigiOrangeLight)
                            .padding(horizontal = 6.dp, vertical = 2.dp)
                    ) {
                        Text(
                            text = order.orderType.uppercase(),
                            color = BigiDarkOrange,
                            fontWeight = FontWeight.Bold,
                            fontSize = 10.sp
                        )
                    }
                    Spacer(modifier = Modifier.width(6.dp))
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(3.dp))
                            .background(BigiGreenLight)
                            .padding(horizontal = 6.dp, vertical = 2.dp)
                    ) {
                        Text(
                            text = order.tenderType.uppercase(),
                            color = BigiGreen,
                            fontWeight = FontWeight.Bold,
                            fontSize = 10.sp
                        )
                    }
                }
                Spacer(modifier = Modifier.height(3.dp))
                Text(
                    text = "${order.customerName} • ${order.itemCount} items • ${dateFormat.format(Date(order.createdAt))}",
                    fontSize = 11.5.sp,
                    color = BigiTextSecondary
                )
            }

            Text(
                text = "$${"%.2f".format(order.grandTotal)}",
                fontWeight = FontWeight.Black,
                fontSize = 16.sp,
                color = BigiDarkOrange
            )
        }
    }
}
