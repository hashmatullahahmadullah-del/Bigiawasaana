package com.bigiawasaana.pos.cashier.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.bigiawasaana.pos.cashier.data.model.PosRegisterTab
import com.bigiawasaana.pos.cashier.ui.theme.*

@Composable
fun TopToolbar(
    currentTab: PosRegisterTab,
    onTabSelected: (PosRegisterTab) -> Unit,
    isPixelConnected: Boolean,
    heldCount: Int = 0,
    modifier: Modifier = Modifier
) {
    Surface(
        color = BigiCharcoal,
        modifier = modifier
            .fillMaxWidth()
            .statusBarsPadding()
            .height(48.dp)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 8.dp)
        ) {
            // Brand & Logo
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.padding(end = 10.dp)
            ) {
                Text(
                    text = "BIGI AWASAANA",
                    color = Color.White,
                    fontWeight = FontWeight.Black,
                    fontSize = 14.sp,
                    letterSpacing = 0.5.sp
                )
                Spacer(modifier = Modifier.width(5.dp))
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(3.dp))
                        .background(BigiOrange)
                        .padding(horizontal = 4.dp, vertical = 2.dp)
                ) {
                    Text(
                        text = "POS",
                        color = Color.White,
                        fontWeight = FontWeight.Bold,
                        fontSize = 9.5.sp
                    )
                }
            }

            // Navigation Tabs
            Row(
                horizontalArrangement = Arrangement.spacedBy(3.dp),
                modifier = Modifier.weight(1f)
            ) {
                NavTabButton(
                    label = "Register",
                    icon = Icons.Default.PointOfSale,
                    isSelected = currentTab == PosRegisterTab.REGISTER,
                    onClick = { onTabSelected(PosRegisterTab.REGISTER) }
                )
                NavTabButton(
                    label = "Orders",
                    icon = Icons.AutoMirrored.Filled.ReceiptLong,
                    isSelected = currentTab == PosRegisterTab.ORDERS,
                    onClick = { onTabSelected(PosRegisterTab.ORDERS) }
                )
                NavTabButton(
                    label = if (heldCount > 0) "Held ($heldCount)" else "Held",
                    icon = Icons.Default.PauseCircle,
                    isSelected = currentTab == PosRegisterTab.HELD_ORDERS,
                    onClick = { onTabSelected(PosRegisterTab.HELD_ORDERS) }
                )
                NavTabButton(
                    label = "Pixel 8a",
                    icon = Icons.Default.Smartphone,
                    isSelected = currentTab == PosRegisterTab.DEVICES,
                    onClick = { onTabSelected(PosRegisterTab.DEVICES) }
                )
                NavTabButton(
                    label = "Diagnostics",
                    icon = Icons.Default.BugReport,
                    isSelected = currentTab == PosRegisterTab.DIAGNOSTICS,
                    onClick = { onTabSelected(PosRegisterTab.DIAGNOSTICS) }
                )
            }

            // Device & Cashier Status Badges
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                // Pixel 8a Sync Pill
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(4.dp))
                        .background(if (isPixelConnected) BigiGreen.copy(alpha = 0.2f) else BigiRed.copy(alpha = 0.2f))
                        .padding(horizontal = 8.dp, vertical = 4.dp)
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            modifier = Modifier
                                .size(6.dp)
                                .clip(RoundedCornerShape(3.dp))
                                .background(if (isPixelConnected) BigiGreen else BigiRed)
                        )
                        Spacer(modifier = Modifier.width(5.dp))
                        Text(
                            text = if (isPixelConnected) "Pixel 8a Linked" else "Pixel Offline",
                            color = if (isPixelConnected) BigiGreen else BigiRed,
                            fontWeight = FontWeight.Bold,
                            fontSize = 11.sp
                        )
                    }
                }

                // Staging Badge
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(4.dp))
                        .background(BigiDarkGray)
                        .padding(horizontal = 7.dp, vertical = 4.dp)
                ) {
                    Text(
                        text = "STAGING",
                        color = BigiMediumGray,
                        fontWeight = FontWeight.Medium,
                        fontSize = 10.sp
                    )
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
            .background(if (isSelected) BigiOrange else Color.Transparent)
            .clickable(onClick = onClick)
            .padding(horizontal = 7.dp, vertical = 5.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = if (isSelected) Color.White else BigiMediumGray,
                modifier = Modifier.size(14.dp)
            )
            Spacer(modifier = Modifier.width(4.dp))
            Text(
                text = label,
                color = if (isSelected) Color.White else BigiMediumGray,
                fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Medium,
                fontSize = 11.5.sp,
                maxLines = 1,
                softWrap = false
            )
        }
    }
}
