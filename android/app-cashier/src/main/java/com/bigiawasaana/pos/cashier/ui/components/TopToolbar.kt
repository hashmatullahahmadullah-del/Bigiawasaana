package com.bigiawasaana.pos.cashier.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ReceiptLong
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.bigiawasaana.pos.cashier.data.model.PosRegisterTab
import com.bigiawasaana.pos.cashier.data.model.SyncConnectionState
import com.bigiawasaana.pos.cashier.ui.theme.*

@Composable
fun TopToolbar(
    currentTab: PosRegisterTab,
    onTabSelected: (PosRegisterTab) -> Unit,
    isPixelConnected: Boolean,
    syncState: SyncConnectionState = if (isPixelConnected) SyncConnectionState.CONNECTED else SyncConnectionState.DISCONNECTED,
    heldCount: Int = 0,
    unreadOrderCount: Int = 0,
    modifier: Modifier = Modifier
) {
    val configuration = LocalConfiguration.current
    val isCompactPortrait = configuration.screenWidthDp < 640
    val scrollState = rememberScrollState()
    val statusColor = when (syncState) {
        SyncConnectionState.CONNECTED -> BigiGreen
        SyncConnectionState.CONNECTING, SyncConnectionState.SYNCHRONIZING, SyncConnectionState.RECONCILING -> BigiDarkOrange
        SyncConnectionState.PAYMENT_PROCESSING -> Color(0xFF1D4ED8)
        SyncConnectionState.DISCONNECTED -> BigiRed
    }
    val statusBg = when (syncState) {
        SyncConnectionState.CONNECTED -> Color(0xFFF0FDF4)
        SyncConnectionState.CONNECTING, SyncConnectionState.SYNCHRONIZING, SyncConnectionState.RECONCILING -> BigiOrangeLight
        SyncConnectionState.PAYMENT_PROCESSING -> Color(0xFFEFF6FF)
        SyncConnectionState.DISCONNECTED -> Color(0xFFFEF2F2)
    }

    Surface(
        color = BigiSurface,
        modifier = modifier
            .fillMaxWidth()
            .statusBarsPadding()
            .border(width = 1.dp, color = BigiBorder)
    ) {
        if (isCompactPortrait) {
            Column(modifier = Modifier.fillMaxWidth()) {
                // Tier 1: Brand + Connection Status
                Row(
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 10.dp, vertical = 6.dp)
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            text = "BIGI AWASAANA",
                            color = BigiTextPrimary,
                            fontWeight = FontWeight.Black,
                            fontSize = 13.5.sp,
                            letterSpacing = 0.4.sp,
                            maxLines = 1
                        )
                        Spacer(modifier = Modifier.width(6.dp))
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(3.dp))
                                .background(BigiOrange)
                                .padding(horizontal = 5.dp, vertical = 2.dp)
                        ) {
                            Text(
                                text = "POS",
                                color = Color.White,
                                fontWeight = FontWeight.Bold,
                                fontSize = 9.5.sp
                            )
                        }
                    }

                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(4.dp))
                                .background(statusBg)
                                .border(width = 1.dp, color = statusColor.copy(alpha = 0.35f), shape = RoundedCornerShape(4.dp))
                                .padding(horizontal = 7.dp, vertical = 3.dp)
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Box(
                                    modifier = Modifier
                                        .size(6.dp)
                                        .clip(RoundedCornerShape(3.dp))
                                        .background(statusColor)
                                )
                                Spacer(modifier = Modifier.width(4.dp))
                                Text(
                                    text = syncState.label,
                                    color = statusColor,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 10.5.sp,
                                    maxLines = 1
                                )
                            }
                        }

                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(4.dp))
                                .background(Color(0xFFF1F5F9))
                                .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(4.dp))
                                .padding(horizontal = 6.dp, vertical = 3.dp)
                        ) {
                            Text(
                                text = "STAGING",
                                color = Color(0xFF475569),
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 9.5.sp
                            )
                        }
                    }
                }

                // Tier 2: Full-width Navigation Tabs Row
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(scrollState)
                        .padding(start = 10.dp, end = 10.dp, bottom = 7.dp)
                ) {
                    NavTabButton("Register", Icons.Default.PointOfSale, currentTab == PosRegisterTab.REGISTER) {
                        onTabSelected(PosRegisterTab.REGISTER)
                    }
                    NavTabButton(if (unreadOrderCount > 0) "Orders ($unreadOrderCount)" else "Orders", Icons.AutoMirrored.Filled.ReceiptLong, currentTab == PosRegisterTab.ORDERS) {
                        onTabSelected(PosRegisterTab.ORDERS)
                    }
                    NavTabButton(if (heldCount > 0) "Held ($heldCount)" else "Held", Icons.Default.PauseCircle, currentTab == PosRegisterTab.HELD_ORDERS) {
                        onTabSelected(PosRegisterTab.HELD_ORDERS)
                    }
                    NavTabButton("Pixel 8a", Icons.Default.Smartphone, currentTab == PosRegisterTab.DEVICES) {
                        onTabSelected(PosRegisterTab.DEVICES)
                    }
                    NavTabButton("Diagnostics", Icons.Default.BugReport, currentTab == PosRegisterTab.DIAGNOSTICS) {
                        onTabSelected(PosRegisterTab.DIAGNOSTICS)
                    }
                }
            }
        } else {
            // Landscape Single-Row Top Bar
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(54.dp)
                    .padding(horizontal = 10.dp)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier
                        .weight(1f)
                        .horizontalScroll(scrollState)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.padding(end = 6.dp)
                    ) {
                        Text(
                            text = "BIGI AWASAANA",
                            color = BigiTextPrimary,
                            fontWeight = FontWeight.Black,
                            fontSize = 14.sp,
                            letterSpacing = 0.4.sp,
                            maxLines = 1,
                            softWrap = false
                        )
                        Spacer(modifier = Modifier.width(6.dp))
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(3.dp))
                                .background(BigiOrange)
                                .padding(horizontal = 5.dp, vertical = 2.dp)
                        ) {
                            Text(
                                text = "POS",
                                color = Color.White,
                                fontWeight = FontWeight.Bold,
                                fontSize = 10.sp
                            )
                        }
                    }

                    NavTabButton("Register", Icons.Default.PointOfSale, currentTab == PosRegisterTab.REGISTER) {
                        onTabSelected(PosRegisterTab.REGISTER)
                    }
                    NavTabButton(if (unreadOrderCount > 0) "Orders ($unreadOrderCount)" else "Orders", Icons.AutoMirrored.Filled.ReceiptLong, currentTab == PosRegisterTab.ORDERS) {
                        onTabSelected(PosRegisterTab.ORDERS)
                    }
                    NavTabButton(if (heldCount > 0) "Held ($heldCount)" else "Held", Icons.Default.PauseCircle, currentTab == PosRegisterTab.HELD_ORDERS) {
                        onTabSelected(PosRegisterTab.HELD_ORDERS)
                    }
                    NavTabButton("Pixel 8a", Icons.Default.Smartphone, currentTab == PosRegisterTab.DEVICES) {
                        onTabSelected(PosRegisterTab.DEVICES)
                    }
                    NavTabButton("Diagnostics", Icons.Default.BugReport, currentTab == PosRegisterTab.DIAGNOSTICS) {
                        onTabSelected(PosRegisterTab.DIAGNOSTICS)
                    }
                }

                Spacer(modifier = Modifier.width(8.dp))

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(4.dp))
                            .background(statusBg)
                            .border(width = 1.dp, color = statusColor.copy(alpha = 0.35f), shape = RoundedCornerShape(4.dp))
                            .padding(horizontal = 8.dp, vertical = 4.dp)
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(
                                modifier = Modifier
                                    .size(6.dp)
                                    .clip(RoundedCornerShape(3.dp))
                                    .background(statusColor)
                            )
                            Spacer(modifier = Modifier.width(5.dp))
                            Text(
                                text = syncState.label,
                                color = statusColor,
                                fontWeight = FontWeight.Bold,
                                fontSize = 11.sp,
                                maxLines = 1,
                                softWrap = false
                            )
                        }
                    }

                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(4.dp))
                            .background(Color(0xFFF1F5F9))
                            .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(4.dp))
                            .padding(horizontal = 7.dp, vertical = 4.dp)
                    ) {
                        Text(
                            text = "STAGING",
                            color = Color(0xFF475569),
                            fontWeight = FontWeight.SemiBold,
                            fontSize = 10.sp
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun NavTabButton(
    label: String,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    isSelected: Boolean,
    onClick: () -> Unit
) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(4.dp))
            .background(if (isSelected) BigiOrange else Color(0xFFF8FAFC))
            .border(
                width = 1.dp,
                color = if (isSelected) BigiOrange else BigiBorder,
                shape = RoundedCornerShape(4.dp)
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 9.dp, vertical = 7.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = if (isSelected) Color.White else BigiTextSecondary,
                modifier = Modifier.size(14.dp)
            )
            Spacer(modifier = Modifier.width(5.dp))
            Text(
                text = label,
                color = if (isSelected) Color.White else BigiTextPrimary,
                fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Medium,
                fontSize = 12.sp,
                maxLines = 1,
                softWrap = false
            )
        }
    }
}
