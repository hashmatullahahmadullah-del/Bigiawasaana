package com.bigiawasaana.pos.cashier.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.FastForward
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.bigiawasaana.pos.cashier.data.model.SplitTenderRecord
import com.bigiawasaana.pos.cashier.ui.theme.*
import com.bigiawasaana.pos.design.BigiSizes
import com.bigiawasaana.pos.design.BigiSpacing

@Composable
fun PaidSuccessCard(
    paidMethod: String,
    grandTotal: Double,
    orderId: String?,
    tenders: List<SplitTenderRecord> = emptyList(),
    onStartNewTicket: () -> Unit,
    modifier: Modifier = Modifier
) {
    val activeTenders = tenders.filter { it.status == "CAPTURED" || it.status == "AUTHORIZED" }
    val receiptTotalPaid = if (activeTenders.isNotEmpty()) {
        activeTenders.sumOf { it.totalChargedCents } / 100.0
    } else {
        grandTotal
    }

    Surface(
        color = BigiSurface,
        shape = RoundedCornerShape(BigiSizes.RadiusMd),
        modifier = modifier
            .fillMaxWidth()
            .border(width = 2.dp, color = BigiGreen, shape = RoundedCornerShape(BigiSizes.RadiusMd))
            .padding(BigiSpacing.md)
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            modifier = Modifier.fillMaxWidth()
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.Center
            ) {
                Icon(
                    imageVector = Icons.Default.CheckCircle,
                    contentDescription = null,
                    tint = BigiGreen,
                    modifier = Modifier.size(20.dp)
                )
                Spacer(modifier = Modifier.width(BigiSpacing.xs))
                val conciseMethod = when {
                    activeTenders.size > 1 -> "Split (${activeTenders.size} Tenders)"
                    paidMethod.contains("Square", ignoreCase = true) -> "Square Card"
                    else -> paidMethod
                }
                Text(
                    text = "PAID: $${"%.2f".format(receiptTotalPaid)} ($conciseMethod)",
                    color = BigiGreen,
                    fontWeight = FontWeight.Black,
                    fontSize = 14.5.sp,
                    maxLines = 2,
                    softWrap = true,
                    overflow = TextOverflow.Ellipsis
                )
            }

            if (!orderId.isNullOrBlank()) {
                Spacer(modifier = Modifier.height(BigiSpacing.xs))
                Text(
                    text = "Order #$orderId • Kitchen Dispatched",
                    color = BigiTextSecondary,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 11.5.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }

            if (activeTenders.isNotEmpty()) {
                Spacer(modifier = Modifier.height(BigiSpacing.xs))
                Column(
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiLightGray, RoundedCornerShape(BigiSizes.RadiusSm))
                        .border(1.dp, BigiBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                        .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
                ) {
                    activeTenders.forEach { t ->
                        val methodTitle = when {
                            t.type == "CASH" -> "Cash"
                            t.cardBrand.isNotBlank() && t.last4.isNotBlank() -> "${t.cardBrand} ending in ${t.last4}"
                            t.label.isNotBlank() -> t.label
                            else -> "Card"
                        }
                        val amountText = buildString {
                            append("$${"%.2f".format(t.appliedAmountCents / 100.0)}")
                            if (t.tipAmountCents > 0L && t.tipAmountCents != t.frozenTipShareCents) {
                                append(" (+$${"%.2f".format(t.tipAmountCents / 100.0)} tip)")
                            }
                            if (t.changeDueCents > 0L) {
                                append(" (Chg $${"%.2f".format(t.changeDueCents / 100.0)})")
                            }
                        }
                        Row(
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                text = methodTitle,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = BigiTextPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f)
                            )
                            Text(
                                text = amountText,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold,
                                color = BigiTextPrimary,
                                maxLines = 1,
                                softWrap = false
                            )
                        }
                    }
                    HorizontalDivider(color = BigiBorder, modifier = Modifier.padding(vertical = 2.dp))
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("BALANCE DUE", fontSize = 11.sp, fontWeight = FontWeight.Black, color = BigiGreen)
                        Text("$0.00", fontSize = 11.sp, fontWeight = FontWeight.Black, color = BigiGreen)
                    }
                }
            }

            Spacer(modifier = Modifier.height(BigiSpacing.sm))

            Button(
                onClick = onStartNewTicket,
                colors = ButtonDefaults.buttonColors(containerColor = BigiGreen),
                shape = RoundedCornerShape(BigiSizes.RadiusSm),
                contentPadding = PaddingValues(horizontal = BigiSpacing.lg, vertical = BigiSpacing.sm),
                modifier = Modifier
                    .fillMaxWidth()
                    .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = "Next Customer / Start Ticket",
                        fontWeight = FontWeight.Black,
                        fontSize = 14.sp,
                        color = Color.White,
                        maxLines = 1,
                        softWrap = false
                    )
                    Spacer(modifier = Modifier.width(BigiSpacing.sm))
                    Icon(
                        imageVector = Icons.Default.FastForward,
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(16.dp)
                    )
                }
            }
        }
    }
}
