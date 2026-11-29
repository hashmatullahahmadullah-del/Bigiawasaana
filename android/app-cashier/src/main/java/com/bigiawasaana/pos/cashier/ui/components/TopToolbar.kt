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
import com.bigiawasaana.pos.design.BigiSizes
import com.bigiawasaana.pos.design.BigiSpacing

@Composable
fun TopToolbar(
    currentTab: PosRegisterTab,
    onTabSelected: (PosRegisterTab) -> Unit,
    isPixelConnected: Boolean,
    syncState: SyncConnectionState = if (isPixelConnected) SyncConnectionState.CONNECTED else SyncConnectionState.DISCONNECTED,
    heldCount: Int = 0,
    unreadOrderCount: Int = 0,
    isFullscreen: Boolean = true,
    onOpenStaffControls: () -> Unit = {},
    onStatusClick: () -> Unit = {},
    modifier: Modifier = Modifier
) {
    val configuration = LocalConfiguration.current
    val isCompactPortrait = configuration.screenWidthDp < 640
    val scrollState = rememberScrollState()

    val statusBg = when (syncState) {
        SyncConnectionState.CONNECTED -> BigiGreen
        SyncConnectionState.CONNECTING, SyncConnectionState.SYNCHRONIZING, SyncConnectionState.RECONCILING -> BigiAccessibleOrange
        SyncConnectionState.PAYMENT_PROCESSING -> BigiInfo
        SyncConnectionState.DISCONNECTED -> BigiRed
    }

    Surface(
        color = BigiSurface,
        modifier = modifier
            .fillMaxWidth()
            .border(width = 1.dp, color = BigiBorder)
    ) {
        if (isCompactPortrait) {
            Column(modifier = Modifier.fillMaxWidth()) {
                // Tier 1: Brand + Solid Connection Badge + Staff Display Controls
                Row(
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.xs)
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            text = "BIGI AWASAANA",
                            color = BigiTextPrimary,
                            fontWeight = FontWeight.Black,
                            fontSize = 13.5.sp,
                            letterSpacing = 0.4.sp,
                            maxLines = 1,
                            softWrap = false
                        )
                        Spacer(modifier = Modifier.width(BigiSpacing.xs))
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                .background(BigiAccessibleOrange)
                                .padding(horizontal = 6.dp, vertical = 2.dp)
                        ) {
                            Text(
                                text = "POS",
                                color = Color.White,
                                fontWeight = FontWeight.Bold,
                                fontSize = 10.sp
                            )
                        }
                    }

                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs)
                    ) {
                        SolidStatusPill(label = syncState.label, background = statusBg, onClick = onStatusClick)

                        IconButton(
                            onClick = onOpenStaffControls,
                            modifier = Modifier.size(BigiSizes.TouchTargetMin)
                        ) {
                            Icon(
                                imageVector = if (isFullscreen) Icons.Default.FullscreenExit else Icons.Default.Fullscreen,
                                contentDescription = "Staff Display Controls",
                                tint = BigiTextPrimary,
                                modifier = Modifier.size(20.dp)
                            )
                        }
                    }
                }

                // Tier 2: Full-width Navigation Tabs Row
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(scrollState)
                        .padding(start = BigiSpacing.sm, end = BigiSpacing.sm, bottom = BigiSpacing.sm)
                ) {
                    NavTabButton("Register", Icons.Default.PointOfSale, currentTab == PosRegisterTab.REGISTER, compact = true) {
                        onTabSelected(PosRegisterTab.REGISTER)
                    }
                    NavTabButton(if (unreadOrderCount > 0) "Orders ($unreadOrderCount)" else "Orders", Icons.AutoMirrored.Filled.ReceiptLong, currentTab == PosRegisterTab.ORDERS, compact = true) {
                        onTabSelected(PosRegisterTab.ORDERS)
                    }
                    NavTabButton(if (heldCount > 0) "Held ($heldCount)" else "Held", Icons.Default.PauseCircle, currentTab == PosRegisterTab.HELD_ORDERS, compact = true) {
                        onTabSelected(PosRegisterTab.HELD_ORDERS)
                    }
                    NavTabButton("Pixel 8a", Icons.Default.Smartphone, currentTab == PosRegisterTab.DEVICES, compact = true) {
                        onTabSelected(PosRegisterTab.DEVICES)
                    }
                    NavTabButton("Diagnostics", Icons.Default.BugReport, currentTab == PosRegisterTab.DIAGNOSTICS, compact = true) {
                        onTabSelected(PosRegisterTab.DIAGNOSTICS)
                    }
                }
            }
        } else {
            // Landscape Single-Row Header (Adaptive height for Android font scaling)
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .fillMaxWidth()
                    .defaultMinSize(minHeight = BigiSizes.ActionButtonHeight)
                    .padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.xs)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                    modifier = Modifier
                        .weight(1f)
                        .horizontalScroll(scrollState)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.padding(end = BigiSpacing.xs)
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
                        Spacer(modifier = Modifier.width(BigiSpacing.xs))
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                .background(BigiAccessibleOrange)
                                .padding(horizontal = 6.dp, vertical = 2.dp)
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

                Spacer(modifier = Modifier.width(BigiSpacing.sm))

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs)
                ) {
                    SolidStatusPill(label = syncState.label, background = statusBg, onClick = onStatusClick)

                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                            .background(BigiLightGray)
                            .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                            .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
                    ) {
                        Text(
                            text = "STAGING",
                            color = BigiTextPrimary,
                            fontWeight = FontWeight.Bold,
                            fontSize = 10.sp,
                            maxLines = 1,
                            softWrap = false
                        )
                    }

                    IconButton(
                        onClick = onOpenStaffControls,
                        modifier = Modifier.size(BigiSizes.TouchTargetMin)
                    ) {
                        Icon(
                            imageVector = if (isFullscreen) Icons.Default.FullscreenExit else Icons.Default.Fullscreen,
                            contentDescription = "Staff Display Controls",
                            tint = BigiTextPrimary,
                            modifier = Modifier.size(20.dp)
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun SolidStatusPill(label: String, background: Color, onClick: () -> Unit = {}) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(BigiSizes.RadiusSm))
            .background(background)
            .clickable(onClick = onClick)
            .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier
                    .size(6.dp)
                    .clip(RoundedCornerShape(3.dp))
                    .background(Color.White)
            )
            Spacer(modifier = Modifier.width(BigiSpacing.xs))
            Text(
                text = label,
                color = Color.White,
                fontWeight = FontWeight.Bold,
                fontSize = 11.sp,
                maxLines = 1,
                softWrap = false
            )
        }
    }
}

@Composable
private fun NavTabButton(
    label: String,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    isSelected: Boolean,
    compact: Boolean = false,
    onClick: () -> Unit
) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .defaultMinSize(minHeight = if (compact) 38.dp else 40.dp)
            .clip(RoundedCornerShape(BigiSizes.RadiusSm))
            .background(if (isSelected) BigiAccessibleOrange else BigiSurface)
            .border(
                width = if (isSelected) 1.5.dp else 1.dp,
                color = if (isSelected) BigiAccessibleOrange else BigiBorder,
                shape = RoundedCornerShape(BigiSizes.RadiusSm)
            )
            .clickable(onClick = onClick)
            .padding(
                horizontal = if (compact) 7.dp else BigiSpacing.md,
                vertical = if (compact) 6.dp else BigiSpacing.sm
            )
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = if (isSelected) Color.White else BigiTextSecondary,
                modifier = Modifier.size(if (compact) 13.dp else 15.dp)
            )
            Spacer(modifier = Modifier.width(if (compact) 3.dp else BigiSpacing.xs))
            Text(
                text = label,
                color = if (isSelected) Color.White else BigiTextPrimary,
                fontWeight = if (isSelected) FontWeight.Bold else FontWeight.SemiBold,
                fontSize = if (compact) 11.sp else 12.sp,
                maxLines = 1,
                softWrap = false
            )
        }
    }
}
