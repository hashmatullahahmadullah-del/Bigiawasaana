package com.bigiawasaana.pos.customer

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.core.content.ContextCompat
import com.bigiawasaana.pos.customer.model.*
import com.bigiawasaana.pos.customer.theme.BigiAwasaanaCustomerTerminalTheme
import com.bigiawasaana.pos.customer.ui.CustomerTerminalRoot
import com.bigiawasaana.pos.customer.viewmodel.CustomerTerminalViewModel

/**
 * BIGI AWASAANA POS — GOOGLE PIXEL 8A CUSTOMER TERMINAL
 *
 * Phase 3B: Root Compose Activity & Kiosk Display
 */
class MainActivity : ComponentActivity() {

    private val requestPermissionsLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { permissions ->
        val fine = permissions[Manifest.permission.ACCESS_FINE_LOCATION] ?: false
        val coarse = permissions[Manifest.permission.ACCESS_COARSE_LOCATION] ?: false
        Log.i("MainActivity", "Square SDK required permissions updated: fine=$fine, coarse=$coarse")
    }

    private fun checkAndRequestPermissions() {
        val permissionsNeeded = mutableListOf<String>()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            permissionsNeeded.add(Manifest.permission.ACCESS_FINE_LOCATION)
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            permissionsNeeded.add(Manifest.permission.ACCESS_COARSE_LOCATION)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                permissionsNeeded.add(Manifest.permission.BLUETOOTH_CONNECT)
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED) {
                permissionsNeeded.add(Manifest.permission.BLUETOOTH_SCAN)
            }
        }
        if (permissionsNeeded.isNotEmpty()) {
            requestPermissionsLauncher.launch(permissionsNeeded.toTypedArray())
        }
    }

    private val viewModel: CustomerTerminalViewModel by viewModels {
        object : androidx.lifecycle.ViewModelProvider.Factory {
            override fun <T : androidx.lifecycle.ViewModel> create(modelClass: Class<T>): T {
                val bridge = com.bigiawasaana.pos.customer.sdk.SquareSandboxPaymentsBridge(application)
                @Suppress("UNCHECKED_CAST")
                return CustomerTerminalViewModel(bridge) as T
            }
        }
    }

    private fun enableImmersiveMode() {
        androidx.core.view.WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = androidx.core.view.WindowCompat.getInsetsController(window, window.decorView)
        controller.systemBarsBehavior =
            androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(androidx.core.view.WindowInsetsCompat.Type.systemBars())
    }

    override fun onResume() {
        super.onResume()
        enableImmersiveMode()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            enableImmersiveMode()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Lock to Landscape orientation
        requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE

        // Immersive Full-Screen: Hide status bar and navigation bar immediately
        enableImmersiveMode()

        // Keep screen awake for customer-facing checkout terminal
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        // Ensure Square Mobile Payments SDK required runtime permissions are granted
        checkAndRequestPermissions()

        // Initialize hardware-backed secure storage
        val secureStorage = com.bigiawasaana.pos.customer.security.SecureDeviceStorage(applicationContext)
        val savedToken = secureStorage.getDeviceAuthToken() ?: "sec_token_pixel8a_abc123xyz789"
        val savedDeviceId = secureStorage.getDeviceId() ?: "pixel8a_terminal_01"
        val savedRegisterId = secureStorage.getPairedRegisterId() ?: "reg_chromebook_01"

        if (secureStorage.getDeviceAuthToken() != null) {
            viewModel.setPairingStatus(true, savedRegisterId)
        }

        // Start live real-time synchronization with POS register backend over secure HTTPS
        val syncEngine = com.bigiawasaana.pos.customer.sync.PosTerminalSyncEngine(
            initialBaseUrl = "https://us-central1-bigi-awasaana-staging.cloudfunctions.net/posDeviceApi",
            deviceId = savedDeviceId,
            deviceAuthToken = savedToken
        )
        viewModel.startLiveSync(syncEngine)

        setContent {
            BigiAwasaanaCustomerTerminalTheme {
                val screenState by viewModel.screenState.collectAsState()
                val currentSession by viewModel.currentSession.collectAsState()
                val remainingSeconds by viewModel.remainingSeconds.collectAsState()
                val isOnline by viewModel.isOnline.collectAsState()
                val isPaired by viewModel.isPaired.collectAsState()
                val pairedRegisterId by viewModel.pairedRegisterId.collectAsState()
                val pairingError by viewModel.pairingError.collectAsState()
                val isPairingLoading by viewModel.isPairingLoading.collectAsState()
                val eligibleDrinks by viewModel.eligibleDrinks.collectAsState()

                Box(modifier = Modifier.fillMaxSize()) {
                    CustomerTerminalRoot(
                        screenState = screenState,
                        session = currentSession,
                        remainingSeconds = remainingSeconds,
                        isOnline = isOnline,
                        isPaired = isPaired,
                        pairedRegisterId = pairedRegisterId,
                        pairingError = pairingError,
                        isPairingLoading = isPairingLoading,
                        eligibleDrinks = eligibleDrinks,
                        onOpenPairing = { viewModel.openPairingScreen() },
                        onCancelPairing = { viewModel.cancelPairing() },
                        onSubmitPairingCode = { code -> viewModel.submitPairingCode(code, secureStorage) },
                        onSelectPromotionType = { type -> viewModel.selectPromotionType(type) },
                        onSelectFreeDrink = { drink -> viewModel.selectFreeDrink(drink) },
                        onSkipPromotion = { viewModel.skipPromotion() },
                        onCancelPromotion = { viewModel.cancelPendingPromotion() },
                        onProceedToOrder = { viewModel.proceedToOrderReview() },
                        onBackToPromotion = { viewModel.navigateBackToPromotion() },
                        onSelectTip = { opt, custom -> viewModel.selectTip(opt, custom) },
                        onPay = { viewModel.startPayment() },
                        onEditOrder = { viewModel.requestEditOrder() },
                        onSimulateNfcTap = { approve -> viewModel.processSimulatedNfcTap(approve) },
                        onRetryPayment = { viewModel.retryPaymentAfterFailure() },
                        onProceedToReceipt = { viewModel.proceedToReceiptSelection() },
                        onSelectReceipt = { choice, contact -> viewModel.selectReceipt(choice, contact) },
                        onResetToIdle = { viewModel.resetToIdle() }
                    )
                }
            }
        }
    }
}
