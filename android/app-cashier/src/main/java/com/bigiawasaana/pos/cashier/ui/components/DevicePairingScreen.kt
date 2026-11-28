package com.bigiawasaana.pos.cashier.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.QrCode2
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Smartphone
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.bigiawasaana.pos.cashier.data.model.SyncConnectionState
import com.bigiawasaana.pos.cashier.ui.theme.*

@Composable
fun DevicePairingScreen(
    pairedDeviceId: String,
    isPixelConnected: Boolean,
    syncState: SyncConnectionState = if (isPixelConnected) SyncConnectionState.CONNECTED else SyncConnectionState.DISCONNECTED,
    pixelSessionStatus: String,
    activeSessionId: String? = null,
    lastSyncLatencyMs: Long = 0L,
    onCheckStatus: () -> Unit,
    onReconcilePayment: () -> Unit = {},
    onGenerateCode: ((String) -> Unit) -> Unit,
    modifier: Modifier = Modifier
) {
    var generatedCode by remember { mutableStateOf<String?>(null) }
    var isGenerating by remember { mutableStateOf(false) }

    Surface(
        color = BigiLightGray,
        modifier = modifier.fillMaxSize()
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(20.dp)
        ) {
            Text(
                text = "Customer Terminal Management (Google Pixel 8a)",
                fontWeight = FontWeight.Black,
                fontSize = 18.sp,
                color = BigiTextPrimary
            )
            Text(
                text = "Synchronize order promotions, tip selections, and Square Sandbox payments in real time.",
                fontSize = 12.5.sp,
                color = BigiTextSecondary
            )

            Spacer(modifier = Modifier.height(18.dp))

            // Paired Device Card
            Surface(
                color = BigiSurface,
                shape = RoundedCornerShape(8.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(8.dp))
                    .padding(18.dp)
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                            Box(
                                contentAlignment = Alignment.Center,
                                modifier = Modifier
                                    .size(48.dp)
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(BigiOrangeLight)
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Smartphone,
                                    contentDescription = null,
                                    tint = BigiOrange,
                                    modifier = Modifier.size(28.dp)
                                )
                            }

                            Spacer(modifier = Modifier.width(12.dp))

                            Column {
                                Text(
                                    text = "Google Pixel 8a Customer Terminal",
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 15.sp,
                                    color = BigiTextPrimary
                                )
                                Text(
                                    text = "Device: $pairedDeviceId • Session State: $pixelSessionStatus",
                                    fontSize = 12.sp,
                                    color = BigiTextSecondary
                                )
                                if (!activeSessionId.isNullOrBlank() || lastSyncLatencyMs > 0L) {
                                    Text(
                                        text = "Session: ${activeSessionId ?: "Idle"} • Last RTT: ${lastSyncLatencyMs}ms",
                                        fontSize = 11.sp,
                                        color = BigiTextSecondary
                                    )
                                }
                            }
                        }

                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(4.dp))
                                .background(if (isPixelConnected) BigiGreen.copy(alpha = 0.15f) else BigiRed.copy(alpha = 0.15f))
                                .padding(horizontal = 10.dp, vertical = 6.dp)
                        ) {
                            Text(
                                text = syncState.label.uppercase(),
                                color = if (isPixelConnected) BigiGreen else BigiRed,
                                fontWeight = FontWeight.Bold,
                                fontSize = 11.sp
                            )
                        }
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Button(
                            onClick = onCheckStatus,
                            colors = ButtonDefaults.buttonColors(containerColor = BigiCharcoal),
                            shape = RoundedCornerShape(4.dp),
                            modifier = Modifier.height(44.dp)
                        ) {
                            Icon(Icons.Default.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("Ping Pixel 8a", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }

                        OutlinedButton(
                            onClick = onReconcilePayment,
                            shape = RoundedCornerShape(4.dp),
                            modifier = Modifier.height(44.dp)
                        ) {
                            Icon(Icons.Default.Sync, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("Reconcile Active Payment", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = BigiTextPrimary)
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(18.dp))

            // Pairing Code Generator Box
            Surface(
                color = BigiSurface,
                shape = RoundedCornerShape(8.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(8.dp))
                    .padding(18.dp)
            ) {
                Column {
                    Text(
                        text = "Register Pairing & Authorization",
                        fontWeight = FontWeight.Bold,
                        fontSize = 14.sp,
                        color = BigiTextPrimary
                    )
                    Text(
                        text = "To link a new or reinstalled Pixel 8a customer device, generate a secure 6-digit one-time pairing code below and enter it on the Pixel.",
                        fontSize = 12.sp,
                        color = BigiTextSecondary
                    )

                    Spacer(modifier = Modifier.height(14.dp))

                    if (generatedCode != null) {
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .background(BigiOrangeLight)
                                .border(width = 1.5.dp, color = BigiOrange, shape = RoundedCornerShape(6.dp))
                                .padding(horizontal = 24.dp, vertical = 14.dp)
                        ) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                Text(
                                    text = generatedCode!!,
                                    fontSize = 32.sp,
                                    fontWeight = FontWeight.Black,
                                    letterSpacing = 6.sp,
                                    color = BigiDarkOrange
                                )
                                Text(
                                    text = "Valid for 5 minutes. Enter this code on the Pixel 8a pairing screen.",
                                    fontSize = 11.sp,
                                    color = BigiTextSecondary
                                )
                            }
                        }
                    } else {
                        Button(
                            onClick = {
                                isGenerating = true
                                onGenerateCode { code ->
                                    generatedCode = code
                                    isGenerating = false
                                }
                            },
                            enabled = !isGenerating,
                            colors = ButtonDefaults.buttonColors(containerColor = BigiOrange),
                            shape = RoundedCornerShape(4.dp),
                            modifier = Modifier.height(46.dp)
                        ) {
                            Icon(Icons.Default.QrCode2, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(
                                text = if (isGenerating) "Generating..." else "Generate 6-Digit Pairing Code",
                                fontWeight = FontWeight.Bold,
                                fontSize = 12.5.sp,
                                color = Color.White
                            )
                        }
                    }
                }
            }
        }
    }
}
