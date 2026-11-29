package com.bigiawasaana.pos.customer.theme

import androidx.compose.runtime.Composable
import com.bigiawasaana.pos.design.BigiFlatTheme
import com.bigiawasaana.pos.design.BigiPalette

// Shared Bigi Awasaana Flat UI Design System Tokens
val ColorWhite = BigiPalette.Background
val ColorLightGray = BigiPalette.SurfaceMuted
val ColorSurfaceBorder = BigiPalette.Border
val ColorCharcoal = BigiPalette.TextPrimary
val ColorTextMuted = BigiPalette.TextSecondary
val ColorEmberOrange = BigiPalette.BrandOrange
val ColorEmberOrangeDark = BigiPalette.StrongOrange
val ColorOrangeAccessible = BigiPalette.AccessibleOrange
val ColorSuccess = BigiPalette.Success
val ColorDestructive = BigiPalette.Error
val ColorWarning = BigiPalette.Warning

val ColorBlack = BigiPalette.TextPrimary
val ColorSurface = BigiPalette.Surface

@Composable
fun BigiAwasaanaCustomerTerminalTheme(
    content: @Composable () -> Unit
) {
    BigiFlatTheme(content = content)
}
