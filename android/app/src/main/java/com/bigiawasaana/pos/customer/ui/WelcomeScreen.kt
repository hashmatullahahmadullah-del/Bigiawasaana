package com.bigiawasaana.pos.customer.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BlurMaskFilter
import android.graphics.Canvas as AndroidCanvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Shader
import android.graphics.Typeface
import android.os.PowerManager
import android.provider.Settings
import android.text.Layout
import android.text.StaticLayout
import android.text.TextDirectionHeuristics
import android.text.TextPaint
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import androidx.core.content.res.ResourcesCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.bigiawasaana.pos.customer.R
import com.bigiawasaana.pos.design.BigiSizes
import com.bigiawasaana.pos.design.BigiSpacing

enum class WelcomeScript {
    LATIN,
    DEVANAGARI,
    ARABIC_SCRIPT
}

data class WelcomeGreeting(
    val text: String,
    val script: WelcomeScript,
    val isRtl: Boolean
)

/**
 * Six customer welcome greetings rendered with Inter (Latin) and bundled Noto fonts (Devanagari / Arabic-script).
 */
internal val WELCOME_GREETINGS: List<WelcomeGreeting> = listOf(
    WelcomeGreeting("WELCOME", WelcomeScript.LATIN, isRtl = false),
    WelcomeGreeting("BIENVENIDOS", WelcomeScript.LATIN, isRtl = false),
    WelcomeGreeting("\u0938\u094D\u0935\u093E\u0917\u0924 \u0939\u0948", WelcomeScript.DEVANAGARI, isRtl = false), // स्वागत है (Hindi)
    WelcomeGreeting("\u062E\u0648\u0634 \u0622\u0645\u062F\u06CC\u062F", WelcomeScript.ARABIC_SCRIPT, isRtl = true), // خوش آمدید (Urdu)
    WelcomeGreeting("\u069A\u0647 \u0631\u0627\u063A\u0644\u0627\u0633\u062A", WelcomeScript.ARABIC_SCRIPT, isRtl = true), // ښه راغلاست (Pashto)
    WelcomeGreeting("\u0623\u0647\u0644\u0627\u064B \u0648\u0633\u0647\u0644\u0627\u064B", WelcomeScript.ARABIC_SCRIPT, isRtl = true) // أهلاً وسهلاً (Arabic)
)

internal data class WelcomeLaneSpec(
    val laneIndex: Int,
    val scrollUp: Boolean,
    val durationNanos: Long,
    val initialPhase: Float,
    val greetings: List<WelcomeGreeting>
)

internal fun buildWelcomeLanes(): List<WelcomeLaneSpec> {
    // Four independent calm alternating lanes: Up, Down, Up, Down with staggered phases & speeds.
    val s = WELCOME_GREETINGS
    return listOf(
        WelcomeLaneSpec(
            laneIndex = 0,
            scrollUp = true,
            durationNanos = 34_000_000_000L,
            initialPhase = 0.02f,
            greetings = listOf(s[0], s[3], s[2], s[5], s[1], s[4])
        ),
        WelcomeLaneSpec(
            laneIndex = 1,
            scrollUp = false,
            durationNanos = 41_000_000_000L,
            initialPhase = 0.92f,
            greetings = listOf(s[1], s[4], s[0], s[3], s[5], s[2])
        ),
        WelcomeLaneSpec(
            laneIndex = 2,
            scrollUp = true,
            durationNanos = 37_000_000_000L,
            initialPhase = 0.11f,
            greetings = listOf(s[2], s[5], s[4], s[1], s[3], s[0])
        ),
        WelcomeLaneSpec(
            laneIndex = 3,
            scrollUp = false,
            durationNanos = 45_000_000_000L,
            initialPhase = 0.85f,
            greetings = listOf(s[3], s[0], s[5], s[2], s[4], s[1])
        )
    )
}

// Strict 3-color minimalist palette
private val WelcomePureWhite = Color(0xFFFFFFFF)
private val WelcomeBrandOrange = Color(0xFFF97316)
private val WelcomeCharcoal = Color(0xFF111827)

private object WelcomeTypography {
    val interBold: FontFamily = FontFamily(Font(R.font.inter_bold, FontWeight.Bold))
    val interMedium: FontFamily = FontFamily(Font(R.font.inter_medium, FontWeight.Medium))
    val notoArabicBold: FontFamily = FontFamily(Font(R.font.noto_sans_arabic_bold, FontWeight.Bold))
    val notoDevanagariBold: FontFamily = FontFamily(Font(R.font.noto_sans_devanagari_bold, FontWeight.Bold))

    fun fontFamilyFor(script: WelcomeScript): FontFamily = when (script) {
        WelcomeScript.LATIN -> interBold
        WelcomeScript.DEVANAGARI -> notoDevanagariBold
        WelcomeScript.ARABIC_SCRIPT -> notoArabicBold
    }

    fun fontResFor(script: WelcomeScript): Int = when (script) {
        WelcomeScript.LATIN -> R.font.inter_bold
        WelcomeScript.DEVANAGARI -> R.font.noto_sans_devanagari_bold
        WelcomeScript.ARABIC_SCRIPT -> R.font.noto_sans_arabic_bold
    }

    fun fontSizeSpFor(greeting: WelcomeGreeting): Int = when {
        greeting.text.length >= 11 && greeting.script == WelcomeScript.LATIN -> 24
        greeting.script == WelcomeScript.LATIN -> 26
        else -> 29
    }
}

private fun isReducedMotionEnabled(context: Context): Boolean {
    return try {
        Settings.Global.getFloat(
            context.contentResolver,
            Settings.Global.ANIMATOR_DURATION_SCALE,
            1.0f
        ) == 0f
    } catch (_: Exception) {
        false
    }
}

private fun isPowerSaveActive(context: Context): Boolean {
    return try {
        val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
        pm?.isPowerSaveMode == true
    } catch (_: Exception) {
        false
    }
}

/**
 * Renders and caches a vertically mirrored (scaleY = -1), Gaussian-blurred duplicate of a welcome word
 * starting at ~22% opacity and fading smoothly into pure white (#FFFFFF).
 * Cached once per (text, color, fontSizePx, widthPx) to avoid per-frame blur overhead.
 */
private fun buildCachedMirroredReflectionBitmap(
    context: Context,
    greeting: WelcomeGreeting,
    colorArgb: Int,
    fontSizePx: Float,
    blurRadiusPx: Float,
    widthPx: Int
): ImageBitmap? {
    if (widthPx <= 8) return null
    return try {
        val typeface: Typeface = ResourcesCompat.getFont(context, WelcomeTypography.fontResFor(greeting.script))
            ?: Typeface.DEFAULT_BOLD
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            this.typeface = typeface
            textSize = fontSizePx
            color = colorArgb
            if (blurRadiusPx > 0.5f) {
                maskFilter = BlurMaskFilter(blurRadiusPx, BlurMaskFilter.Blur.NORMAL)
            }
        }
        val textDir = if (greeting.isRtl) TextDirectionHeuristics.RTL else TextDirectionHeuristics.LTR
        val layout = StaticLayout.Builder
            .obtain(greeting.text, 0, greeting.text.length, paint, widthPx)
            .setAlignment(Layout.Alignment.ALIGN_CENTER)
            .setTextDirection(textDir)
            .setIncludePad(true)
            .setMaxLines(1)
            .build()

        val padY = (blurRadiusPx * 2f).toInt().coerceAtLeast(4)
        val outH = (layout.height + padY).coerceAtLeast(24)
        val bitmap = Bitmap.createBitmap(widthPx, outH, Bitmap.Config.ARGB_8888)
        val canvas = AndroidCanvas(bitmap)

        // Draw flipped upside-down across the text baseline so reflected glyphs mirror upward cleanly
        canvas.save()
        canvas.translate(0f, layout.height.toFloat())
        canvas.scale(1f, -1f)
        layout.draw(canvas)
        canvas.restore()

        // Fade smoothly from ~24% opacity near the mirror plane down to 0% into the white canvas
        val maskPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_IN)
            shader = LinearGradient(
                0f,
                0f,
                0f,
                outH.toFloat(),
                intArrayOf(
                    android.graphics.Color.argb(61, 0, 0, 0),
                    android.graphics.Color.argb(28, 0, 0, 0),
                    android.graphics.Color.argb(0, 0, 0, 0)
                ),
                floatArrayOf(0f, 0.45f, 0.95f),
                Shader.TileMode.CLAMP
            )
        }
        canvas.drawRect(0f, 0f, widthPx.toFloat(), outH.toFloat(), maskPaint)
        bitmap.asImageBitmap()
    } catch (_: Throwable) {
        null
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun MultilingualAnimatedWelcomeScreen(
    onLongPressStaffLock: () -> Unit = {}
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    var isStarted by remember {
        mutableStateOf(lifecycleOwner.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED))
    }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, _ ->
            isStarted = lifecycleOwner.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    val reducedMotion = remember(context, isStarted) { isReducedMotionEnabled(context) }
    val powerSave = remember(context, isStarted) { isPowerSaveActive(context) }
    val animateMotion = isStarted && !reducedMotion && !powerSave

    var elapsedNanos by remember { mutableLongStateOf(0L) }
    LaunchedEffect(animateMotion) {
        if (!animateMotion) return@LaunchedEffect
        var lastFrameNanos = withFrameNanos { it }
        while (true) {
            withFrameNanos { now ->
                val delta = (now - lastFrameNanos).coerceIn(0L, 100_000_000L)
                elapsedNanos += delta
                lastFrameNanos = now
            }
        }
    }

    val lanes = remember { buildWelcomeLanes() }
    val density = LocalDensity.current
    val slotHeightDp: Dp = 205.dp
    val cycleHeightPx = with(density) { (slotHeightDp * 6).toPx() }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(WelcomePureWhite)
            .clipToBounds()
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // Generous pure-white stage containing 4 floating typography lanes (no cards, no borders)
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(horizontal = BigiSpacing.md)
                    .clipToBounds()
            ) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                    modifier = Modifier.fillMaxSize()
                ) {
                    lanes.forEach { lane ->
                        FloatingTypographyLane(
                            lane = lane,
                            slotHeightDp = slotHeightDp,
                            cycleHeightPx = cycleHeightPx,
                            elapsedNanos = elapsedNanos,
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxHeight()
                        )
                    }
                }
            }

            // Minimalist stationary branding at bottom (displayed once, no box, no border)
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .fillMaxWidth()
                    .background(WelcomePureWhite)
                    .padding(top = 6.dp, bottom = 14.dp)
            ) {
                Text(
                    text = "BIGI AWASAANA",
                    fontFamily = WelcomeTypography.interMedium,
                    color = WelcomeCharcoal,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                    letterSpacing = 4.5.sp,
                    maxLines = 1,
                    softWrap = false
                )
            }
        }

        // Discreet Top-Right 48dp Authorized Staff Exit Control
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .align(Alignment.TopEnd)
                .zIndex(20f)
                .padding(BigiSpacing.xs)
                .size(BigiSizes.TouchTargetMin)
                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                .combinedClickable(
                    onClick = { /* Ignored intentionally in Customer Mode */ },
                    onLongClick = onLongPressStaffLock
                )
        ) {
            Icon(
                imageVector = Icons.Default.Lock,
                contentDescription = "Staff Lock Hold",
                tint = WelcomeCharcoal.copy(alpha = 0.28f),
                modifier = Modifier.size(16.dp)
            )
        }
    }
}

private fun computeLaneOffsetPx(
    lane: WelcomeLaneSpec,
    elapsedNanos: Long,
    cycleHeightPx: Float
): Float {
    val rawFraction = ((elapsedNanos % lane.durationNanos).toDouble() / lane.durationNanos.toDouble()).toFloat()
    val phase = (lane.initialPhase + rawFraction) % 1f
    return if (lane.scrollUp) {
        -phase * cycleHeightPx
    } else {
        (-1f + phase) * cycleHeightPx
    }
}

@Composable
private fun FloatingTypographyLane(
    lane: WelcomeLaneSpec,
    slotHeightDp: Dp,
    cycleHeightPx: Float,
    elapsedNanos: Long,
    modifier: Modifier = Modifier
) {
    var laneWidthPx by remember { mutableIntStateOf(0) }

    Box(
        modifier = modifier
            .onSizeChanged { laneWidthPx = it.width }
            .clipToBounds()
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .graphicsLayer {
                    translationY = computeLaneOffsetPx(lane, elapsedNanos, cycleHeightPx)
                }
        ) {
            repeat(2) { copyIdx ->
                lane.greetings.forEachIndexed { idx, greeting ->
                    val isOrange = ((idx + lane.laneIndex + copyIdx) % 2 == 1)
                    val color = if (isOrange) WelcomeBrandOrange else WelcomeCharcoal
                    WelcomeWordWithReflection(
                        greeting = greeting,
                        color = color,
                        slotHeightDp = slotHeightDp,
                        laneWidthPx = laneWidthPx
                    )
                }
            }
        }
    }
}

@Composable
private fun WelcomeWordWithReflection(
    greeting: WelcomeGreeting,
    color: Color,
    slotHeightDp: Dp,
    laneWidthPx: Int
) {
    val context = LocalContext.current
    val density = LocalDensity.current
    val fontSizeSp = WelcomeTypography.fontSizeSpFor(greeting)
    val fontSizePx = with(density) { fontSizeSp.sp.toPx() }
    val blurRadiusPx = with(density) { 2.5.dp.toPx() }
    val reflectionHeightDp = (fontSizeSp * 1.38f).dp

    val cachedReflection = remember(greeting.text, color.value, fontSizePx, laneWidthPx) {
        buildCachedMirroredReflectionBitmap(
            context = context,
            greeting = greeting,
            colorArgb = color.toArgb(),
            fontSizePx = fontSizePx,
            blurRadiusPx = blurRadiusPx,
            widthPx = laneWidthPx
        )
    }

    val layoutDir = if (greeting.isRtl) LayoutDirection.Rtl else LayoutDirection.Ltr

    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
        modifier = Modifier
            .fillMaxWidth()
            .height(slotHeightDp)
    ) {
        // Primary crisp unblurred typography
        CompositionLocalProvider(LocalLayoutDirection provides layoutDir) {
            Text(
                text = greeting.text,
                color = color,
                fontFamily = WelcomeTypography.fontFamilyFor(greeting.script),
                fontSize = fontSizeSp.sp,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
                maxLines = 1,
                softWrap = false,
                style = TextStyle(
                    textDirection = if (greeting.isRtl) TextDirection.Rtl else TextDirection.Ltr
                ),
                modifier = Modifier.fillMaxWidth()
            )
        }

        // Cached Gaussian-blurred mirrored duplicate immediately underneath
        if (cachedReflection != null) {
            Image(
                bitmap = cachedReflection,
                contentDescription = null,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(reflectionHeightDp)
                    .offset(y = (-4).dp)
            )
        }
    }
}
