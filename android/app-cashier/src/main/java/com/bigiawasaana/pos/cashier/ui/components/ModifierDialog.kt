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
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.bigiawasaana.pos.cashier.data.model.ModifierModalState
import com.bigiawasaana.pos.cashier.data.model.ModifierOption
import com.bigiawasaana.pos.cashier.ui.theme.*

@Composable
fun ModifierDialog(
    modalState: ModifierModalState,
    onOptionToggled: (groupName: String, option: ModifierOption, isMulti: Boolean) -> Unit,
    onQuantityChanged: (Int) -> Unit,
    onNotesChanged: (String) -> Unit,
    onCancel: () -> Unit,
    onConfirm: () -> Unit
) {
    val item = modalState.item

    // Calculate current preview total
    var extraPrice = 0.0
    modalState.selectedOptions.forEach { (_, opts) ->
        opts.forEach { extraPrice += it.price }
    }
    val unitPrice = item.price + extraPrice
    val grandTotal = unitPrice * modalState.quantity

    Dialog(
        onDismissRequest = onCancel,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(
            color = BigiSurface,
            shape = RoundedCornerShape(8.dp),
            modifier = Modifier
                .width(580.dp)
                .heightIn(max = 520.dp)
                .padding(16.dp)
                .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(8.dp))
        ) {
            Column(
                modifier = Modifier.fillMaxSize()
            ) {
                // Header: Title & Close Button
                Row(
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiLightGray)
                        .padding(horizontal = 16.dp, vertical = 12.dp)
                        .border(width = 1.dp, color = BigiBorder)
                ) {
                    Column {
                        Text(
                            text = item.name,
                            fontWeight = FontWeight.Bold,
                            fontSize = 15.sp,
                            color = BigiTextPrimary
                        )
                        Text(
                            text = "Base price: $${"%.2f".format(item.price)}",
                            fontSize = 12.sp,
                            color = BigiTextSecondary
                        )
                    }

                    Icon(
                        imageVector = Icons.Default.Close,
                        contentDescription = "Close",
                        tint = BigiMediumGray,
                        modifier = Modifier
                            .size(22.dp)
                            .clickable(onClick = onCancel)
                    )
                }

                // Scrollable Groups List
                LazyColumn(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp)
                ) {
                    items(item.modifiers) { group ->
                        val selectedInGroup = modalState.selectedOptions[group.name] ?: emptyList()

                        Column(modifier = Modifier.fillMaxWidth()) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.padding(bottom = 6.dp)
                            ) {
                                Text(
                                    text = group.name.uppercase(),
                                    fontWeight = FontWeight.Black,
                                    fontSize = 11.sp,
                                    color = BigiTextPrimary,
                                    letterSpacing = 0.5.sp
                                )
                                Spacer(modifier = Modifier.width(6.dp))
                                if (group.required) {
                                    Text(
                                        text = "REQUIRED",
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 10.sp,
                                        color = BigiOrange
                                    )
                                } else {
                                    Text(
                                        text = "OPTIONAL",
                                        fontWeight = FontWeight.Medium,
                                        fontSize = 10.sp,
                                        color = BigiMediumGray
                                    )
                                }
                            }

                            // Options Grid / Flow
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                group.options.forEach { opt ->
                                    val isSelected = selectedInGroup.any { it.name == opt.name }
                                    Box(
                                        modifier = Modifier
                                            .weight(1f)
                                            .clip(RoundedCornerShape(4.dp))
                                            .background(if (isSelected) BigiOrangeLight else BigiSurface)
                                            .border(
                                                width = if (isSelected) 1.5.dp else 1.dp,
                                                color = if (isSelected) BigiOrange else BigiBorder,
                                                shape = RoundedCornerShape(4.dp)
                                            )
                                            .clickable {
                                                onOptionToggled(group.name, opt, group.multi)
                                            }
                                            .padding(horizontal = 10.dp, vertical = 8.dp)
                                    ) {
                                        Column {
                                            Text(
                                                text = opt.name,
                                                fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Medium,
                                                fontSize = 12.sp,
                                                color = if (isSelected) BigiDarkOrange else BigiTextPrimary
                                            )
                                            if (opt.price > 0.0) {
                                                Text(
                                                    text = "+$${"%.2f".format(opt.price)}",
                                                    fontSize = 11.sp,
                                                    fontWeight = FontWeight.Bold,
                                                    color = BigiOrange
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Kitchen Prep Notes / Special Request
                    item {
                        Column(modifier = Modifier.fillMaxWidth()) {
                            Text(
                                text = "KITCHEN PREP NOTES / SPECIAL REQUESTS",
                                fontWeight = FontWeight.Bold,
                                fontSize = 11.sp,
                                color = BigiTextSecondary,
                                letterSpacing = 0.5.sp
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            OutlinedTextField(
                                value = modalState.notes,
                                onValueChange = onNotesChanged,
                                placeholder = {
                                    Text("e.g. extra crispy, sauce on side, no onions...", fontSize = 12.sp, color = BigiMediumGray)
                                },
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(56.dp),
                                textStyle = LocalTextStyle.current.copy(fontSize = 12.sp)
                            )
                        }
                    }
                }

                // Footer: Quantity Stepper & Add Button
                Row(
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiLightGray)
                        .padding(horizontal = 16.dp, vertical = 10.dp)
                        .border(width = 1.dp, color = BigiBorder)
                ) {
                    // Quantity Stepper
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .clip(RoundedCornerShape(4.dp))
                            .background(BigiSurface)
                            .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(4.dp))
                    ) {
                        IconButton(
                            onClick = { onQuantityChanged(modalState.quantity - 1) },
                            modifier = Modifier.size(32.dp)
                        ) {
                            Icon(Icons.Default.Remove, contentDescription = "Decrease", modifier = Modifier.size(16.dp))
                        }
                        Text(
                            text = "${modalState.quantity}",
                            fontWeight = FontWeight.Bold,
                            fontSize = 14.sp,
                            modifier = Modifier.padding(horizontal = 10.dp)
                        )
                        IconButton(
                            onClick = { onQuantityChanged(modalState.quantity + 1) },
                            modifier = Modifier.size(32.dp)
                        ) {
                            Icon(Icons.Default.Add, contentDescription = "Increase", modifier = Modifier.size(16.dp))
                        }
                    }

                    // Add Button
                    Button(
                        onClick = onConfirm,
                        colors = ButtonDefaults.buttonColors(containerColor = BigiOrange),
                        shape = RoundedCornerShape(4.dp),
                        contentPadding = PaddingValues(horizontal = 20.dp, vertical = 8.dp)
                    ) {
                        Text(
                            text = "Add to Ticket • $${"%.2f".format(grandTotal)}",
                            fontWeight = FontWeight.Bold,
                            fontSize = 13.sp,
                            color = Color.White
                        )
                    }
                }
            }
        }
    }
}
