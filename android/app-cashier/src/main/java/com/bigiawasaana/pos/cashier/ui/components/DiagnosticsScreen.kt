package com.bigiawasaana.pos.cashier.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.bigiawasaana.pos.cashier.ui.theme.*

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
                .padding(20.dp)
        ) {
            Text(
                text = "System Diagnostics & Telemetry",
                fontWeight = FontWeight.Black,
                fontSize = 18.sp,
                color = BigiTextPrimary
            )
            Text(
                text = "Native Android / ChromeOS runtime environment inspection.",
                fontSize = 12.5.sp,
                color = BigiTextSecondary
            )

            Spacer(modifier = Modifier.height(16.dp))

            // Info Grid
            Row(
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                InfoMetricCard(label = "APP VERSION", value = "1.0.0-staging", modifier = Modifier.weight(1f))
                InfoMetricCard(label = "REGISTER ID", value = registerId, modifier = Modifier.weight(1f))
                InfoMetricCard(label = "TARGET VIEWPORT", value = "1024 × 600 (Landscape)", modifier = Modifier.weight(1f))
                InfoMetricCard(
                    label = "PIXEL TERMINAL",
                    value = if (isPixelConnected) "ONLINE" else "DISCONNECTED",
                    valueColor = if (isPixelConnected) BigiGreen else BigiRed,
                    modifier = Modifier.weight(1f)
                )
            }

            Spacer(modifier = Modifier.height(14.dp))

            // Diagnostic Console Log Box
            Surface(
                color = BigiCharcoal,
                shape = RoundedCornerShape(6.dp),
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .border(width = 1.dp, color = BigiBorderDark, shape = RoundedCornerShape(6.dp))
                    .padding(12.dp)
            ) {
                Column {
                    Text(
                        text = "REAL-TIME DIAGNOSTIC AUDIT LOG",
                        color = BigiOrange,
                        fontWeight = FontWeight.Black,
                        fontSize = 11.sp,
                        letterSpacing = 0.5.sp
                    )
                    Spacer(modifier = Modifier.height(6.dp))

                    if (diagnosticLogs.isEmpty()) {
                        Text(
                            text = "No log events recorded.",
                            color = BigiMediumGray,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 11.sp
                        )
                    } else {
                        LazyColumn(
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                            modifier = Modifier.fillMaxSize()
                        ) {
                            items(diagnosticLogs) { log ->
                                Text(
                                    text = log,
                                    color = Color.White.copy(alpha = 0.9f),
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 11.sp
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
        shape = RoundedCornerShape(6.dp),
        modifier = modifier
            .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(6.dp))
            .padding(12.dp)
    ) {
        Column {
            Text(
                text = label,
                fontSize = 10.sp,
                fontWeight = FontWeight.Bold,
                color = BigiTextSecondary
            )
            Spacer(modifier = Modifier.height(3.dp))
            Text(
                text = value,
                fontSize = 13.sp,
                fontWeight = FontWeight.Black,
                color = valueColor
            )
        }
    }
}
