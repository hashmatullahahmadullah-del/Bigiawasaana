package com.bigiawasaana.pos.customer.ui

import android.content.Context
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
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
 * Six customer welcome greetings using offline bundled Noto fonts and exact Unicode codepoints.
 * Exposed as internal for unit tests covering script coverage, RTL directionality, and lane generation.
 */
internal val WELCOME_GREETINGS: List<WelcomeGreeting> = listOf(
    WelcomeGreeting("WELCOME", WelcomeScript.LATIN, isRtl = false),
    WelcomeGreeting("BIENVENIDOS", WelcomeScript.LATIN, isRtl = false),
    WelcomeGreeting("\u0938\u094D\u0935\u093E\u0917\u0924 \u0939\u0948", WelcomeScript.DEVANAGARI, isRtl = false), // स्वागत है (Hindi)
    WelcomeGreeting("\u062E\u0648\u0634 \u0622\u0645\u062F\u06CC\u062F", WelcomeScript.ARABIC_SCRIPT, isRtl = true), // خوش آمدید (Urdu/Dari)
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
    // 4 alternating vertical lanes: Lane 1 Up, Lane 2 Down, Lane 3 Up, Lane 4 Down
    val s = WELCOME_GREETINGS
    return listOf(
        WelcomeLaneSpec(
            laneIndex = 0,
            scrollUp = true,
            durationNanos = 24_000_000_000L,
            initialPhase = 0.05f,
            greetings = listOf(s[0], s[3], s[2], s[5], s[1], s[4])
        ),
        WelcomeLaneSpec(
            laneIndex = 1,
            scrollUp = false,
            durationNanos = 28_000_000_000L,
            initialPhase = 0.35f,
            greetings = listOf(s[4], s[1], s[5], s[0], s[3], s[2])
        ),
        WelcomeLaneSpec(
            laneIndex = 2,
            scrollUp = true,
            durationNanos = 26_000_000_000L,
            initialPhase = 0.62f,
            greetings = listOf(s[2], s[5], s[0], s[4], s[1], s[3])
        ),
        WelcomeLaneSpec(
            laneIndex = 3,
            scrollUp = false,
            durationNanos = 30_000_000_000L,
            initialPhase = 0.18f,
            greetings = listOf(s[5], s[2], s[3], s[1], s[4], s[0])
        )
    )
}

private val WelcomeBgDark = Color(0xFF0B0B0D)
private val WelcomeTileCardBg = Color(0xFF141519)
private val WelcomeTileBorder = Color(0xFF23262E)
private val WelcomeEmberOrange = Color(0xFFFF6A00)
private val WelcomeMutedSlate = Color(0xFFB5BAC4)

private object WelcomeFonts {
    val latinExtraBold: FontFamily = FontFamily(Font(R.font.noto_sans_extrabold, FontWeight.ExtraBold))
    val arabicBold: FontFamily = FontFamily(Font(R.font.noto_sans_arabic_bold, FontWeight.Bold))
    val devanagariBold: FontFamily = FontFamily(Font(R.font.noto_sans_devanagari_bold, FontWeight.Bold))

    fun forScript(script: WelcomeScript): FontFamily = when (script) {
        WelcomeScript.LATIN -> latinExtraBold
        WelcomeScript.DEVANAGARI -> devanagariBold
        WelcomeScript.ARABIC_SCRIPT -> arabicBold
    }
}

private fun isReducedMotionEnabled(context: Context): Boolean {
    return try {
        val scale = Settings.Global.getFloat(
            context.contentResolver,
            Settings.Global.ANIMATOR_DURATION_SCALE,
            1.0f
        )
        scale == 0f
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
    val tileHeightDp: Dp = 84.dp
    val cycleHeightDp: Dp = tileHeightDp * 6
    val cycleHeightPx = with(density) { cycleHeightDp.toPx() }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(WelcomeBgDark)
            .clipToBounds()
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // Primary Animated 4-Lane Stage + Central Focal Brand
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .clipToBounds()
            ) {
                WelcomeLanesGrid(
                    lanes = lanes,
                    tileHeightDp = tileHeightDp,
                    cycleHeightPx = cycleHeightPx,
                    elapsedNanos = elapsedNanos,
                    modifier = Modifier.fillMaxSize()
                )

                // Top & bottom subtle edge vignette so scrolling words feel framed cleanly
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(32.dp)
                        .align(Alignment.TopCenter)
                        .background(
                            Brush.verticalGradient(
                                colors = listOf(WelcomeBgDark, Color.Transparent)
                            )
                        )
                )
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(36.dp)
                        .align(Alignment.BottomCenter)
                        .background(
                            Brush.verticalGradient(
                                colors = listOf(Color.Transparent, WelcomeBgDark)
                            )
                        )
                )

                // Central Focal Point (Solid crisp Obsidian plinth, Ember border)
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier
                        .align(Alignment.Center)
                        .clip(RoundedCornerShape(BigiSizes.RadiusMd))
                        .background(WelcomeBgDark)
                        .border(2.dp, WelcomeEmberOrange, RoundedCornerShape(BigiSizes.RadiusMd))
                        .padding(horizontal = 36.dp, vertical = 22.dp)
                ) {
                    Text(
                        text = "BIGI AWASAANA",
                        fontFamily = WelcomeFonts.latinExtraBold,
                        color = Color.White,
                        fontSize = 32.sp,
                        fontWeight = FontWeight.ExtraBold,
                        letterSpacing = 2.5.sp,
                        maxLines = 1,
                        softWrap = false
                    )
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = "From the Silk Road",
                        fontFamily = WelcomeFonts.latinExtraBold,
                        color = WelcomeEmberOrange,
                        fontSize = 18.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 1.sp,
                        maxLines = 1,
                        softWrap = false
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    Text(
                        text = "Your order will appear here automatically",
                        color = WelcomeMutedSlate,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        textAlign = TextAlign.Center,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            // Lightweight Clipped Blurred Vertical Mirror Reflection Strip ONLY on Welcome Screen
            val reflectionBlurModifier = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                Modifier.blur(radius = 8.dp)
            } else {
                Modifier
            }
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(64.dp)
                    .background(WelcomeBgDark)
                    .clipToBounds()
            ) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(horizontal = BigiSpacing.md)
                        .then(reflectionBlurModifier)
                        .graphicsLayer {
                            scaleY = -1f
                            alpha = 0.28f
                        }
                ) {
                    lanes.forEach { lane ->
                        val offsetPx = computeLaneOffsetPx(lane, elapsedNanos, cycleHeightPx)
                        val previewGreeting = lane.greetings[((offsetPx / (cycleHeightPx / 6f)).toInt().mod(6))]
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxHeight()
                                .padding(vertical = 4.dp)
                                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                .background(WelcomeTileCardBg)
                        ) {
                            GreetingText(
                                greeting = previewGreeting,
                                isOrange = (lane.laneIndex % 2 == 1),
                                fontSizeSp = 19
                            )
                        }
                    }
                }
                // Countertop fade mask into solid obsidian at bottom
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(
                            Brush.verticalGradient(
                                colors = listOf(
                                    Color.Transparent,
                                    WelcomeBgDark.copy(alpha = 0.72f),
                                    WelcomeBgDark
                                )
                            )
                        )
                )
            }
        }

        // Top Z-Order Discreet 48dp Staff Lock Long-Press Target
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .align(Alignment.TopEnd)
                .zIndex(20f)
                .padding(BigiSpacing.sm)
                .size(BigiSizes.TouchTargetMin)
                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                .combinedClickable(
                    onClick = { /* Ignored intentionally for customer mode */ },
                    onLongClick = onLongPressStaffLock
                )
        ) {
            Icon(
                imageVector = Icons.Default.Lock,
                contentDescription = "Staff Lock Hold",
                tint = Color(0xFF707684),
                modifier = Modifier.size(18.dp)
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
    // Upward moves 0 -> -cycleHeightPx; Downward moves -cycleHeightPx -> 0
    return if (lane.scrollUp) {
        -phase * cycleHeightPx
    } else {
        (-1f + phase) * cycleHeightPx
    }
}

@Composable
private fun WelcomeLanesGrid(
    lanes: List<WelcomeLaneSpec>,
    tileHeightDp: Dp,
    cycleHeightPx: Float,
    elapsedNanos: Long,
    modifier: Modifier = Modifier
) {
    Row(
        horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
        modifier = modifier.padding(horizontal = BigiSpacing.md)
    ) {
        lanes.forEach { lane ->
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxHeight()
                    .clipToBounds()
            ) {
                // Render two concatenated 6-tile blocks vertically via GPU translationY for seamless infinite loop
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
                            Box(
                                contentAlignment = Alignment.Center,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(tileHeightDp)
                                    .padding(vertical = 5.dp)
                                    .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                    .background(WelcomeTileCardBg)
                                    .border(1.dp, WelcomeTileBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                                    .padding(horizontal = 8.dp)
                            ) {
                                GreetingText(
                                    greeting = greeting,
                                    isOrange = isOrange,
                                    fontSizeSp = if (greeting.script == WelcomeScript.LATIN) 20 else 23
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
private fun GreetingText(
    greeting: WelcomeGreeting,
    isOrange: Boolean,
    fontSizeSp: Int
) {
    val layoutDir = if (greeting.isRtl) LayoutDirection.Rtl else LayoutDirection.Ltr
    CompositionLocalProvider(LocalLayoutDirection provides layoutDir) {
        Text(
            text = greeting.text,
            color = if (isOrange) WelcomeEmberOrange else Color.White,
            fontFamily = WelcomeFonts.forScript(greeting.script),
            fontSize = fontSizeSp.sp,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            style = TextStyle(
                textDirection = if (greeting.isRtl) TextDirection.Rtl else TextDirection.Ltr
            )
        )
    }
}
