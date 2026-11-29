package com.bigiawasaana.pos.design

import android.app.Activity
import android.graphics.Color as AndroidColor
import android.os.Build
import android.view.Window
import android.view.WindowManager
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner

/**
 * Applies or exits true Android immersive fullscreen using WindowInsetsControllerCompat.
 * Handles Pixel 8a display cutouts cleanly and restores transient swipe bars behavior.
 */
object ImmersiveFullscreenHelper {

    fun applyWindowFullscreen(window: Window?, fullscreen: Boolean) {
        if (window == null) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val lp = window.attributes
            lp.layoutInDisplayCutoutMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
            } else {
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
            window.attributes = lp
        }

        @Suppress("DEPRECATION")
        window.statusBarColor = AndroidColor.WHITE
        @Suppress("DEPRECATION")
        window.navigationBarColor = AndroidColor.WHITE

        WindowCompat.setDecorFitsSystemWindows(window, !fullscreen)
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.isAppearanceLightStatusBars = true
        controller.isAppearanceLightNavigationBars = true
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE

        if (fullscreen) {
            controller.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
        }
    }
}

/**
 * Re-applies immersive fullscreen automatically across:
 * - Composition changes
 * - Lifecycle ON_RESUME
 * - Keyboard (IME) dismissal
 * - Window focus restoration after dialogs or system prompts
 */
@Composable
fun MaintainImmersiveFullscreen(enabled: Boolean) {
    val view = LocalView.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val latestEnabled by rememberUpdatedState(enabled)

    if (view.isInEditMode) return
    val window = (view.context as? Activity)?.window

    LaunchedEffect(enabled) {
        ImmersiveFullscreenHelper.applyWindowFullscreen(window, enabled)
    }

    // Monitor IME height returning to 0 so closing keyboard restores hidden system bars cleanly
    val imeBottomPx = WindowInsets.ime.getBottom(LocalDensity.current)
    LaunchedEffect(imeBottomPx, enabled) {
        if (enabled && imeBottomPx == 0) {
            ImmersiveFullscreenHelper.applyWindowFullscreen(window, true)
        }
    }

    DisposableEffect(lifecycleOwner, view) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                ImmersiveFullscreenHelper.applyWindowFullscreen(window, latestEnabled)
            }
        }
        val focusListener = android.view.ViewTreeObserver.OnWindowFocusChangeListener { hasFocus ->
            if (hasFocus) {
                ImmersiveFullscreenHelper.applyWindowFullscreen(window, latestEnabled)
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        view.viewTreeObserver.addOnWindowFocusChangeListener(focusListener)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
            if (view.viewTreeObserver.isAlive) {
                view.viewTreeObserver.removeOnWindowFocusChangeListener(focusListener)
            }
        }
    }
}

/**
 * Pads only for hardware display cutouts (camera hole-punch on Pixel 8a) while keeping
 * full-bleed white surfaces and hiding system bars in immersive mode.
 */
fun Modifier.safeCutoutPadding(): Modifier = composed {
    this.windowInsetsPadding(WindowInsets.displayCutout)
}

/**
 * Pads only top and horizontal display cutout insets (ideal for top app toolbars inside a Scaffold).
 */
fun Modifier.safeTopHorizontalCutoutPadding(): Modifier = composed {
    this.windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))
}

/**
 * Pads only horizontal and bottom display cutout insets (prevents double top cutout padding below a topBar).
 */
fun Modifier.safeHorizontalBottomCutoutPadding(): Modifier = composed {
    this.windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom))
}
