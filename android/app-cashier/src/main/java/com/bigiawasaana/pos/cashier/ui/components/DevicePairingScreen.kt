package com.bigiawasaana.pos.cashier.ui.components

import androidx.compose.foundation.BorderStroke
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
import com.bigiawasaana.pos.design.BigiSizes
import com.bigiawasaana.pos.design.BigiSpacing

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
                .padding(BigiSpacing.lg)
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

            Spacer(modifier = Modifier.height(BigiSpacing.lg))

            Surface(
                color = BigiSurface,
                shape = RoundedCornerShape(BigiSizes.RadiusMd),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusMd))
            ) {
                Column(
                    verticalArrangement = Arrangement.spacedBy(BigiSpacing.md),
                    modifier = Modifier.padding(BigiSpacing.lg)
                ) {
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
                                    .clip(RoundedCornerShape(BigiSizes.RadiusMd))
                                    .background(BigiCharcoal)
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Smartphone,
                                    contentDescription = null,
                                    tint = Color.White,
                                    modifier = Modifier.size(26.dp)
                                )
                            }

                            Spacer(modifier = Modifier.width(BigiSpacing.md))

                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = "Google Pixel 8a Customer Terminal",
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 15.sp,
                                    color = BigiTextPrimary
                                )
                                Text(
                                    text = "Device: $pairedDeviceId • Session: $pixelSessionStatus",
                                    fontSize = 12.sp,
                                    color = BigiTextSecondary
                                )
                                if (!activeSessionId.isNullOrBlank() || lastSyncLatencyMs > 0L) {
                                    Text(
                                        text = "Session: ${activeSessionId ?: "Idle"} • Last RTT: ${lastSyncLatencyMs}ms",
                                        fontSize = 11.5.sp,
                                        color = BigiTextSecondary
                                    )
                                }
                            }
                        }

                        Spacer(modifier = Modifier.width(BigiSpacing.sm))

                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                .background(if (isPixelConnected) BigiGreen else BigiRed)
                                .padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.xs)
                        ) {
                            Text(
                                text = syncState.label.uppercase(),
                                color = Color.White,
                                fontWeight = FontWeight.Bold,
                                fontSize = 11.sp
                            )
                        }
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm)) {
                        Button(
                            onClick = onCheckStatus,
                            colors = ButtonDefaults.buttonColors(containerColor = BigiCharcoal),
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                        ) {
                            Icon(Icons.Default.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(BigiSpacing.xs))
                            Text("Ping Pixel 8a", fontSize = 12.5.sp, fontWeight = FontWeight.Bold)
                        }

                        OutlinedButton(
                            onClick = onReconcilePayment,
                            border = BorderStroke(1.dp, BigiBorderDark),
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                        ) {
                            Icon(Icons.Default.Sync, contentDescription = null, tint = BigiTextPrimary, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(BigiSpacing.xs))
                            Text("Reconcile Active Payment", fontSize = 12.5.sp, fontWeight = FontWeight.Bold, color = BigiTextPrimary)
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(BigiSpacing.lg))

            Surface(
                color = BigiSurface,
                shape = RoundedCornerShape(BigiSizes.RadiusMd),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusMd))
            ) {
                Column(modifier = Modifier.padding(BigiSpacing.lg)) {
                    Text(
                        text = "Register Pairing & Owner Terminal Recovery",
                        fontWeight = FontWeight.Bold,
                        fontSize = 15.sp,
                        color = BigiTextPrimary
                    )
                    Spacer(modifier = Modifier.height(BigiSpacing.xs))
                    Text(
                        text = "Generate a 6-digit one-time pairing & owner recovery code valid for 5 minutes for the Customer Pixel.",
                        fontSize = 12.5.sp,
                        color = BigiTextSecondary
                    )

                    Spacer(modifier = Modifier.height(BigiSpacing.md))

                    if (generatedCode != null) {
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(BigiSizes.RadiusMd))
                                .background(BigiSurface)
                                .border(width = 2.dp, color = BigiAccessibleOrange, shape = RoundedCornerShape(BigiSizes.RadiusMd))
                                .padding(horizontal = BigiSpacing.lg, vertical = BigiSpacing.md)
                        ) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                Text(
                                    text = generatedCode!!,
                                    fontSize = 32.sp,
                                    fontWeight = FontWeight.Black,
                                    letterSpacing = 6.sp,
                                    color = BigiAccessibleOrange
                                )
                                Spacer(modifier = Modifier.height(BigiSpacing.xs))
                                Text(
                                    text = "Valid for 5 minutes on Pixel 8a pairing or PIN recovery.",
                                    fontSize = 11.5.sp,
                                    color = BigiTextSecondary
                                )
                            }
                        }
                        Spacer(modifier = Modifier.height(BigiSpacing.sm))
                        OutlinedButton(
                            onClick = { generatedCode = null },
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                        ) {
                            Text("Done / Generate Another", fontWeight = FontWeight.SemiBold, color = BigiTextPrimary)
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
                            colors = ButtonDefaults.buttonColors(containerColor = BigiAccessibleOrange),
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                        ) {
                            Icon(Icons.Default.QrCode2, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(BigiSpacing.sm))
                            Text(
                                text = if (isGenerating) "Generating..." else "Generate 6-Digit Code",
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
}
