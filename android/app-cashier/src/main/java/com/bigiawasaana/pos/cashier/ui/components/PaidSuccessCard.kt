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
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.bigiawasaana.pos.cashier.ui.theme.*

@Composable
fun PaidSuccessCard(
    paidMethod: String,
    grandTotal: Double,
    orderId: String?,
    onStartNewTicket: () -> Unit,
    modifier: Modifier = Modifier
) {
    Surface(
        color = BigiGreenLight,
        shape = RoundedCornerShape(6.dp),
        modifier = modifier
            .fillMaxWidth()
            .border(width = 1.5.dp, color = BigiGreen, shape = RoundedCornerShape(6.dp))
            .padding(horizontal = 10.dp, vertical = 8.dp)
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
                    modifier = Modifier.size(18.dp)
                )
                Spacer(modifier = Modifier.width(6.dp))
                Text(
                    text = "PAID: $${"%.2f".format(grandTotal)} ($paidMethod)",
                    color = BigiGreen,
                    fontWeight = FontWeight.Black,
                    fontSize = 14.sp
                )
            }

            if (!orderId.isNullOrBlank()) {
                Text(
                    text = "Order #$orderId • Kitchen Dispatched",
                    color = BigiTextSecondary,
                    fontWeight = FontWeight.Medium,
                    fontSize = 10.5.sp
                )
            }

            Spacer(modifier = Modifier.height(6.dp))

            Button(
                onClick = onStartNewTicket,
                colors = ButtonDefaults.buttonColors(containerColor = BigiGreen),
                shape = RoundedCornerShape(4.dp),
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(44.dp)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = "Next Customer / Start Ticket",
                        fontWeight = FontWeight.Black,
                        fontSize = 13.5.sp,
                        color = Color.White
                    )
                    Spacer(modifier = Modifier.width(6.dp))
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
