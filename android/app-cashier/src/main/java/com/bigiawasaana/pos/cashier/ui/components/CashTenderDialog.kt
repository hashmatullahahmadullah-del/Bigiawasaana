package com.bigiawasaana.pos.cashier.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Payments
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.bigiawasaana.pos.cashier.ui.theme.*
import com.bigiawasaana.pos.design.BigiSizes
import com.bigiawasaana.pos.design.BigiSpacing

@Composable
fun CashTenderDialog(
    grandTotal: Double,
    cashReceived: Double,
    changeDue: Double,
    onCashReceivedChanged: (Double) -> Unit,
    onCompleteCashPayment: () -> Unit,
    onDismiss: () -> Unit
) {
    var rawInput by remember { mutableStateOf(if (cashReceived > 0) "%.2f".format(cashReceived) else "%.2f".format(grandTotal)) }
    val isSufficient = cashReceived >= grandTotal && changeDue >= 0.0

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(
            color = BigiSurface,
            shape = RoundedCornerShape(BigiSizes.RadiusMd),
            modifier = Modifier
                .fillMaxWidth(0.92f)
                .widthIn(max = 440.dp)
                .imePadding()
                .border(width = 1.dp, color = BigiBorderDark, shape = RoundedCornerShape(BigiSizes.RadiusMd))
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(BigiSpacing.lg)
            ) {
                Row(
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(
                            imageVector = Icons.Default.Payments,
                            contentDescription = null,
                            tint = BigiGreen,
                            modifier = Modifier.size(22.dp)
                        )
                        Spacer(modifier = Modifier.width(BigiSpacing.sm))
                        Text(
                            text = "Cash Tender",
                            fontWeight = FontWeight.Bold,
                            fontSize = 17.sp,
                            color = BigiTextPrimary
                        )
                    }

                    IconButton(
                        onClick = onDismiss,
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

                Spacer(modifier = Modifier.height(BigiSpacing.md))

                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                        .background(BigiLightGray)
                        .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                        .padding(BigiSpacing.md)
                ) {
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = "AMOUNT DUE",
                            fontWeight = FontWeight.Bold,
                            fontSize = 12.sp,
                            color = BigiTextSecondary
                        )
                        Text(
                            text = "$${"%.2f".format(grandTotal)}",
                            fontWeight = FontWeight.Black,
                            fontSize = 19.sp,
                            color = BigiAccessibleOrange,
                            maxLines = 1,
                            softWrap = false
                        )
                    }
                }

                Spacer(modifier = Modifier.height(BigiSpacing.md))

                Row(
                    horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    val bills = listOf(
                        Pair("Exact", grandTotal),
                        Pair("$20", 20.0),
                        Pair("$40", 40.0),
                        Pair("$50", 50.0),
                        Pair("$100", 100.0)
                    )

                    bills.forEach { (label, amount) ->
                        if (amount >= grandTotal || label == "Exact") {
                            Box(
                                contentAlignment = Alignment.Center,
                                modifier = Modifier
                                    .weight(1f)
                                    .defaultMinSize(minHeight = BigiSizes.SecondaryButtonHeight)
                                    .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                    .background(BigiSurface)
                                    .border(width = 1.dp, color = BigiBorderDark, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                                    .clickable {
                                        rawInput = "%.2f".format(amount)
                                        onCashReceivedChanged(amount)
                                    }
                                    .padding(horizontal = BigiSpacing.xs)
                            ) {
                                Text(
                                    text = label,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 12.sp,
                                    color = BigiTextPrimary,
                                    maxLines = 1,
                                    softWrap = false
                                )
                            }
                        }
                    }
                }

                Spacer(modifier = Modifier.height(BigiSpacing.md))

                OutlinedTextField(
                    value = rawInput,
                    onValueChange = { newVal ->
                        rawInput = newVal
                        val parsed = newVal.toDoubleOrNull() ?: 0.0
                        onCashReceivedChanged(parsed)
                    },
                    label = { Text("Cash Received ($)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    textStyle = LocalTextStyle.current.copy(
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Bold,
                        color = BigiTextPrimary
                    )
                )

                Spacer(modifier = Modifier.height(BigiSpacing.md))

                // Change Due Box (Opaque white + thick solid green/red border, zero pastel fills)
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                        .background(if (isSufficient) BigiGreen else BigiRed)
                        .padding(BigiSpacing.md)
                ) {
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = "CHANGE DUE",
                            fontWeight = FontWeight.Bold,
                            fontSize = 12.sp,
                            color = Color.White
                        )
                        Text(
                            text = if (isSufficient) "$${"%.2f".format(changeDue)}" else "Insufficient Cash",
                            fontWeight = FontWeight.Black,
                            fontSize = 18.sp,
                            color = Color.White,
                            maxLines = 1,
                            softWrap = false
                        )
                    }
                }

                Spacer(modifier = Modifier.height(BigiSpacing.lg))

                Button(
                    onClick = onCompleteCashPayment,
                    enabled = isSufficient,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = BigiGreen,
                        contentColor = Color.White,
                        disabledContainerColor = BigiDisabledBg,
                        disabledContentColor = BigiDisabledText
                    ),
                    shape = RoundedCornerShape(BigiSizes.RadiusSm),
                    modifier = Modifier
                        .fillMaxWidth()
                        .defaultMinSize(minHeight = BigiSizes.ActionButtonHeight)
                ) {
                    Text(
                        text = "Complete Cash Payment • $${"%.2f".format(grandTotal)}",
                        fontWeight = FontWeight.Bold,
                        fontSize = 14.sp,
                        maxLines = 1,
                        softWrap = false
                    )
                }
            }
        }
    }
}
