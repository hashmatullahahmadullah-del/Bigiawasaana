package com.bigiawasaana.pos.customer.security

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/**
 * BIGI AWASAANA POS — HARDWARE-BACKED DEVICE CREDENTIAL STORAGE
 *
 * Implements hardware-backed AES256-GCM encrypted storage for:
 * - Device Auth Token (32-byte cryptographically secure token)
 * - Device Identifier (registered terminal hardware ID)
 * - Paired Register ID
 *
 * Backed by Android KeyStore on Google Pixel 8a (Titan M2 security chip).
 */
class SecureDeviceStorage(context: Context) {

    private val masterKey = MasterKey.Builder(context)
        .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
        .build()

    private val sharedPreferences: SharedPreferences = EncryptedSharedPreferences.create(
        context,
        "bigi_pos_secure_prefs",
        masterKey,
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
    )

    fun saveDeviceCredentials(deviceId: String, deviceAuthToken: String, registerId: String) {
        sharedPreferences.edit()
            .putString(KEY_DEVICE_ID, deviceId)
            .putString(KEY_AUTH_TOKEN, deviceAuthToken)
            .putString(KEY_REGISTER_ID, registerId)
            .apply()
    }

    fun getDeviceId(): String? = sharedPreferences.getString(KEY_DEVICE_ID, null)

    fun getDeviceAuthToken(): String? = sharedPreferences.getString(KEY_AUTH_TOKEN, null)

    fun getPairedRegisterId(): String? = sharedPreferences.getString(KEY_REGISTER_ID, null)

    fun clearCredentials() {
        sharedPreferences.edit().clear().apply()
    }

    companion object {
        private const val KEY_DEVICE_ID = "sec_device_id"
        private const val KEY_AUTH_TOKEN = "sec_device_token"
        private const val KEY_REGISTER_ID = "sec_register_id"
    }
}
