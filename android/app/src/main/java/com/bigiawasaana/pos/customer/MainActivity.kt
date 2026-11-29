package com.bigiawasaana.pos.customer

import android.Manifest
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.bigiawasaana.pos.customer.kiosk.KioskController
import com.bigiawasaana.pos.customer.kiosk.KioskStatusSnapshot
import com.bigiawasaana.pos.customer.model.ScreenState
import com.bigiawasaana.pos.customer.sdk.SquareSandboxPaymentsBridge
import com.bigiawasaana.pos.customer.security.PasscodeCheckResult
import com.bigiawasaana.pos.customer.security.SecureDeviceStorage
import com.bigiawasaana.pos.customer.security.StaffPasscodeManager
import com.bigiawasaana.pos.customer.sync.PairResult
import com.bigiawasaana.pos.customer.sync.PosTerminalSyncEngine
import com.bigiawasaana.pos.customer.theme.BigiAwasaanaCustomerTerminalTheme
import com.bigiawasaana.pos.customer.ui.CustomerTerminalRoot
import com.bigiawasaana.pos.customer.ui.PairingCodeEntryScreen
import com.bigiawasaana.pos.customer.ui.StaffTerminalGateScreen
import com.bigiawasaana.pos.customer.ui.VerifyStaffExitDialog
import com.bigiawasaana.pos.customer.viewmodel.CustomerTerminalViewModel
import com.bigiawasaana.pos.design.ImmersiveFullscreenHelper
import com.bigiawasaana.pos.design.MaintainImmersiveFullscreen
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * BIGI AWASAANA POS — GOOGLE PIXEL 8A CUSTOMER TERMINAL (V2)
 * Automatic immersive fullscreen, staff passcode-gated Customer Mode,
 * and genuine Android Kiosk protection (Mode A App Pinning / Mode B Managed Lock Task).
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
                val bridge = SquareSandboxPaymentsBridge(application)
                @Suppress("UNCHECKED_CAST")
                return CustomerTerminalViewModel(bridge) as T
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        ImmersiveFullscreenHelper.applyWindowFullscreen(window, fullscreen = true)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        checkAndRequestPermissions()

        val secureStorage = SecureDeviceStorage(applicationContext)
        val savedDeviceId = secureStorage.getOrCreateInstallationDeviceId()
        val rawSavedToken = secureStorage.getDeviceAuthToken()
        val savedToken = rawSavedToken ?: ""
        val savedRegisterId = secureStorage.getPairedRegisterId() ?: "reg_chromebook_01"

        viewModel.setPairingStatus(!rawSavedToken.isNullOrBlank(), savedRegisterId)

        val syncEngine = PosTerminalSyncEngine(
            initialBaseUrl = "https://us-central1-bigi-awasaana-staging.cloudfunctions.net/posDeviceApi",
            deviceId = savedDeviceId,
            deviceAuthToken = savedToken
        )
        viewModel.startLiveSync(syncEngine)

        val passcodeManager = StaffPasscodeManager(applicationContext)

        setContent {
            val activity = this
            val coroutineScope = rememberCoroutineScope()

            // Initial opening outside an authorized session requires staff authentication first.
            var isCustomerModeActive by remember { mutableStateOf(false) }
            var showStaffExitPrompt by remember { mutableStateOf(false) }
            var showStaffPairingScreen by remember { mutableStateOf(false) }
            var hasConfiguredPin by remember { mutableStateOf(passcodeManager.hasConfiguredPasscode()) }
            var selectedKioskMode by remember { mutableStateOf(passcodeManager.getPreferredKioskMode()) }
            var kioskStatus by remember {
                mutableStateOf(KioskController.inspectKioskStatus(activity, selectedKioskMode))
            }
            var staffAuthError by remember { mutableStateOf<String?>(null) }
            var staffExitError by remember { mutableStateOf<String?>(null) }
            var lockoutSecondsRemaining by remember { mutableStateOf(passcodeManager.getLockoutRemainingSeconds()) }
            var securityLogs by remember { mutableStateOf(passcodeManager.getSecurityLogs()) }

            MaintainImmersiveFullscreen(enabled = true)

            // Countdown lockout timer while rate-limited
            LaunchedEffect(lockoutSecondsRemaining) {
                while (lockoutSecondsRemaining > 0L) {
                    delay(1000L)
                    lockoutSecondsRemaining = passcodeManager.getLockoutRemainingSeconds()
                }
            }

            // Re-inspect genuine OS lock task / pinning state on ON_RESUME
            val lifecycleOwner = LocalLifecycleOwner.current
            DisposableEffect(lifecycleOwner, selectedKioskMode) {
                val obs = LifecycleEventObserver { _, event ->
                    if (event == Lifecycle.Event.ON_RESUME) {
                        kioskStatus = KioskController.inspectKioskStatus(activity, selectedKioskMode)
                        securityLogs = passcodeManager.getSecurityLogs()
                    }
                }
                lifecycleOwner.lifecycle.addObserver(obs)
                onDispose { lifecycleOwner.lifecycle.removeObserver(obs) }
            }

            val screenState by viewModel.screenState.collectAsState()
            val currentSession by viewModel.currentSession.collectAsState()
            val autoReturnSecondsLeft by viewModel.autoReturnSecondsLeft.collectAsState()
            val customTipWarning by viewModel.customTipWarning.collectAsState()
            val isOnline by viewModel.isOnline.collectAsState()
            val isPaired by viewModel.isPaired.collectAsState()
            val pairedRegisterId by viewModel.pairedRegisterId.collectAsState()
            val pairingError by viewModel.pairingError.collectAsState()
            val isPairingLoading by viewModel.isPairingLoading.collectAsState()
            val eligibleDrinks by viewModel.eligibleDrinks.collectAsState()

            // Prevent back gesture from exiting Customer Mode or breaking active checkout
            BackHandler(enabled = isCustomerModeActive) {
                when {
                    showStaffExitPrompt -> showStaffExitPrompt = false
                    screenState == ScreenState.PROMOTION -> viewModel.proceedToOrderReview()
                    else -> Unit // Customer Mode stays safely inside checkout/idle until staff unlocks
                }
            }

            BigiAwasaanaCustomerTerminalTheme {
                Box(modifier = Modifier.fillMaxSize()) {
                    if (!isCustomerModeActive) {
                        if (showStaffPairingScreen) {
                            PairingCodeEntryScreen(
                                errorMessage = pairingError,
                                isLoading = isPairingLoading,
                                onSubmit = { code ->
                                    viewModel.submitPairingCode(code, secureStorage) {
                                        showStaffPairingScreen = false
                                    }
                                },
                                onCancel = {
                                    viewModel.cancelPairing()
                                    showStaffPairingScreen = false
                                }
                            )
                        } else {
                            StaffTerminalGateScreen(
                                hasPasscodeConfigured = hasConfiguredPin,
                                kioskStatus = kioskStatus,
                                selectedKioskMode = selectedKioskMode,
                                isPaired = isPaired,
                                pairedRegisterId = pairedRegisterId,
                                securityLogs = securityLogs,
                                lockoutSecondsRemaining = lockoutSecondsRemaining,
                                errorMessage = staffAuthError,
                                onSelectKioskMode = { mode ->
                                    selectedKioskMode = mode
                                    passcodeManager.setPreferredKioskMode(mode)
                                    kioskStatus = KioskController.inspectKioskStatus(activity, mode)
                                    securityLogs = passcodeManager.getSecurityLogs()
                                },
                                onSetupInitialPasscode = { pin, confirmPin ->
                                    val res = passcodeManager.configureInitialPasscode(pin, confirmPin)
                                    if (res.isSuccess) {
                                        hasConfiguredPin = true
                                        staffAuthError = null
                                        securityLogs = passcodeManager.getSecurityLogs()
                                    } else {
                                        staffAuthError = res.exceptionOrNull()?.message
                                    }
                                },
                                onVerifyAndActivateCustomerMode = { pin ->
                                    when (val check = passcodeManager.verifyPasscode(pin, "ENTER_CUSTOMER_MODE")) {
                                        is PasscodeCheckResult.Verified -> {
                                            staffAuthError = null
                                            lockoutSecondsRemaining = 0L
                                            isCustomerModeActive = true
                                            ImmersiveFullscreenHelper.applyWindowFullscreen(activity.window, fullscreen = true)
                                            kioskStatus = KioskController.activateKiosk(activity, selectedKioskMode)
                                            passcodeManager.recordSecurityEvent("CUSTOMER_MODE_ACTIVE:${kioskStatus.actualState.name}")
                                            securityLogs = passcodeManager.getSecurityLogs()
                                        }
                                        is PasscodeCheckResult.Rejected -> {
                                            staffAuthError = check.message
                                            lockoutSecondsRemaining = 0L
                                            securityLogs = passcodeManager.getSecurityLogs()
                                        }
                                        is PasscodeCheckResult.RateLimited -> {
                                            staffAuthError = "Locked for ${check.remainingSeconds}s"
                                            lockoutSecondsRemaining = check.remainingSeconds
                                            securityLogs = passcodeManager.getSecurityLogs()
                                        }
                                        PasscodeCheckResult.NotConfigured -> {
                                            hasConfiguredPin = false
                                        }
                                    }
                                },
                                onChangePasscode = { oldPin, newPin, confirmPin ->
                                    val res = passcodeManager.changePasscode(oldPin, newPin, confirmPin)
                                    staffAuthError = if (res.isSuccess) null else res.exceptionOrNull()?.message
                                    lockoutSecondsRemaining = passcodeManager.getLockoutRemainingSeconds()
                                    securityLogs = passcodeManager.getSecurityLogs()
                                },
                                onRecoverPasscodeWithCode = { pairCode, newPin, confirmPin, callback ->
                                    coroutineScope.launch {
                                        val pairRes = syncEngine.pairDevice(pairCode)
                                        if (pairRes is PairResult.Success) {
                                            secureStorage.saveDeviceCredentials(
                                                deviceId = syncEngine.deviceId,
                                                deviceAuthToken = pairRes.deviceAuthToken,
                                                registerId = pairRes.authorizedRegisterId
                                            )
                                            viewModel.setPairingStatus(true, pairRes.authorizedRegisterId)
                                            val resetRes = passcodeManager.resetPasscodeViaAuthorizedRecovery(newPin, confirmPin)
                                            lockoutSecondsRemaining = passcodeManager.getLockoutRemainingSeconds()
                                            securityLogs = passcodeManager.getSecurityLogs()
                                            callback(resetRes)
                                        } else {
                                            val errMsg = (pairRes as? PairResult.Failure)?.error ?: "Invalid pairing code"
                                            passcodeManager.recordSecurityEvent("OWNER_RECOVERY_DENIED")
                                            securityLogs = passcodeManager.getSecurityLogs()
                                            callback(Result.failure(IllegalArgumentException(errMsg)))
                                        }
                                    }
                                },
                                onOpenPairing = { showStaffPairingScreen = true },
                                onExitApplication = {
                                    kioskStatus = KioskController.deactivateKiosk(activity, selectedKioskMode)
                                    finishAffinity()
                                }
                            )
                        }
                    } else {
                        CustomerTerminalRoot(
                            screenState = screenState,
                            session = currentSession,
                            autoReturnSecondsLeft = autoReturnSecondsLeft,
                            customTipWarning = customTipWarning,
                            isOnline = isOnline,
                            pairingError = pairingError,
                            isPairingLoading = isPairingLoading,
                            eligibleDrinks = eligibleDrinks,
                            onLongPressStaffLock = {
                                staffExitError = null
                                lockoutSecondsRemaining = passcodeManager.getLockoutRemainingSeconds()
                                showStaffExitPrompt = true
                            },
                            onCancelPairing = { viewModel.cancelPairing() },
                            onSubmitPairingCode = { code -> viewModel.submitPairingCode(code, secureStorage) },
                            onSelectPromotionType = { type -> viewModel.selectPromotionType(type) },
                            onSelectFreeDrink = { drink -> viewModel.selectFreeDrink(drink) },
                            onSkipPromotion = { viewModel.skipPromotion() },
                            onBackToPromotion = { viewModel.navigateBackToPromotion() },
                            onContinueToTip = { viewModel.proceedToTipSelection() },
                            onBackToOrderSummary = { viewModel.navigateBackToOrderReview() },
                            onSelectTip = { opt, custom -> viewModel.selectTip(opt, custom) },
                            onPay = { viewModel.startPayment() },
                            onEditOrder = { viewModel.requestEditOrder() },
                            onRetryPayment = { viewModel.retryPaymentAfterFailure() },
                            onResetToIdle = { viewModel.resetToIdle() }
                        )

                        if (showStaffExitPrompt) {
                            VerifyStaffExitDialog(
                                lockoutSecondsRemaining = lockoutSecondsRemaining,
                                errorMessage = staffExitError,
                                onSubmitPin = { pin ->
                                    when (val check = passcodeManager.verifyPasscode(pin, "EXIT_CUSTOMER_MODE")) {
                                        is PasscodeCheckResult.Verified -> {
                                            staffExitError = null
                                            showStaffExitPrompt = false
                                            isCustomerModeActive = false
                                            kioskStatus = KioskController.deactivateKiosk(activity, selectedKioskMode)
                                            passcodeManager.recordSecurityEvent("CUSTOMER_MODE_EXITED")
                                            securityLogs = passcodeManager.getSecurityLogs()
                                        }
                                        is PasscodeCheckResult.Rejected -> {
                                            staffExitError = check.message
                                            lockoutSecondsRemaining = 0L
                                            securityLogs = passcodeManager.getSecurityLogs()
                                        }
                                        is PasscodeCheckResult.RateLimited -> {
                                            staffExitError = "Locked for ${check.remainingSeconds}s"
                                            lockoutSecondsRemaining = check.remainingSeconds
                                            securityLogs = passcodeManager.getSecurityLogs()
                                        }
                                        PasscodeCheckResult.NotConfigured -> {
                                            showStaffExitPrompt = false
                                        }
                                    }
                                },
                                onCancel = {
                                    staffExitError = null
                                    showStaffExitPrompt = false
                                }
                            )
                        }
                    }
                }
            }
        }
    }
}
