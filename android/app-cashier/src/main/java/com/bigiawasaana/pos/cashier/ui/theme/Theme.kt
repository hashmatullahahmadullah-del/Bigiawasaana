package com.bigiawasaana.pos.cashier.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val LightColorScheme = lightColorScheme(
    primary = BigiOrange,
    onPrimary = Color.White,
    primaryContainer = BigiOrangeLight,
    onPrimaryContainer = BigiDarkOrange,
    secondary = BigiCharcoal,
    onSecondary = Color.White,
    background = BigiLightGray,
    onBackground = BigiTextPrimary,
    surface = BigiSurface,
    onSurface = BigiTextPrimary,
    surfaceVariant = BigiLightGray,
    onSurfaceVariant = BigiTextSecondary,
    outline = BigiBorder,
    outlineVariant = BigiBorder
)

@Composable
fun BigiCashierTheme(
    content: @Composable () -> Unit
) {
    MaterialTheme(
        colorScheme = LightColorScheme,
        content = content
    )
}
