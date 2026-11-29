package com.bigiawasaana.pos.customer.security

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.bigiawasaana.pos.customer.kiosk.KioskOperatingMode
import java.security.MessageDigest
import java.security.SecureRandom
import java.text.SimpleDateFormat
import java.util.Base64
import java.util.Date
import java.util.Locale
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/**
 * Hardware-backed Storage Abstraction for Passcode Security (allows unit testing without AndroidKeyStore).
 */
interface PasscodeKeyValueStore {
    fun getString(key: String): String?
    fun getInt(key: String, default: Int): Int
    fun getLong(key: String, default: Long): Long
    fun putValues(
        strings: Map<String, String?> = emptyMap(),
        ints: Map<String, Int> = emptyMap(),
        longs: Map<String, Long> = emptyMap()
    )
    fun clearAll()
}

class InMemoryPasscodeStore : PasscodeKeyValueStore {
    private val map = mutableMapOf<String, Any>()
    override fun getString(key: String): String? = map[key] as? String
    override fun getInt(key: String, default: Int): Int = (map[key] as? Int) ?: default
    override fun getLong(key: String, default: Long): Long = (map[key] as? Long) ?: default
    override fun putValues(strings: Map<String, String?>, ints: Map<String, Int>, longs: Map<String, Long>) {
        strings.forEach { (k, v) -> if (v == null) map.remove(k) else map[k] = v }
        ints.forEach { (k, v) -> map[k] = v }
        longs.forEach { (k, v) -> map[k] = v }
    }
    override fun clearAll() = map.clear()
}

class EncryptedPasscodeStore(context: Context) : PasscodeKeyValueStore {
    private val prefs: SharedPreferences

    init {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        prefs = EncryptedSharedPreferences.create(
            context,
            "bigi_customer_kiosk_auth_prefs",
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
    }

    override fun getString(key: String): String? = prefs.getString(key, null)
    override fun getInt(key: String, default: Int): Int = prefs.getInt(key, default)
    override fun getLong(key: String, default: Long): Long = prefs.getLong(key, default)
    override fun putValues(strings: Map<String, String?>, ints: Map<String, Int>, longs: Map<String, Long>) {
        prefs.edit().apply {
            strings.forEach { (k, v) -> if (v == null) remove(k) else putString(k, v) }
            ints.forEach { (k, v) -> putInt(k, v) }
            longs.forEach { (k, v) -> putLong(k, v) }
            apply()
        }
    }
    override fun clearAll() = prefs.edit().clear().apply()
}

sealed class PasscodeCheckResult {
    object Verified : PasscodeCheckResult()
    data class Rejected(val message: String, val remainingAttempts: Int) : PasscodeCheckResult()
    data class RateLimited(val remainingSeconds: Long) : PasscodeCheckResult()
    object NotConfigured : PasscodeCheckResult()
}

/**
 * Hardware-backed PBKDF2-HMAC-SHA256 Staff Passcode & Kiosk Mode Credential Manager.
 * - Zero hardcoded/default/bypass PINs anywhere in source, resources, or logs.
 * - Salted 120,000-iteration PBKDF2 hash stored exclusively in EncryptedSharedPreferences.
 * - Persists failed attempt throttling and sanitized security audit logs.
 */
class StaffPasscodeManager(
    private val store: PasscodeKeyValueStore,
    private val nowProvider: () -> Long = { System.currentTimeMillis() }
) {
    constructor(context: Context) : this(EncryptedPasscodeStore(context.applicationContext))

    companion object {
        private const val KEY_HASH = "staff_pin_pbkdf2_hash"
        private const val KEY_SALT = "staff_pin_salt_b64"
        private const val KEY_FAILED_ATTEMPTS = "staff_pin_failed_attempts"
        private const val KEY_LOCKED_UNTIL_MS = "staff_pin_locked_until_ms"
        private const val KEY_PREFERRED_KIOSK_MODE = "preferred_kiosk_mode"
        private const val KEY_SECURITY_LOGS = "sanitized_security_events"

        const val MAX_ATTEMPTS = 5
        const val LOCKOUT_DURATION_MS = 5 * 60 * 1000L // 5 minutes
        private const val PBKDF2_ITERATIONS = 120_000
        private const val HASH_KEY_BITS = 256
    }

    fun hasConfiguredPasscode(): Boolean {
        return !store.getString(KEY_HASH).isNullOrBlank() && !store.getString(KEY_SALT).isNullOrBlank()
    }

    fun getPreferredKioskMode(): KioskOperatingMode {
        val raw = store.getString(KEY_PREFERRED_KIOSK_MODE)
        return KioskOperatingMode.entries.find { it.name == raw } ?: KioskOperatingMode.MODE_A_APP_PINNING
    }

    fun setPreferredKioskMode(mode: KioskOperatingMode) {
        store.putValues(strings = mapOf(KEY_PREFERRED_KIOSK_MODE to mode.name))
        appendSecurityEvent("KIOSK_MODE_SELECTED:${mode.name}")
    }

    fun getLockoutRemainingSeconds(): Long {
        val lockedUntil = store.getLong(KEY_LOCKED_UNTIL_MS, 0L)
        val now = nowProvider()
        if (lockedUntil <= now) return 0L
        return ((lockedUntil - now) + 999L) / 1000L
    }

    fun getSecurityLogs(): List<String> {
        val raw = store.getString(KEY_SECURITY_LOGS).orEmpty()
        if (raw.isBlank()) return emptyList()
        return raw.split("\n").filter { it.isNotBlank() }
    }

    fun configureInitialPasscode(pin: String, confirmPin: String): Result<Unit> {
        if (hasConfiguredPasscode()) {
            return Result.failure(IllegalStateException("Terminal passcode already configured. Use PIN change or Owner recovery."))
        }
        return saveNewPinInternal(pin, confirmPin, eventTag = "INITIAL_STAFF_PIN_CONFIGURED")
    }

    fun verifyPasscode(candidatePin: String, contextEvent: String = "STAFF_AUTH"): PasscodeCheckResult {
        if (!hasConfiguredPasscode()) {
            return PasscodeCheckResult.NotConfigured
        }

        val lockoutSecs = getLockoutRemainingSeconds()
        if (lockoutSecs > 0L) {
            appendSecurityEvent("AUTH_BLOCKED_RATE_LIMIT:$contextEvent")
            return PasscodeCheckResult.RateLimited(lockoutSecs)
        }

        val storedHashB64 = store.getString(KEY_HASH).orEmpty()
        val storedSaltB64 = store.getString(KEY_SALT).orEmpty()
        val salt = try { Base64.getDecoder().decode(storedSaltB64) } catch (_: Throwable) { ByteArray(0) }
        val expectedHash = try { Base64.getDecoder().decode(storedHashB64) } catch (_: Throwable) { ByteArray(0) }

        val cleanCandidate = candidatePin.trim()
        val candidateHash = if (salt.isNotEmpty() && cleanCandidate.isNotEmpty()) {
            deriveHash(cleanCandidate, salt)
        } else ByteArray(0)

        val isMatch = expectedHash.isNotEmpty() &&
            candidateHash.isNotEmpty() &&
            MessageDigest.isEqual(expectedHash, candidateHash)

        if (isMatch) {
            store.putValues(
                ints = mapOf(KEY_FAILED_ATTEMPTS to 0),
                longs = mapOf(KEY_LOCKED_UNTIL_MS to 0L)
            )
            appendSecurityEvent("AUTH_VERIFIED:$contextEvent")
            return PasscodeCheckResult.Verified
        }

        val nextCount = store.getInt(KEY_FAILED_ATTEMPTS, 0) + 1
        if (nextCount >= MAX_ATTEMPTS) {
            val lockUntil = nowProvider() + LOCKOUT_DURATION_MS
            store.putValues(
                ints = mapOf(KEY_FAILED_ATTEMPTS to nextCount),
                longs = mapOf(KEY_LOCKED_UNTIL_MS to lockUntil)
            )
            appendSecurityEvent("AUTH_LOCKED_5MIN:$contextEvent")
            return PasscodeCheckResult.RateLimited(LOCKOUT_DURATION_MS / 1000L)
        }

        val remaining = (MAX_ATTEMPTS - nextCount).coerceAtLeast(0)
        store.putValues(ints = mapOf(KEY_FAILED_ATTEMPTS to nextCount))
        appendSecurityEvent("AUTH_REJECTED:$contextEvent:remaining=$remaining")
        return PasscodeCheckResult.Rejected(
            message = "Incorrect passcode. $remaining attempt(s) remaining.",
            remainingAttempts = remaining
        )
    }

    fun changePasscode(currentPin: String, newPin: String, confirmNewPin: String): Result<Unit> {
        when (val check = verifyPasscode(currentPin, "CHANGE_PIN_CHECK")) {
            is PasscodeCheckResult.Verified -> Unit
            is PasscodeCheckResult.RateLimited ->
                return Result.failure(IllegalStateException("Locked for ${check.remainingSeconds}s due to repeated failures."))
            is PasscodeCheckResult.Rejected ->
                return Result.failure(IllegalArgumentException(check.message))
            PasscodeCheckResult.NotConfigured ->
                return Result.failure(IllegalStateException("Passcode is not configured yet."))
        }
        return saveNewPinInternal(newPin, confirmNewPin, eventTag = "STAFF_PIN_ROTATED")
    }

    /**
     * Authorized Owner Recovery after Cashier Register pairing verification (`pairDevice(code)` succeeded).
     * Allows resetting the terminal PIN without storing any hardcoded backdoor PIN in the APK.
     */
    fun resetPasscodeViaAuthorizedRecovery(newPin: String, confirmNewPin: String): Result<Unit> {
        val res = saveNewPinInternal(newPin, confirmNewPin, eventTag = "OWNER_RECOVERY_PIN_RESET")
        if (res.isSuccess) {
            store.putValues(
                ints = mapOf(KEY_FAILED_ATTEMPTS to 0),
                longs = mapOf(KEY_LOCKED_UNTIL_MS to 0L)
            )
        }
        return res
    }

    fun recordSecurityEvent(event: String) {
        appendSecurityEvent(event)
    }

    private fun saveNewPinInternal(pin: String, confirmPin: String, eventTag: String): Result<Unit> {
        val clean = pin.trim()
        val cleanConfirm = confirmPin.trim()
        if (clean.length !in 4..8 || !clean.all { it.isDigit() }) {
            return Result.failure(IllegalArgumentException("Passcode must be 4 to 8 numeric digits."))
        }
        if (clean != cleanConfirm) {
            return Result.failure(IllegalArgumentException("Passcodes do not match."))
        }

        val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
        val hash = deriveHash(clean, salt)
        store.putValues(
            strings = mapOf(
                KEY_SALT to Base64.getEncoder().encodeToString(salt),
                KEY_HASH to Base64.getEncoder().encodeToString(hash)
            ),
            ints = mapOf(KEY_FAILED_ATTEMPTS to 0),
            longs = mapOf(KEY_LOCKED_UNTIL_MS to 0L)
        )
        appendSecurityEvent(eventTag)
        return Result.success(Unit)
    }

    private fun deriveHash(pin: String, salt: ByteArray): ByteArray {
        val spec = PBEKeySpec(pin.toCharArray(), salt, PBKDF2_ITERATIONS, HASH_KEY_BITS)
        return try {
            SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
        } finally {
            spec.clearPassword()
        }
    }

    private fun appendSecurityEvent(event: String) {
        val sanitized = event.replace(Regex("[\\r\\n]"), " ").take(80)
        val ts = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date(nowProvider()))
        val entry = "[$ts] $sanitized"
        val updated = (listOf(entry) + getSecurityLogs()).take(50)
        store.putValues(strings = mapOf(KEY_SECURITY_LOGS to updated.joinToString("\n")))
    }
}
