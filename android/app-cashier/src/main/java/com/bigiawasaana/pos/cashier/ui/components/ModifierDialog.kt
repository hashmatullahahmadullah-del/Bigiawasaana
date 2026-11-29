package com.bigiawasaana.pos.cashier.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Fastfood
import androidx.compose.material.icons.filled.Remove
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
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.bigiawasaana.pos.cashier.data.model.ModifierModalState
import com.bigiawasaana.pos.cashier.data.model.ModifierOption
import com.bigiawasaana.pos.cashier.data.model.PosPricingEngine
import com.bigiawasaana.pos.cashier.ui.theme.*
import com.bigiawasaana.pos.design.BigiSizes
import com.bigiawasaana.pos.design.BigiSpacing
import kotlin.math.roundToLong

@Composable
fun ModifierDialog(
    modalState: ModifierModalState,
    onOptionToggled: (groupName: String, option: ModifierOption, isMulti: Boolean) -> Unit,
    onQuantityChanged: (Int) -> Unit,
    onNotesChanged: (String) -> Unit,
    onCancel: () -> Unit,
    onConfirm: () -> Unit
) {
    val context = LocalContext.current
    val item = modalState.item
    val isEditing = modalState.editingLineId != null

    val pricing = remember(item, modalState.selectedOptions, modalState.quantity) {
        PosPricingEngine.resolveConfiguredLine(item, modalState.selectedOptions, modalState.quantity)
    }
    val unitPrice = pricing.unitPrice
    val grandTotal = pricing.lineTotal

    Dialog(
        onDismissRequest = onCancel,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(
            color = BigiSurface,
            shape = RoundedCornerShape(BigiSizes.RadiusMd),
            modifier = Modifier
                .fillMaxWidth(0.94f)
                .fillMaxHeight(0.92f)
                .widthIn(max = 680.dp)
                .padding(BigiSpacing.sm)
                .imePadding()
                .border(width = 1.dp, color = BigiBorderDark, shape = RoundedCornerShape(BigiSizes.RadiusMd))
        ) {
            Column(modifier = Modifier.fillMaxSize()) {
                // Header
                Row(
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiSurface)
                        .border(width = 1.dp, color = BigiBorder)
                        .padding(horizontal = BigiSpacing.lg, vertical = BigiSpacing.md)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(BigiSpacing.md),
                        modifier = Modifier.weight(1f)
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
                                modifier = Modifier.size(22.dp)
                            )
                            if (item.img.isNotBlank()) {
                                AsyncImage(
                                    model = ImageRequest.Builder(context)
                                        .data(item.img)
                                        .crossfade(false)
                                        .build(),
                                    contentDescription = item.name,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier.fillMaxSize()
                                )
                            }
                        }

                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = if (isEditing) "Edit: ${item.name}" else item.name,
                                fontWeight = FontWeight.Bold,
                                fontSize = 15.sp,
                                color = BigiTextPrimary,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = "Unit Price: $${"%.2f".format(unitPrice)}",
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Bold,
                                color = BigiAccessibleOrange,
                                maxLines = 1
                            )
                        }
                    }

                    IconButton(
                        onClick = onCancel,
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

                // Modifier & Variant Groups
                LazyColumn(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .padding(horizontal = BigiSpacing.lg, vertical = BigiSpacing.md),
                    verticalArrangement = Arrangement.spacedBy(BigiSpacing.lg)
                ) {
                    items(item.modifiers) { group ->
                        val selectedInGroup = modalState.selectedOptions[group.name] ?: emptyList()
                        val isReplacement = group.usesReplacementPricing()

                        Column(modifier = Modifier.fillMaxWidth()) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                                modifier = Modifier.padding(bottom = BigiSpacing.sm)
                            ) {
                                Text(
                                    text = group.name.uppercase(),
                                    fontWeight = FontWeight.Black,
                                    fontSize = 12.sp,
                                    color = BigiTextPrimary,
                                    letterSpacing = 0.5.sp
                                )
                                Box(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                        .background(if (group.required) BigiCharcoal else BigiLightGray)
                                        .padding(horizontal = 6.dp, vertical = 2.dp)
                                ) {
                                    Text(
                                        text = if (group.required) "REQUIRED" else "OPTIONAL",
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 10.sp,
                                        color = if (group.required) Color.White else BigiTextSecondary
                                    )
                                }
                            }

                            val chunkSize = if (group.options.any { it.name.length > 20 }) 1 else 2
                            val rows = group.options.chunked(chunkSize)
                            Column(verticalArrangement = Arrangement.spacedBy(BigiSpacing.sm)) {
                                rows.forEach { rowOpts ->
                                    Row(
                                        horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        rowOpts.forEach { opt ->
                                            val isSelected = selectedInGroup.any { sel ->
                                                if (sel.optionIndex >= 0 && opt.optionIndex >= 0) {
                                                    sel.optionIndex == opt.optionIndex && sel.name == opt.name
                                                } else {
                                                    sel.name == opt.name &&
                                                        (sel.price * 100.0).roundToLong() == (opt.price * 100.0).roundToLong()
                                                }
                                            }
                                            val priceLabel = when {
                                                isReplacement && opt.price > 0.0 -> "$${"%.2f".format(opt.price)}"
                                                opt.price > 0.0 -> "+$${"%.2f".format(opt.price)}"
                                                else -> "Included"
                                            }
                                            // SOLID opaque selection style (Accessible Orange background + white text + check mark)
                                            Box(
                                                modifier = Modifier
                                                    .weight(1f)
                                                    .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                                                    .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                                    .background(if (isSelected) BigiAccessibleOrange else BigiSurface)
                                                    .border(
                                                        width = if (isSelected) 2.dp else 1.dp,
                                                        color = if (isSelected) BigiAccessibleOrange else BigiBorder,
                                                        shape = RoundedCornerShape(BigiSizes.RadiusSm)
                                                    )
                                                    .clickable {
                                                        onOptionToggled(group.name, opt, group.multi)
                                                    }
                                                    .padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.sm),
                                                contentAlignment = Alignment.CenterStart
                                            ) {
                                                Row(
                                                    horizontalArrangement = Arrangement.SpaceBetween,
                                                    verticalAlignment = Alignment.CenterVertically,
                                                    modifier = Modifier.fillMaxWidth()
                                                ) {
                                                    Row(
                                                        verticalAlignment = Alignment.CenterVertically,
                                                        modifier = Modifier.weight(1f).padding(end = BigiSpacing.sm)
                                                    ) {
                                                        if (isSelected) {
                                                            Icon(
                                                                imageVector = Icons.Default.Check,
                                                                contentDescription = null,
                                                                tint = Color.White,
                                                                modifier = Modifier.size(16.dp)
                                                            )
                                                            Spacer(modifier = Modifier.width(BigiSpacing.xs))
                                                        }
                                                        Text(
                                                            text = opt.name,
                                                            fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Medium,
                                                            fontSize = 13.sp,
                                                            color = if (isSelected) Color.White else BigiTextPrimary
                                                        )
                                                    }
                                                    Text(
                                                        text = priceLabel,
                                                        fontSize = 12.sp,
                                                        fontWeight = FontWeight.Bold,
                                                        color = when {
                                                            isSelected -> Color.White
                                                            opt.price > 0.0 -> BigiAccessibleOrange
                                                            else -> BigiTextSecondary
                                                        },
                                                        maxLines = 1,
                                                        softWrap = false
                                                    )
                                                }
                                            }
                                        }
                                        if (rowOpts.size < chunkSize) {
                                            Spacer(modifier = Modifier.weight(1f))
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Kitchen Prep Notes
                    item {
                        Column(modifier = Modifier.fillMaxWidth()) {
                            Text(
                                text = "KITCHEN PREP NOTES / SPECIAL REQUESTS",
                                fontWeight = FontWeight.Bold,
                                fontSize = 11.sp,
                                color = BigiTextSecondary,
                                letterSpacing = 0.5.sp
                            )
                            Spacer(modifier = Modifier.height(BigiSpacing.xs))
                            OutlinedTextField(
                                value = modalState.notes,
                                onValueChange = onNotesChanged,
                                placeholder = {
                                    Text("e.g. extra crispy, sauce on side, no onions...", fontSize = 12.5.sp, color = BigiTextSecondary)
                                },
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .defaultMinSize(minHeight = 52.dp),
                                textStyle = LocalTextStyle.current.copy(fontSize = 13.sp, color = BigiTextPrimary)
                            )
                        }
                    }
                }

                // Footer: 48dp Stepper + Primary Action
                Row(
                    horizontalArrangement = Arrangement.spacedBy(BigiSpacing.md),
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiSurface)
                        .border(width = 1.dp, color = BigiBorder)
                        .padding(horizontal = BigiSpacing.lg, vertical = BigiSpacing.md)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                            .background(BigiLightGray)
                            .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                    ) {
                        IconButton(
                            onClick = { onQuantityChanged(modalState.quantity - 1) },
                            modifier = Modifier.size(BigiSizes.TouchTargetMin)
                        ) {
                            Icon(Icons.Default.Remove, contentDescription = "Decrease quantity", tint = BigiTextPrimary, modifier = Modifier.size(18.dp))
                        }
                        Text(
                            text = "${modalState.quantity}",
                            fontWeight = FontWeight.Black,
                            fontSize = 15.sp,
                            color = BigiTextPrimary,
                            modifier = Modifier.padding(horizontal = BigiSpacing.sm)
                        )
                        IconButton(
                            onClick = { onQuantityChanged(modalState.quantity + 1) },
                            modifier = Modifier.size(BigiSizes.TouchTargetMin)
                        ) {
                            Icon(Icons.Default.Add, contentDescription = "Increase quantity", tint = BigiTextPrimary, modifier = Modifier.size(18.dp))
                        }
                    }

                    Button(
                        onClick = onConfirm,
                        colors = ButtonDefaults.buttonColors(containerColor = BigiAccessibleOrange),
                        shape = RoundedCornerShape(BigiSizes.RadiusSm),
                        contentPadding = PaddingValues(horizontal = BigiSpacing.lg, vertical = BigiSpacing.sm),
                        modifier = Modifier
                            .weight(1f)
                            .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                    ) {
                        Text(
                            text = if (isEditing) "Update Ticket ($${"%.2f".format(grandTotal)})" else "Add to Ticket ($${"%.2f".format(grandTotal)})",
                            fontWeight = FontWeight.Black,
                            fontSize = 14.sp,
                            color = Color.White,
                            maxLines = 1,
                            softWrap = false
                        )
                    }
                }
            }
        }
    }
}
