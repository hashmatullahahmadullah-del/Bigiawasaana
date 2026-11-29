package com.bigiawasaana.pos.cashier.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Fastfood
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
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
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.bigiawasaana.pos.cashier.data.model.HeldTicket
import com.bigiawasaana.pos.cashier.ui.theme.*
import com.bigiawasaana.pos.design.BigiSizes
import com.bigiawasaana.pos.design.BigiSpacing
import java.text.SimpleDateFormat
import java.util.*

@Composable
fun HeldOrdersScreen(
    drafts: List<HeldTicket>,
    onResumeOrder: (HeldTicket) -> Unit,
    onRefresh: () -> Unit,
    modifier: Modifier = Modifier
) {
    val dateFormat = remember { SimpleDateFormat("h:mm a • MM/dd", Locale.US) }

    Surface(
        color = BigiLightGray,
        modifier = modifier.fillMaxSize()
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(BigiSpacing.lg)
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
                        text = "Held Orders / Parked Tickets",
                        fontWeight = FontWeight.Black,
                        fontSize = 17.sp,
                        color = BigiTextPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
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
                    shape = RoundedCornerShape(BigiSizes.RadiusSm),
                    contentPadding = PaddingValues(horizontal = BigiSpacing.md, vertical = BigiSpacing.sm),
                    modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                ) {
                    Icon(Icons.Default.Refresh, contentDescription = "Refresh", modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(BigiSpacing.xs))
                    Text(text = "Refresh", fontSize = 12.5.sp, fontWeight = FontWeight.Bold)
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
                    verticalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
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
    val context = LocalContext.current
    Surface(
        color = BigiSurface,
        shape = RoundedCornerShape(BigiSizes.RadiusMd),
        modifier = Modifier
            .fillMaxWidth()
            .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusMd))
    ) {
        Row(
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .padding(BigiSpacing.md)
        ) {
            Column(
                verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                modifier = Modifier.weight(1f).padding(end = BigiSpacing.md)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = draft.customerName,
                        fontWeight = FontWeight.Bold,
                        fontSize = 14.sp,
                        color = BigiTextPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false)
                    )
                    Spacer(modifier = Modifier.width(BigiSpacing.sm))
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                            .background(BigiAccessibleOrange)
                            .padding(horizontal = 6.dp, vertical = 2.dp)
                    ) {
                        Text(
                            text = draft.orderType.uppercase(),
                            color = Color.White,
                            fontWeight = FontWeight.Bold,
                            fontSize = 10.sp
                        )
                    }
                }

                Text(
                    text = "${draft.itemCount} items • $${"%.2f".format(draft.grandTotal)} • Held at ${dateFormat.format(Date(draft.createdAt))}",
                    fontSize = 12.sp,
                    color = BigiTextSecondary,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )

                if (draft.lines.isNotEmpty()) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs)
                    ) {
                        draft.lines.take(3).forEach { line ->
                            Box(
                                contentAlignment = Alignment.Center,
                                modifier = Modifier
                                    .size(34.dp)
                                    .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                    .background(BigiLightGray)
                                    .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Fastfood,
                                    contentDescription = null,
                                    tint = BigiTextSecondary,
                                    modifier = Modifier.size(14.dp)
                                )
                                if (line.img.isNotBlank()) {
                                    AsyncImage(
                                        model = ImageRequest.Builder(context).data(line.img).crossfade(false).build(),
                                        contentDescription = line.name,
                                        contentScale = ContentScale.Crop,
                                        modifier = Modifier.fillMaxSize()
                                    )
                                }
                            }
                        }
                        Text(
                            text = draft.lines.joinToString(", ") { "${it.quantity}x ${it.name}" },
                            fontSize = 11.5.sp,
                            color = BigiTextSecondary,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f)
                        )
                    }
                }
                if (draft.notes.isNotBlank()) {
                    Text(
                        text = "Note: ${draft.notes}",
                        fontSize = 11.5.sp,
                        color = BigiAccessibleOrange,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            Button(
                onClick = onResume,
                colors = ButtonDefaults.buttonColors(containerColor = BigiAccessibleOrange),
                shape = RoundedCornerShape(BigiSizes.RadiusSm),
                contentPadding = PaddingValues(horizontal = BigiSpacing.lg, vertical = BigiSpacing.sm),
                modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(text = "Resume", fontWeight = FontWeight.Bold, fontSize = 13.sp, color = Color.White)
                    Spacer(modifier = Modifier.width(BigiSpacing.xs))
                    Icon(Icons.Default.PlayArrow, contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
                }
            }
        }
    }
}
