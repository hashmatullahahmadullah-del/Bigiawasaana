package com.bigiawasaana.pos.cashier.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PlayArrow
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
import com.bigiawasaana.pos.cashier.data.model.HeldTicket
import com.bigiawasaana.pos.cashier.ui.theme.*
import java.text.SimpleDateFormat
import java.util.*

@Composable
fun HeldOrdersScreen(
    drafts: List<HeldTicket>,
    onResumeOrder: (HeldTicket) -> Unit,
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
                        text = "Held Orders / Parked Tickets",
                        fontWeight = FontWeight.Black,
                        fontSize = 17.sp,
                        color = BigiTextPrimary
                    )
                    Text(
                        text = "${drafts.size} tickets currently held",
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

            if (drafts.isEmpty()) {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier.weight(1f).fillMaxWidth()
                ) {
                    Text(
                        text = "No held tickets. Park an active cart from the Register to hold it.",
                        color = BigiTextSecondary,
                        fontSize = 14.sp
                    )
                }
            } else {
                LazyColumn(
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.weight(1f).fillMaxWidth()
                ) {
                    items(drafts, key = { it.draftId }) { draft ->
                        HeldOrderCard(
                            draft = draft,
                            dateFormat = dateFormat,
                            onResume = { onResumeOrder(draft) }
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun HeldOrderCard(
    draft: HeldTicket,
    dateFormat: SimpleDateFormat,
    onResume: () -> Unit
) {
    Surface(
        color = BigiSurface,
        shape = RoundedCornerShape(6.dp),
        modifier = Modifier
            .fillMaxWidth()
            .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(6.dp))
            .padding(14.dp)
    ) {
        Row(
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.fillMaxWidth()
        ) {
            Column {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = draft.customerName,
                        fontWeight = FontWeight.Bold,
                        fontSize = 14.sp,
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
                            text = draft.orderType.uppercase(),
                            color = BigiDarkOrange,
                            fontWeight = FontWeight.Bold,
                            fontSize = 10.sp
                        )
                    }
                }
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = "${draft.itemCount} items • $${"%.2f".format(draft.grandTotal)} • Held at ${dateFormat.format(Date(draft.createdAt))}",
                    fontSize = 12.sp,
                    color = BigiTextSecondary
                )
                if (draft.notes.isNotBlank()) {
                    Text(
                        text = "Note: ${draft.notes}",
                        fontSize = 11.sp,
                        color = BigiTextSecondary,
                        fontStyle = androidx.compose.ui.text.font.FontStyle.Italic
                    )
                }
            }

            Button(
                onClick = onResume,
                colors = ButtonDefaults.buttonColors(containerColor = BigiOrange),
                shape = RoundedCornerShape(4.dp),
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(text = "Resume", fontWeight = FontWeight.Bold, fontSize = 12.sp, color = Color.White)
                    Spacer(modifier = Modifier.width(4.dp))
                    Icon(Icons.Default.PlayArrow, contentDescription = null, modifier = Modifier.size(16.dp))
                }
            }
        }
    }
}
