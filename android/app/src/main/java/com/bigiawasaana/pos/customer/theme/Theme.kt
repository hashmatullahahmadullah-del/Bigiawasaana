package com.bigiawasaana.pos.customer.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

// Bigi Awasaana Modern Flat UI Brand Colors (White & Orange)
val ColorWhite = Color(0xFFFFFFFF)
val ColorLightGray = Color(0xFFF3F4F6)
val ColorSurfaceBorder = Color(0xFFE5E7EB)
val ColorCharcoal = Color(0xFF111827)
val ColorTextMuted = Color(0xFF4B5563)
val ColorEmberOrange = Color(0xFFF97316)
val ColorEmberOrangeDark = Color(0xFFEA580C)
val ColorSuccess = Color(0xFF059669)
val ColorDestructive = Color(0xFFEF4444)

// Color aliases for backward compatibility with existing screen components
val ColorBlack = Color(0xFF111827)
val ColorSurface = Color(0xFFFFFFFF)

private val LightColorScheme = lightColorScheme(
    primary = ColorEmberOrange,
    onPrimary = ColorWhite,
    primaryContainer = ColorLightGray,
    onPrimaryContainer = ColorCharcoal,
    background = ColorWhite,
    onBackground = ColorCharcoal,
    surface = ColorWhite,
    onSurface = ColorCharcoal,
    outline = ColorSurfaceBorder,
    error = ColorDestructive,
    onError = ColorWhite
)

@Composable
fun BigiAwasaanaCustomerTerminalTheme(
    content: @Composable () -> Unit
) {
    MaterialTheme(
        colorScheme = LightColorScheme,
        content = content
    )
}
