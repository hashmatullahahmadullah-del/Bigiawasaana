package com.bigiawasaana.pos.customer.kiosk

import android.app.admin.DeviceAdminReceiver
import android.content.Context
import android.content.Intent

/**
 * Authorized Device Admin Receiver supporting Managed Dedicated-Device Lock Task Mode (Mode B)
 * when explicitly provisioned by the device owner (without silent enrollment or factory reset).
 */
class PosDeviceAdminReceiver : DeviceAdminReceiver() {
    override fun onEnabled(context: Context, intent: Intent) {
        super.onEnabled(context, intent)
    }
}
