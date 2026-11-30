package com.bigiawasaana.pos.design

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * Unified Bigi Awasaana POS Design System Tokens (Shared by Cashier Pixel & Customer Pixel).
 * Strict Flat UI: Solid opaque colors only, crisp borders, standard spacing scale, 48dp targets.
 */
object BigiPalette {
    val Background = Color(0xFFFFFFFF)
    val Surface = Color(0xFFFFFFFF)
    val SurfaceMuted = Color(0xFFF3F4F6)
    val BrandOrange = Color(0xFFF97316)
    val StrongOrange = Color(0xFFEA580C)
    val AccessibleOrange = Color(0xFFC2410C)
    val TextPrimary = Color(0xFF111827)
    val TextSecondary = Color(0xFF4B5563)
    val Border = Color(0xFFE5E7EB)
    val BorderStrong = Color(0xFF111827)
    val Success = Color(0xFF15803D)
    val Error = Color(0xFFDC2626)
    val Warning = Color(0xFFB45309)
    val Info = Color(0xFF1D4ED8)
    val White = Color(0xFFFFFFFF)
    val DisabledContainer = Color(0xFFE5E7EB)
    val DisabledContent = Color(0xFF4B5563)
}

object BigiSpacing {
    val xs = 4.dp   // Small internal spacing
    val sm = 8.dp   // Related elements
    val md = 12.dp  // Standard component spacing
    val lg = 16.dp  // Larger content spacing
    val xl = 24.dp  // Major separation when necessary
}

object BigiSizes {
    val TouchTargetMin = 48.dp
    val ActionButtonHeight = 56.dp
    val SecondaryButtonHeight = 56.dp
    val RadiusSm = 4.dp
    val RadiusMd = 8.dp
    val BorderThin = 1.dp
    val BorderActive = 2.dp
}

val BigiFlatTypography = Typography(
    headlineLarge = TextStyle(
        fontSize = 26.sp,
        lineHeight = 32.sp,
        fontWeight = FontWeight.Black
    ),
    headlineMedium = TextStyle(
        fontSize = 20.sp,
        lineHeight = 26.sp,
        fontWeight = FontWeight.ExtraBold
    ),
    titleLarge = TextStyle(
        fontSize = 17.sp,
        lineHeight = 22.sp,
        fontWeight = FontWeight.Bold
    ),
    titleMedium = TextStyle(
        fontSize = 15.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.Bold
    ),
    bodyLarge = TextStyle(
        fontSize = 14.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.Medium
    ),
    bodyMedium = TextStyle(
        fontSize = 13.sp,
        lineHeight = 18.sp,
        fontWeight = FontWeight.Normal
    ),
    labelLarge = TextStyle(
        fontSize = 13.sp,
        lineHeight = 16.sp,
        fontWeight = FontWeight.Bold
    ),
    labelMedium = TextStyle(
        fontSize = 11.5.sp,
        lineHeight = 15.sp,
        fontWeight = FontWeight.SemiBold
    )
)

private val BigiFlatLightColorScheme = lightColorScheme(
    primary = BigiPalette.BrandOrange,
    onPrimary = BigiPalette.White,
    primaryContainer = BigiPalette.SurfaceMuted,
    onPrimaryContainer = BigiPalette.TextPrimary,
    secondary = BigiPalette.TextPrimary,
    onSecondary = BigiPalette.White,
    background = BigiPalette.Background,
    onBackground = BigiPalette.TextPrimary,
    surface = BigiPalette.Surface,
    onSurface = BigiPalette.TextPrimary,
    surfaceVariant = BigiPalette.SurfaceMuted,
    onSurfaceVariant = BigiPalette.TextSecondary,
    outline = BigiPalette.Border,
    outlineVariant = BigiPalette.Border,
    error = BigiPalette.Error,
    onError = BigiPalette.White
)

@Composable
fun BigiFlatTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = BigiFlatLightColorScheme,
        typography = BigiFlatTypography,
        content = content
    )
}
