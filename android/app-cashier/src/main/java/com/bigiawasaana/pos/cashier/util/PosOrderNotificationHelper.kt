package com.bigiawasaana.pos.cashier.util

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.bigiawasaana.pos.cashier.MainActivity
import com.bigiawasaana.pos.cashier.R
import com.bigiawasaana.pos.cashier.data.model.PosOrder
import java.util.Locale

/**
 * Reliable Android notification + non-intrusive chime helper for incoming online,
 * website, pickup, delivery, scheduled, and confirmed catering orders.
 */
open class PosOrderNotificationHelper(private val context: Context) {

    companion object {
        const val CHANNEL_ID = "bigi_online_orders_channel"
        const val EXTRA_ORDER_ID = "extra_open_order_id"
    }

    open fun ensureChannel() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
                val existing = manager.getNotificationChannel(CHANNEL_ID)
                if (existing == null) {
                    val channel = NotificationChannel(
                        CHANNEL_ID,
                        "Online & Scheduled Orders",
                        NotificationManager.IMPORTANCE_HIGH
                    ).apply {
                        description = "Alerts cashiers when new website, pickup, delivery, or catering orders arrive."
                        enableVibration(true)
                    }
                    manager.createNotificationChannel(channel)
                }
            }
        } catch (_: Throwable) {
            // Safe no-op under JVM unit tests
        }
    }

    open fun notifyNewOnlineOrder(order: PosOrder, suppressSound: Boolean) {
        try {
            ensureChannel()

            val canPostNotification = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                    PackageManager.PERMISSION_GRANTED
            } else {
                true
            }

            if (canPostNotification) {
                val intent = Intent(context, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                    putExtra(EXTRA_ORDER_ID, order.orderId)
                }
                val pendingIntent = PendingIntent.getActivity(
                    context,
                    order.orderId.hashCode(),
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )

                val typeLabel = when {
                    order.isCatering -> "Catering"
                    order.orderType.equals("delivery", ignoreCase = true) -> "Delivery"
                    order.orderType.equals("pickup", ignoreCase = true) -> "Pickup"
                    order.orderType.equals("scheduled", ignoreCase = true) || order.isScheduled -> "Scheduled"
                    else -> "Online"
                }
                val orderNum = order.displayNumber.ifBlank { order.orderId.takeLast(6).uppercase(Locale.US) }
                val totalStr = String.format(Locale.US, "$%.2f", order.grandTotal)
                val title = "New $typeLabel Order #$orderNum"
                val body = "${order.customerName} • ${order.itemCount} items • $totalStr (${order.paymentStatus})"

                val notification = NotificationCompat.Builder(context, CHANNEL_ID)
                    .setSmallIcon(R.drawable.logo)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                    .setAutoCancel(true)
                    .setContentIntent(pendingIntent)
                    .build()

                NotificationManagerCompat.from(context).notify(order.orderId.hashCode(), notification)
            }

            if (!suppressSound) {
                playAlertFeedback()
            }
        } catch (_: Throwable) {
            // Safe no-op under JVM unit tests or restricted device environments
        }
    }

    private fun playAlertFeedback() {
        Thread {
            try {
                val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                    vm?.defaultVibrator
                } else {
                    @Suppress("DEPRECATION")
                    context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                }
                vibrator?.vibrate(VibrationEffect.createOneShot(180L, VibrationEffect.DEFAULT_AMPLITUDE))
            } catch (_: Throwable) {}

            var toneGen: ToneGenerator? = null
            try {
                toneGen = ToneGenerator(AudioManager.STREAM_NOTIFICATION, 75)
                toneGen.startTone(ToneGenerator.TONE_PROP_BEEP2, 320)
                Thread.sleep(360)
            } catch (_: Throwable) {
            } finally {
                try {
                    toneGen?.release()
                } catch (_: Throwable) {}
            }
        }.start()
    }
}
