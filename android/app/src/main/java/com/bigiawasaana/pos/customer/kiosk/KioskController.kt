package com.bigiawasaana.pos.customer.kiosk

import android.app.Activity
import android.app.ActivityManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.os.Build

enum class KioskOperatingMode(val title: String, val subtitle: String) {
    MODE_A_APP_PINNING(
        title = "Mode A — App Pinning",
        subtitle = "Uses Android screen pinning (unpin requires Android device PIN/pattern/biometric)."
    ),
    MODE_B_MANAGED_KIOSK(
        title = "Mode B — Managed Kiosk",
        subtitle = "Uses Device Policy Controller Lock Task Mode (requires explicit Device Owner provisioning & package allowlisting)."
    )
}

enum class ActualKioskState(val label: String) {
    MANAGED_LOCK_TASK("Managed Lock Task Active"),
    APP_PINNING_ACTIVE("App Pinning Active"),
    INACTIVE("OS Kiosk Inactive")
}

data class KioskStatusSnapshot(
    val actualState: ActualKioskState = ActualKioskState.INACTIVE,
    val preferredMode: KioskOperatingMode = KioskOperatingMode.MODE_A_APP_PINNING,
    val isDeviceOwner: Boolean = false,
    val isPackageAllowlisted: Boolean = false,
    val lockTaskModeStateInt: Int = ActivityManager.LOCK_TASK_MODE_NONE,
    val sdkVersionInt: Int = Build.VERSION.SDK_INT,
    val statusNote: String = ""
)

/**
 * Genuine Android Lock Task & Screen Pinning Kiosk Controller.
 * Strictly distinguishes actual OS lockTaskModeState & DPC allowlist from in-app fullscreen/PIN UI.
 */
object KioskController {

    fun adminComponent(context: Context): ComponentName =
        ComponentName(context, PosDeviceAdminReceiver::class.java)

    fun inspectKioskStatus(
        context: Context,
        preferredMode: KioskOperatingMode
    ): KioskStatusSnapshot {
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val pkg = context.packageName

        val isDeviceOwner = try {
            dpm?.isDeviceOwnerApp(pkg) == true
        } catch (_: Throwable) {
            false
        }

        val isAllowlisted = try {
            dpm?.isLockTaskPermitted(pkg) == true
        } catch (_: Throwable) {
            false
        }

        val lockStateInt = try {
            am?.lockTaskModeState ?: ActivityManager.LOCK_TASK_MODE_NONE
        } catch (_: Throwable) {
            ActivityManager.LOCK_TASK_MODE_NONE
        }

        val actual = when {
            lockStateInt == ActivityManager.LOCK_TASK_MODE_LOCKED && isAllowlisted -> ActualKioskState.MANAGED_LOCK_TASK
            lockStateInt == ActivityManager.LOCK_TASK_MODE_PINNED -> ActualKioskState.APP_PINNING_ACTIVE
            else -> ActualKioskState.INACTIVE
        }

        val note = when (actual) {
            ActualKioskState.MANAGED_LOCK_TASK ->
                "Managed Kiosk enforced by Android OS ($pkg allowlisted)."
            ActualKioskState.APP_PINNING_ACTIVE ->
                "Android Screen Pinning active. Unpinning uses system device credential."
            ActualKioskState.INACTIVE -> {
                if (preferredMode == KioskOperatingMode.MODE_B_MANAGED_KIOSK && !isAllowlisted) {
                    "Package is NOT DPC-allowlisted for Managed Lock Task Mode. Provision as Device Owner or use Mode A App Pinning."
                } else {
                    "Screen pinning not yet confirmed in Android OS or exited."
                }
            }
        }

        return KioskStatusSnapshot(
            actualState = actual,
            preferredMode = preferredMode,
            isDeviceOwner = isDeviceOwner,
            isPackageAllowlisted = isAllowlisted,
            lockTaskModeStateInt = lockStateInt,
            sdkVersionInt = Build.VERSION.SDK_INT,
            statusNote = note
        )
    }

    /**
     * Activates authentic OS kiosk mode:
     * - Mode B: Verifies package is allowlisted (or allowlists strictly THIS package if Device Owner) before startLockTask().
     * - Mode A: Requests standard Android Screen Pinning via startLockTask().
     */
    fun activateKiosk(
        activity: Activity,
        preferredMode: KioskOperatingMode
    ): KioskStatusSnapshot {
        val dpm = activity.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
        val pkg = activity.packageName
        val isDeviceOwner = try { dpm?.isDeviceOwnerApp(pkg) == true } catch (_: Throwable) { false }

        if (preferredMode == KioskOperatingMode.MODE_B_MANAGED_KIOSK && isDeviceOwner && dpm != null) {
            try {
                // Strictly allowlist ONLY our own package (Square PaymentActivity runs inside our package).
                dpm.setLockTaskPackages(adminComponent(activity), arrayOf(pkg))
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    dpm.setLockTaskFeatures(
                        adminComponent(activity),
                        DevicePolicyManager.LOCK_TASK_FEATURE_NONE
                    )
                }
            } catch (_: Throwable) {}
        }

        val isAllowlisted = try { dpm?.isLockTaskPermitted(pkg) == true } catch (_: Throwable) { false }

        // Only start managed lock task without fallback if allowlisted; for Mode A (or unprovisioned Mode B preview),
        // Android OS invokes Screen Pinning (`LOCK_TASK_MODE_PINNED`) rather than Managed Lock Task (`LOCK_TASK_MODE_LOCKED`).
        try {
            if (preferredMode == KioskOperatingMode.MODE_A_APP_PINNING || isAllowlisted) {
                activity.startLockTask()
            }
        } catch (_: Throwable) {}

        return inspectKioskStatus(activity, preferredMode)
    }

    fun deactivateKiosk(
        activity: Activity,
        preferredMode: KioskOperatingMode
    ): KioskStatusSnapshot {
        try {
            activity.stopLockTask()
        } catch (_: Throwable) {}
        return inspectKioskStatus(activity, preferredMode)
    }
}
