package com.bigiawasaana.pos.cashier.ui.components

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
import com.bigiawasaana.pos.cashier.ui.theme.*
import com.bigiawasaana.pos.design.BigiSizes
import com.bigiawasaana.pos.design.BigiSpacing

@Composable
fun PaidSuccessCard(
    paidMethod: String,
    grandTotal: Double,
    orderId: String?,
    onStartNewTicket: () -> Unit,
    modifier: Modifier = Modifier
) {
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
                    paidMethod.contains("Square", ignoreCase = true) -> "Square Card"
                    else -> paidMethod
                }
                Text(
                    text = "PAID: $${"%.2f".format(grandTotal)} ($conciseMethod)",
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
