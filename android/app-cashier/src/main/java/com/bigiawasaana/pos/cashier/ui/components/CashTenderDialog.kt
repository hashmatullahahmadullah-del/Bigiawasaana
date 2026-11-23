package com.bigiawasaana.pos.cashier.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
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
import com.bigiawasaana.pos.cashier.ui.theme.*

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

    Dialog(onDismissRequest = onDismiss) {
        Surface(
            color = BigiSurface,
            shape = RoundedCornerShape(8.dp),
            modifier = Modifier
                .width(420.dp)
                .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(8.dp))
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(16.dp)
            ) {
                // Header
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
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(
                            text = "Cash Tender",
                            fontWeight = FontWeight.Bold,
                            fontSize = 16.sp,
                            color = BigiTextPrimary
                        )
                    }

                    Icon(
                        imageVector = Icons.Default.Close,
                        contentDescription = "Close",
                        tint = BigiMediumGray,
                        modifier = Modifier
                            .size(20.dp)
                            .clickable(onClick = onDismiss)
                    )
                }

                Spacer(modifier = Modifier.height(10.dp))

                // Amount Due Box
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(6.dp))
                        .background(BigiLightGray)
                        .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(6.dp))
                        .padding(10.dp)
                ) {
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = "AMOUNT DUE",
                            fontWeight = FontWeight.Bold,
                            fontSize = 11.5.sp,
                            color = BigiTextSecondary
                        )
                        Text(
                            text = "$${"%.2f".format(grandTotal)}",
                            fontWeight = FontWeight.Black,
                            fontSize = 18.sp,
                            color = BigiDarkOrange
                        )
                    }
                }

                Spacer(modifier = Modifier.height(10.dp))

                // Quick Bills Row
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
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
                                    .height(34.dp)
                                    .clip(RoundedCornerShape(4.dp))
                                    .background(BigiSurface)
                                    .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(4.dp))
                                    .clickable {
                                        rawInput = "%.2f".format(amount)
                                        onCashReceivedChanged(amount)
                                    }
                            ) {
                                Text(
                                    text = label,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 11.5.sp,
                                    color = BigiTextPrimary
                                )
                            }
                        }
                    }
                }

                Spacer(modifier = Modifier.height(10.dp))

                // Cash Received Input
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

                Spacer(modifier = Modifier.height(10.dp))

                // Change Due Box
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(6.dp))
                        .background(if (changeDue >= 0.0 && cashReceived >= grandTotal) BigiGreenLight else BigiRedLight)
                        .border(
                            width = 1.dp,
                            color = if (changeDue >= 0.0 && cashReceived >= grandTotal) BigiGreen else BigiRed,
                            shape = RoundedCornerShape(6.dp)
                        )
                        .padding(10.dp)
                ) {
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = "CHANGE DUE",
                            fontWeight = FontWeight.Bold,
                            fontSize = 11.5.sp,
                            color = if (changeDue >= 0.0 && cashReceived >= grandTotal) BigiGreen else BigiRed
                        )
                        Text(
                            text = if (cashReceived >= grandTotal) "$${"%.2f".format(changeDue)}" else "Insufficient Cash",
                            fontWeight = FontWeight.Black,
                            fontSize = 18.sp,
                            color = if (changeDue >= 0.0 && cashReceived >= grandTotal) BigiGreen else BigiRed
                        )
                    }
                }

                Spacer(modifier = Modifier.height(12.dp))

                // Confirm Tender Button
                Button(
                    onClick = onCompleteCashPayment,
                    enabled = cashReceived >= grandTotal,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = BigiGreen,
                        disabledContainerColor = BigiMediumGray
                    ),
                    shape = RoundedCornerShape(4.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(42.dp)
                ) {
                    Text(
                        text = "Complete Cash Payment • $${"%.2f".format(grandTotal)}",
                        fontWeight = FontWeight.Bold,
                        fontSize = 13.sp,
                        color = Color.White
                    )
                }
            }
        }
    }
}
