package com.bigiawasaana.pos.cashier.ui.components

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.bigiawasaana.pos.cashier.ui.theme.*
import com.bigiawasaana.pos.design.BigiSizes
import com.bigiawasaana.pos.design.BigiSpacing

@Composable
fun DiagnosticsScreen(
    registerId: String,
    pairedDeviceId: String,
    activeSessionId: String?,
    isPixelConnected: Boolean,
    diagnosticLogs: List<String>,
    modifier: Modifier = Modifier
) {
    Surface(
        color = BigiLightGray,
        modifier = modifier.fillMaxSize()
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(BigiSpacing.lg)
        ) {
            Text(
                text = "System Diagnostics & Telemetry",
                fontWeight = FontWeight.Black,
                fontSize = 18.sp,
                color = BigiTextPrimary
            )
            Text(
                text = "Native Pixel 8a Cashier POS • Staging Sandbox Runtime.",
                fontSize = 12.5.sp,
                color = BigiTextSecondary
            )

            Spacer(modifier = Modifier.height(BigiSpacing.md))

            BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
                if (maxWidth < 600.dp) {
                    Column(verticalArrangement = Arrangement.spacedBy(BigiSpacing.sm)) {
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            InfoMetricCard(label = "APP VERSION", value = "2.1.0-pixel8a-cashier", modifier = Modifier.weight(1f))
                            InfoMetricCard(label = "REGISTER ID", value = registerId, modifier = Modifier.weight(1f))
                        }
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            InfoMetricCard(label = "DEVICE", value = pairedDeviceId, modifier = Modifier.weight(1f))
                            InfoMetricCard(
                                label = "PIXEL TERMINAL",
                                value = if (isPixelConnected) "ONLINE" else "DISCONNECTED",
                                valueColor = if (isPixelConnected) BigiGreen else BigiRed,
                                modifier = Modifier.weight(1f)
                            )
                        }
                    }
                } else {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        InfoMetricCard(label = "APP VERSION", value = "2.1.0-pixel8a-cashier", modifier = Modifier.weight(1f))
                        InfoMetricCard(label = "REGISTER ID", value = registerId, modifier = Modifier.weight(1f))
                        InfoMetricCard(label = "DEVICE", value = pairedDeviceId, modifier = Modifier.weight(1f))
                        InfoMetricCard(
                            label = "PIXEL TERMINAL",
                            value = if (isPixelConnected) "ONLINE" else "DISCONNECTED",
                            valueColor = if (isPixelConnected) BigiGreen else BigiRed,
                            modifier = Modifier.weight(1f)
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(BigiSpacing.md))

            Surface(
                color = BigiCharcoal,
                shape = RoundedCornerShape(BigiSizes.RadiusMd),
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .border(width = 1.dp, color = BigiBorderDark, shape = RoundedCornerShape(BigiSizes.RadiusMd))
            ) {
                Column(modifier = Modifier.padding(BigiSpacing.md)) {
                    Text(
                        text = "REAL-TIME DIAGNOSTIC AUDIT LOG",
                        color = BigiOrange,
                        fontWeight = FontWeight.Black,
                        fontSize = 11.5.sp,
                        letterSpacing = 0.5.sp
                    )
                    Spacer(modifier = Modifier.height(BigiSpacing.sm))

                    if (diagnosticLogs.isEmpty()) {
                        Text(
                            text = "No log events recorded.",
                            color = BigiMediumGray,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 11.5.sp
                        )
                    } else {
                        LazyColumn(
                            verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                            modifier = Modifier.fillMaxSize()
                        ) {
                            items(diagnosticLogs) { log ->
                                Text(
                                    text = log,
                                    color = Color.White,
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 11.5.sp
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun InfoMetricCard(
    label: String,
    value: String,
    valueColor: Color = BigiTextPrimary,
    modifier: Modifier = Modifier
) {
    Surface(
        color = BigiSurface,
        shape = RoundedCornerShape(BigiSizes.RadiusMd),
        modifier = modifier.border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusMd))
    ) {
        Column(modifier = Modifier.padding(BigiSpacing.md)) {
            Text(
                text = label,
                fontSize = 10.sp,
                fontWeight = FontWeight.Bold,
                color = BigiTextSecondary,
                maxLines = 1
            )
            Spacer(modifier = Modifier.height(BigiSpacing.xs))
            Text(
                text = value,
                fontSize = 13.sp,
                fontWeight = FontWeight.Black,
                color = valueColor,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}
