package com.bigiawasaana.pos.customer.sync

import com.bigiawasaana.pos.customer.model.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/**
 * BIGI AWASAANA CUSTOMER TERMINAL — REAL-TIME SYNCHRONIZATION ENGINE
 *
 * Connects the Google Pixel 8a to the POS backend via HTTP REST synchronization:
 * - Real-time polling for checkout sessions pushed from Chromebook
 * - Bidirectional pre-tax tip confirmation and cryptographic nonce receipt
 * - Simulated NFC tap completion (isolated from production KDS)
 * - Device heartbeat and status reporting
 */
open class PosTerminalSyncEngine(
    initialBaseUrl: String = "https://us-central1-bigi-awasaana-staging.cloudfunctions.net/posDeviceApi",
    val deviceId: String = "pixel8a_terminal_01",
    private val deviceAuthToken: String = "sec_token_pixel8a_abc123xyz789"
) {

    private var activeBaseUrl: String = initialBaseUrl.trimEnd('/')
    private var activeDeviceAuthToken: String = deviceAuthToken

    val baseUrl: String
        get() = activeBaseUrl

    val currentAuthToken: String
        get() = activeDeviceAuthToken

    fun setBaseUrl(url: String) {
        activeBaseUrl = url.trimEnd('/')
    }

    fun updateCredentials(token: String) {
        activeDeviceAuthToken = token
    }

    /**
     * Redeems a 6-digit register pairing code from the customer terminal device.
     */
    suspend fun pairDevice(code: String): PairResult = withContext(Dispatchers.IO) {
        try {
            val cleanCode = code.replace("\\s+".toRegex(), "").trim()
            val url = URL("$baseUrl/pair")
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.doOutput = true
            conn.connectTimeout = 5000
            conn.readTimeout = 5000

            val body = JSONObject().apply {
                put("code", cleanCode)
                put("deviceId", deviceId)
                put("deviceName", "Google Pixel 8a")
                put("deviceModel", "Pixel 8a")
            }

            val writer = OutputStreamWriter(conn.outputStream)
            writer.write(body.toString())
            writer.flush()
            writer.close()

            val statusCode = conn.responseCode
            if (statusCode == 200) {
                val reader = BufferedReader(InputStreamReader(conn.inputStream))
                val responseText = reader.readText()
                reader.close()

                val json = JSONObject(responseText)
                if (json.optBoolean("success")) {
                    val token = json.optString("deviceAuthToken")
                    val regId = json.optString("authorizedRegisterId", "reg_chromebook_01")
                    updateCredentials(token)
                    return@withContext PairResult.Success(token, regId)
                } else {
                    return@withContext PairResult.Failure(json.optString("error", "Pairing rejected by server."))
                }
            } else {
                val stream = conn.errorStream ?: conn.inputStream
                val reader = BufferedReader(InputStreamReader(stream))
                val errText = reader.readText()
                reader.close()
                val errJson = try { JSONObject(errText) } catch (e: Exception) { null }
                val msg = errJson?.optString("error") ?: "Pairing failed (HTTP $statusCode)"
                return@withContext PairResult.Failure(msg)
            }
        } catch (e: Exception) {
            return@withContext PairResult.Failure(e.message ?: "Network error during pairing.")
        }
    }

    /**
     * Polls the backend for active checkout sessions directed to this Pixel 8a.
     * Communicates securely over HTTPS with the Firebase Cloud Functions endpoint.
     */
    open suspend fun pollSession(): SessionPollResult = withContext(Dispatchers.IO) {
        try {
            val encDev = URLEncoder.encode(deviceId, "UTF-8")
            val encTok = URLEncoder.encode(activeDeviceAuthToken, "UTF-8")
            val urlString = "$baseUrl/session?deviceId=$encDev&token=$encTok"
            val url = URL(urlString)
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "GET"
            conn.connectTimeout = 4000
            conn.readTimeout = 5000

            if (conn.responseCode == 200) {
                val reader = BufferedReader(InputStreamReader(conn.inputStream))
                val responseText = reader.readText()
                reader.close()

                val json = JSONObject(responseText)
                if (json.optBoolean("success") && !json.isNull("session")) {
                    val sObj = json.getJSONObject("session")
                    val session = parseSessionJson(sObj)
                    return@withContext SessionPollResult.Active(session)
                } else {
                    return@withContext SessionPollResult.Idle
                }
            } else {
                android.util.Log.w("PosTerminalSync", "Polled HTTPS $baseUrl -> HTTP ${conn.responseCode}")
                return@withContext SessionPollResult.Error("HTTP ${conn.responseCode}")
            }
        } catch (e: Exception) {
            android.util.Log.w("PosTerminalSync", "Failed to connect to HTTPS $baseUrl: ${e.message}")
            return@withContext SessionPollResult.Error(e.message ?: "Network error")
        }
    }

    suspend fun fetchActiveSession(): CheckoutSession? {
        return when (val res = pollSession()) {
            is SessionPollResult.Active -> res.session
            else -> null
        }
    }

    /**
     * Confirms customer pre-tax tip choice and receives cryptographic payment nonce from server.
     */
    open suspend fun confirmTip(
        sessionId: String,
        tipType: String,
        customAmount: Double,
        quoteVersion: String,
        tipRevision: Int = 0
    ): TipConfirmResult = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/confirmTip")
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.doOutput = true
            conn.connectTimeout = 3000
            conn.readTimeout = 3000

            val body = JSONObject().apply {
                put("sessionId", sessionId)
                put("deviceId", deviceId)
                put("token", activeDeviceAuthToken)
                put("selectedTipType", tipType)
                put("customTipAmount", customAmount)
                put("quoteVersion", quoteVersion)
                put("tipRevision", tipRevision)
            }

            val writer = OutputStreamWriter(conn.outputStream)
            writer.write(body.toString())
            writer.flush()
            writer.close()

            if (conn.responseCode == 200) {
                val reader = BufferedReader(InputStreamReader(conn.inputStream))
                val responseText = reader.readText()
                reader.close()

                val json = JSONObject(responseText)
                if (json.optBoolean("success")) {
                    return@withContext TipConfirmResult.Success(
                        tipCents = json.optLong("tipCents"),
                        finalTotalCents = json.optLong("finalTotalCents"),
                        paymentNonce = json.optString("paymentNonce"),
                        tipRevision = json.optInt("tipRevision", tipRevision)
                    )
                }
            } else {
                val reader = BufferedReader(InputStreamReader(conn.errorStream ?: conn.inputStream))
                val errText = reader.readText()
                reader.close()
                val errJson = JSONObject(errText)
                return@withContext TipConfirmResult.Failure(errJson.optString("error", "Tip confirmation rejected"))
            }
        } catch (e: Exception) {
            return@withContext TipConfirmResult.Failure(e.message ?: "Network error during tip confirmation")
        }
        TipConfirmResult.Failure("Unknown tip confirmation failure")
    }

    @Volatile
    private var nextPaymentAttemptId: String? = null

    /**
     * Notifies POS backend of checkout session status change (e.g. PAYMENT_PROCESSING, READY_FOR_PAYMENT).
     */
    open suspend fun notifySessionStatus(sessionId: String, status: String, lastError: String? = null): Boolean = withContext(Dispatchers.IO) {
        val attemptId = if (status == "PAYMENT_PROCESSING") nextPaymentAttemptId else null
        if (status == "PAYMENT_PROCESSING") nextPaymentAttemptId = null
        try {
            val url = URL("$baseUrl/session/status")
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.doOutput = true
            conn.connectTimeout = 4000
            conn.readTimeout = 5000

            val body = JSONObject().apply {
                put("sessionId", sessionId)
                put("deviceId", deviceId)
                put("token", activeDeviceAuthToken)
                put("status", status)
                if (!lastError.isNullOrBlank()) put("lastError", lastError)
                if (!attemptId.isNullOrBlank()) {
                    put("paymentAttemptId", attemptId)
                    put("sdkState", "PAYMENT_ACTIVITY_LAUNCHED")
                } else if (status == "READY_FOR_PAYMENT") {
                    put("sdkState", "CANCELED_BY_USER")
                }
            }

            val writer = OutputStreamWriter(conn.outputStream)
            writer.write(body.toString())
            writer.flush()
            writer.close()

            conn.responseCode == 200
        } catch (_: Exception) {
            false
        }
    }

    open suspend fun notifyPaymentProcessing(sessionId: String, paymentAttemptId: String? = null): Boolean {
        nextPaymentAttemptId = paymentAttemptId
        return notifySessionStatus(sessionId, "PAYMENT_PROCESSING")
    }

    open suspend fun notifyPaymentCanceled(sessionId: String): Boolean =
        notifySessionStatus(sessionId, "READY_FOR_PAYMENT")

    /**
     * Verifies and resolves an interrupted/stuck payment session directly with Square/backend.
     */
    open suspend fun inspectAndUnlockPayment(
        sessionId: String,
        paymentId: String = "",
        paymentAttemptId: String = ""
    ): ReconcileSessionOutcome = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/payments/reconcile")
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.doOutput = true
            conn.connectTimeout = 5000
            conn.readTimeout = 7000

            val body = JSONObject().apply {
                put("sessionId", sessionId)
                put("deviceId", deviceId)
                put("unlockIfUnpaid", true)
                if (paymentId.isNotBlank()) put("paymentId", paymentId)
                if (paymentAttemptId.isNotBlank()) put("paymentAttemptId", paymentAttemptId)
            }
            OutputStreamWriter(conn.outputStream).use {
                it.write(body.toString())
                it.flush()
            }

            val code = conn.responseCode
            val stream = if (code == 200) conn.inputStream else (conn.errorStream ?: conn.inputStream)
            val txt = stream?.let { BufferedReader(InputStreamReader(it)).use { r -> r.readText() } } ?: "{}"
            val json = try { JSONObject(txt) } catch (_: Exception) { JSONObject() }
            if (code == 200) {
                val st = json.optString("status", "")
                val state = json.optString("reconciliationState", "")
                return@withContext ReconcileSessionOutcome(
                    status = st,
                    unlocked = json.optBoolean("unlocked", false),
                    completedOrderId = json.optString("completedOrderId", ""),
                    inFlight = st == "PAYMENT_PROCESSING" && state == "IN_FLIGHT_ON_SQUARE",
                    verified = json.optBoolean("verified", true),
                    message = json.optString("message", "").takeIf { !it.contains("{") } ?: ""
                )
            }
            ReconcileSessionOutcome(
                status = "PAYMENT_PROCESSING",
                unlocked = false,
                verified = false,
                message = "Unable to verify payment right now."
            )
        } catch (_: Exception) {
            ReconcileSessionOutcome(
                status = "PAYMENT_PROCESSING",
                unlocked = false,
                verified = false,
                message = "Network error verifying payment."
            )
        }
    }

    /**
     * Reconciles a potentially unacknowledged Square payment directly against backend/Square.
     */
    open suspend fun reconcilePayment(sessionId: String, paymentId: String): PaymentTapResult = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/payments/reconcile")
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.doOutput = true
            conn.connectTimeout = 4000
            conn.readTimeout = 5000

            val body = JSONObject().apply {
                put("sessionId", sessionId)
                put("deviceId", deviceId)
                if (paymentId.isNotBlank()) put("paymentId", paymentId)
            }
            OutputStreamWriter(conn.outputStream).use {
                it.write(body.toString())
                it.flush()
            }

            val code = conn.responseCode
            val stream = if (code == 200) conn.inputStream else (conn.errorStream ?: conn.inputStream)
            val txt = stream?.let { BufferedReader(InputStreamReader(it)).use { r -> r.readText() } } ?: "{}"
            val json = try { JSONObject(txt) } catch (_: Exception) { JSONObject() }
            if (code == 200 && (json.optString("status") == "PAID" || json.optString("status") == "PAYMENT_SUCCESS")) {
                return@withContext PaymentTapResult.Success(
                    orderId = json.optString("completedOrderId", "pos_rec_ok"),
                    isSimulation = false
                )
            }
            PaymentTapResult.Declined(json.optString("message", "Verification incomplete (HTTP $code)"))
        } catch (e: Exception) {
            PaymentTapResult.Declined(e.message ?: "Network error verifying payment")
        }
    }

    /**
     * Sends simulated card tap to server for Phase 3C verification.
     */
    suspend fun completeSimulatedPayment(
        sessionId: String,
        paymentNonce: String,
        shouldSucceed: Boolean
    ): PaymentTapResult = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/simulateTap")
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.doOutput = true
            conn.connectTimeout = 4000
            conn.readTimeout = 4000

            val body = JSONObject().apply {
                put("sessionId", sessionId)
                put("deviceId", deviceId)
                put("token", activeDeviceAuthToken)
                put("paymentNonce", paymentNonce)
                put("simulationResult", if (shouldSucceed) "SUCCESS" else "DECLINED")
            }

            val writer = OutputStreamWriter(conn.outputStream)
            writer.write(body.toString())
            writer.flush()
            writer.close()

            if (conn.responseCode == 200) {
                val reader = BufferedReader(InputStreamReader(conn.inputStream))
                val responseText = reader.readText()
                reader.close()

                val json = JSONObject(responseText)
                if (json.optString("status") == "PAYMENT_SUCCESS") {
                    return@withContext PaymentTapResult.Success(
                        orderId = json.optString("orderId", "sim_ord_test"),
                        isSimulation = json.optBoolean("isSimulation", true)
                    )
                } else if (json.optString("status") == "PAYMENT_DECLINED") {
                    return@withContext PaymentTapResult.Declined(
                        reason = json.optString("reason", "Simulated card declined")
                    )
                }
            } else {
                val reader = BufferedReader(InputStreamReader(conn.errorStream ?: conn.inputStream))
                val errText = reader.readText()
                reader.close()
                return@withContext PaymentTapResult.Declined("Payment rejected by server ($errText)")
            }
        } catch (e: Exception) {
            return@withContext PaymentTapResult.Declined(e.message ?: "Network connection error")
        }
        PaymentTapResult.Declined("Unknown simulated payment error")
    }

    /**
     * Customer IDLE transitions are local-only so a delayed reset can never clear a cashier ticket or next order.
     */
    open suspend fun resetSessionOnServer(): Boolean = true

    /**
     * Notifies the Chromebook cashier that the customer requested item/order edits before payment.
     */
    open suspend fun notifyEditOrder(sessionId: String): Boolean = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/editRequest")
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.doOutput = true
            conn.connectTimeout = 3000
            conn.readTimeout = 3000

            val body = JSONObject().apply {
                put("sessionId", sessionId)
                put("deviceId", deviceId)
                put("token", activeDeviceAuthToken)
            }

            val writer = OutputStreamWriter(conn.outputStream)
            writer.write(body.toString())
            writer.flush()
            writer.close()

            conn.responseCode == 200
        } catch (e: Exception) {
            android.util.Log.w("PosTerminalSync", "Failed to notify edit order: ${e.message}")
            false
        }
    }

    /**
     * Phase 3F: Obtains Square Mobile Payments SDK authorization credentials from backend.
     */
    open suspend fun requestSdkAuthorization(): SdkAuthResult = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/sdkAuth")
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.doOutput = true
            conn.connectTimeout = 4000
            conn.readTimeout = 4000

            val body = JSONObject().apply {
                put("deviceId", deviceId)
                put("token", activeDeviceAuthToken)
            }

            val writer = OutputStreamWriter(conn.outputStream)
            writer.write(body.toString())
            writer.flush()
            writer.close()

            if (conn.responseCode == 200) {
                val reader = BufferedReader(InputStreamReader(conn.inputStream))
                val responseText = reader.readText()
                reader.close()
                val json = JSONObject(responseText)
                if (json.optBoolean("success")) {
                    return@withContext SdkAuthResult.Success(
                        appId = json.optString("appId"),
                        locationId = json.optString("locationId"),
                        accessToken = json.optString("accessToken")
                    )
                }
            }
            return@withContext SdkAuthResult.Failure("Failed to obtain SDK authorization from backend (HTTP ${conn.responseCode})")
        } catch (e: Exception) {
            return@withContext SdkAuthResult.Failure(e.message ?: "Network error during SDK authorization")
        }
    }

    /**
     * Phase 3F: Completes Square Mobile Payments SDK payment with backend.
     * Enforces that paid orders enter staging KDS and failed payments do not.
     */
    open suspend fun completeSquarePayment(
        sessionId: String,
        paymentNonce: String,
        squareResult: com.bigiawasaana.pos.customer.sdk.SquarePaymentResult
    ): PaymentTapResult = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/completePayment")
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.doOutput = true
            conn.connectTimeout = 5000
            conn.readTimeout = 5000

            val body = JSONObject().apply {
                put("sessionId", sessionId)
                put("deviceId", deviceId)
                put("token", activeDeviceAuthToken)
                put("paymentNonce", paymentNonce)

                when (squareResult) {
                    is com.bigiawasaana.pos.customer.sdk.SquarePaymentResult.Success -> {
                        put("paymentStatus", "SUCCESS")
                        put("squarePaymentResult", JSONObject().apply {
                            put("paymentId", squareResult.paymentId)
                            put("authorizationCode", squareResult.authorizationCode)
                            put("cardBrand", squareResult.cardBrand)
                            put("lastFour", squareResult.lastFour)
                            put("entryMethod", squareResult.entryMethod)
                            put("totalMoneyCents", squareResult.totalMoneyCents)
                            put("tipMoneyCents", squareResult.tipMoneyCents)
                        })
                    }
                    is com.bigiawasaana.pos.customer.sdk.SquarePaymentResult.Failure -> {
                        put("paymentStatus", "DECLINED")
                        put("errorMessage", squareResult.errorMessage)
                    }
                    is com.bigiawasaana.pos.customer.sdk.SquarePaymentResult.Canceled -> {
                        put("paymentStatus", "CANCELLED")
                    }
                }
            }

            val writer = OutputStreamWriter(conn.outputStream)
            writer.write(body.toString())
            writer.flush()
            writer.close()

            val statusCode = conn.responseCode
            val stream = if (statusCode == 200) conn.inputStream else (conn.errorStream ?: conn.inputStream)
            val reader = BufferedReader(InputStreamReader(stream))
            val responseText = reader.readText()
            reader.close()

            val json = try { JSONObject(responseText) } catch (e: Exception) { null }

            if (statusCode == 200 && json != null && (json.optString("status") == "PAYMENT_SUCCESS" || json.optString("status") == "ALREADY_COMPLETED")) {
                return@withContext PaymentTapResult.Success(
                    orderId = json.optString("orderId", "pos_ord_success"),
                    isSimulation = false
                )
            } else {
                val rawReason = json?.optString("message")?.takeIf { it.isNotBlank() && !it.contains("{") }
                    ?: json?.optString("error")?.substringAfter(":")?.trim()?.takeIf { it.isNotBlank() && !it.contains("{") }
                    ?: "Payment could not be completed. Please try again."
                return@withContext PaymentTapResult.Declined(rawReason)
            }
        } catch (e: Exception) {
            return@withContext PaymentTapResult.Declined("Connection interrupted while confirming payment. Tap Verify Payment.")
        }
    }

    open suspend fun confirmSplitCardTip(
        sessionId: String,
        tenderId: String,
        tipType: String,
        customAmount: String,
        tipRevision: Int = 0
    ): TipConfirmResult = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/split/card/tip")
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.doOutput = true
            conn.connectTimeout = 3500
            conn.readTimeout = 3500

            val body = JSONObject().apply {
                put("sessionId", sessionId)
                put("tenderId", tenderId)
                put("deviceId", deviceId)
                put("token", activeDeviceAuthToken)
                put("selectedTipType", tipType)
                put("customTipAmount", customAmount.replace("$", "").trim().toDoubleOrNull() ?: 0.0)
                put("tipRevision", tipRevision)
            }
            OutputStreamWriter(conn.outputStream).use { it.write(body.toString()) }

            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else (conn.errorStream ?: conn.inputStream)
            val txt = BufferedReader(InputStreamReader(stream)).use { it.readText() }
            val json = try { JSONObject(txt) } catch (_: Exception) { null }
            if (code == 200 && json != null) {
                val active = json.optJSONObject("activeSplitTender")
                return@withContext TipConfirmResult.Success(
                    tipCents = active?.optLong("tipCents", 0L) ?: 0L,
                    finalTotalCents = active?.optLong("totalToTapCents", 0L) ?: 0L,
                    paymentNonce = active?.optString("paymentNonce", "") ?: "",
                    tipRevision = active?.optInt("tipRevision", tipRevision) ?: tipRevision
                )
            }
            return@withContext TipConfirmResult.Failure(
                json?.optString("message", "").takeUnless { it.isNullOrBlank() }
                    ?: json?.optString("error", "Tip update failed")
                    ?: "Tip update failed"
            )
        } catch (e: Exception) {
            return@withContext TipConfirmResult.Failure(e.message ?: "Network error updating tip")
        }
    }

    open suspend fun notifySplitCardStatus(
        sessionId: String,
        tenderId: String,
        status: String,
        paymentAttemptId: String? = null,
        lastError: String? = null
    ): Boolean = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/split/card/status")
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.doOutput = true
            conn.connectTimeout = 3500
            conn.readTimeout = 3500

            val body = JSONObject().apply {
                put("sessionId", sessionId)
                put("tenderId", tenderId)
                put("deviceId", deviceId)
                put("token", activeDeviceAuthToken)
                put("status", status)
                if (!paymentAttemptId.isNullOrBlank()) put("paymentAttemptId", paymentAttemptId)
                if (!lastError.isNullOrBlank()) put("lastError", lastError)
            }
            OutputStreamWriter(conn.outputStream).use { it.write(body.toString()) }
            conn.responseCode in 200..299
        } catch (_: Exception) {
            false
        }
    }

    open suspend fun completeSplitCardPayment(
        sessionId: String,
        tenderId: String,
        paymentNonce: String,
        squareResult: com.bigiawasaana.pos.customer.sdk.SquarePaymentResult
    ): PaymentTapResult = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/split/card/complete")
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.doOutput = true
            conn.connectTimeout = 8000
            conn.readTimeout = 8000

            val body = JSONObject().apply {
                put("sessionId", sessionId)
                put("tenderId", tenderId)
                put("deviceId", deviceId)
                put("token", activeDeviceAuthToken)
                put("paymentNonce", paymentNonce)
                when (squareResult) {
                    is com.bigiawasaana.pos.customer.sdk.SquarePaymentResult.Success -> {
                        put("paymentStatus", squareResult.paymentStatus.ifBlank { "APPROVED" })
                        put("squarePaymentResult", JSONObject().apply {
                            put("paymentId", squareResult.paymentId)
                            put("orderId", squareResult.orderId)
                            put("authorizationCode", squareResult.authorizationCode)
                            put("cardBrand", squareResult.cardBrand)
                            put("lastFour", squareResult.lastFour)
                            put("entryMethod", squareResult.entryMethod)
                            put("totalMoneyCents", squareResult.totalMoneyCents)
                            put("tipMoneyCents", squareResult.tipMoneyCents)
                            put("status", squareResult.paymentStatus.ifBlank { "APPROVED" })
                        })
                    }
                    is com.bigiawasaana.pos.customer.sdk.SquarePaymentResult.Failure -> {
                        put("paymentStatus", "DECLINED")
                        put("errorMessage", squareResult.errorMessage)
                    }
                    is com.bigiawasaana.pos.customer.sdk.SquarePaymentResult.Canceled -> {
                        put("paymentStatus", "CANCELLED")
                    }
                }
            }

            OutputStreamWriter(conn.outputStream).use { it.write(body.toString()) }
            val statusCode = conn.responseCode
            val stream = if (statusCode in 200..299) conn.inputStream else (conn.errorStream ?: conn.inputStream)
            val responseText = BufferedReader(InputStreamReader(stream)).use { it.readText() }
            val json = try { JSONObject(responseText) } catch (_: Exception) { null }

            val parsedLedger = parsePaymentLedgerJson(json?.optJSONObject("paymentLedger"))
            val tenderObj = json?.optJSONObject("tender")
            val parsedTender = tenderObj?.let { parseSplitTenderSummaryJson(it) }
            val respStatus = json?.optString("status", "") ?: ""

            if (statusCode == 200 && json != null && (
                    json.optBoolean("success", false) ||
                        respStatus == "PAYMENT_SUCCESS" ||
                        respStatus == "ALREADY_COMPLETED" ||
                        respStatus == "PARTIALLY_PAID"
                    )
            ) {
                return@withContext PaymentTapResult.Success(
                    orderId = json.optString("orderId", ""),
                    isSimulation = false,
                    settled = json.optBoolean("settled", true),
                    paymentLedger = parsedLedger,
                    tender = parsedTender
                )
            }

            val rawReason = json?.optString("message")?.takeIf { it.isNotBlank() && !it.contains("{") }
                ?: json?.optString("error")?.substringAfter(":")?.trim()?.takeIf { it.isNotBlank() && !it.contains("{") }
                ?: "Card payment was declined or canceled."
            return@withContext PaymentTapResult.Declined(rawReason)
        } catch (_: Exception) {
            return@withContext PaymentTapResult.Declined("Connection interrupted while confirming split payment. Tap Verify Payment.")
        }
    }

    /**
     * Sends periodic device heartbeat to server.
     */
    open suspend fun sendHeartbeat(isOnline: Boolean = true): Boolean = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/heartbeat")
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.doOutput = true
            conn.connectTimeout = 2000
            conn.readTimeout = 2000

            val body = JSONObject().apply {
                put("deviceId", deviceId)
                put("token", activeDeviceAuthToken)
                put("isOnline", isOnline)
            }

            val writer = OutputStreamWriter(conn.outputStream)
            writer.write(body.toString())
            writer.flush()
            writer.close()

            return@withContext conn.responseCode == 200
        } catch (e: Exception) {
            return@withContext false
        }
    }

    /**
     * Submits customer promotional choice ($2 OFF or FREE DRINK) to the register for approval.
     */
    open suspend fun requestPromotion(
        sessionId: String,
        type: String,
        drinkId: String = "",
        drinkName: String = "",
        drinkPrice: Double = 0.0
    ): Boolean = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/promotion/request")
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.doOutput = true
            conn.connectTimeout = 3000
            conn.readTimeout = 3000

            val body = JSONObject().apply {
                put("sessionId", sessionId)
                put("deviceId", deviceId)
                put("type", type)
                put("drinkId", drinkId)
                put("drinkName", drinkName)
                put("drinkPrice", drinkPrice)
            }

            val writer = OutputStreamWriter(conn.outputStream)
            writer.write(body.toString())
            writer.flush()
            writer.close()

            val responseCode = conn.responseCode
            android.util.Log.d("PosTerminalSync", "requestPromotion type=$type code=$responseCode")
            return@withContext responseCode == 200
        } catch (e: Exception) {
            android.util.Log.e("PosTerminalSync", "requestPromotion error: ${e.message}", e)
            return@withContext false
        }
    }

    /**
     * Cancels a pending or applied promotional reward.
     */
    open suspend fun cancelPromotion(sessionId: String): Boolean = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/promotion/cancel")
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.doOutput = true
            conn.connectTimeout = 3000
            conn.readTimeout = 3000

            val body = JSONObject().apply {
                put("sessionId", sessionId)
                put("deviceId", deviceId)
            }

            val writer = OutputStreamWriter(conn.outputStream)
            writer.write(body.toString())
            writer.flush()
            writer.close()

            val responseCode = conn.responseCode
            android.util.Log.d("PosTerminalSync", "cancelPromotion code=$responseCode")
            return@withContext responseCode == 200
        } catch (e: Exception) {
            android.util.Log.e("PosTerminalSync", "cancelPromotion error: ${e.message}", e)
            return@withContext false
        }
    }

    /**
     * Fetches the current list of eligible in-stock drinks from the backend menu.
     */
    open suspend fun fetchEligibleDrinks(): List<EligibleDrink> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/promotion/eligibleDrinks")
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "GET"
            conn.connectTimeout = 3000
            conn.readTimeout = 3000

            if (conn.responseCode == 200) {
                val reader = BufferedReader(InputStreamReader(conn.inputStream))
                val resp = reader.readText()
                reader.close()
                val json = JSONObject(resp)
                val drinksArray = json.optJSONArray("drinks") ?: JSONArray()
                val list = mutableListOf<EligibleDrink>()
                for (i in 0 until drinksArray.length()) {
                    val d = drinksArray.getJSONObject(i)
                    val rawImg = d.optString("img", d.optString("imageUrl", "")).trim()
                    val fullImg = when {
                        rawImg.isBlank() -> ""
                        rawImg.startsWith("http://") || rawImg.startsWith("https://") -> rawImg
                        rawImg.startsWith("/") -> "https://www.bigiawasaana.com$rawImg"
                        else -> "https://www.bigiawasaana.com/$rawImg"
                    }
                    list.add(
                        EligibleDrink(
                            id = d.optString("id"),
                            name = d.optString("name"),
                            price = d.optDouble("price", 0.0),
                            imageUrl = fullImg
                        )
                    )
                }
                if (list.isNotEmpty()) return@withContext list
            }
        } catch (_: Exception) {}

        return@withContext listOf(
            EligibleDrink("kXWoq1hkNx4azjZcuuf0", "Bigi's Doogh", 4.99),
            EligibleDrink("dK5c0LLrWSIspnaykCGo", "Milk Tea - Chai", 2.49),
            EligibleDrink("umtvEZ6d98Rb4K0conY1", "Soft Drinks", 2.45),
            EligibleDrink("9LXen2r7xbZMFFk9MVxG", "Bottled Water", 0.99)
        )
    }

    private fun parseSessionJson(obj: JSONObject): CheckoutSession {
        val fObj = obj.optJSONObject("financials") ?: JSONObject()
        val linesArray = obj.optJSONArray("lines") ?: JSONArray()

        val parsedLines = mutableListOf<LineItem>()
        for (i in 0 until linesArray.length()) {
            val lObj = linesArray.getJSONObject(i)

            val modArray = lObj.optJSONArray("modifiers")
            val modList = mutableListOf<ModifierItem>()
            if (modArray != null) {
                for (j in 0 until modArray.length()) {
                    val mObj = modArray.getJSONObject(j)
                    modList.add(
                        ModifierItem(
                            groupName = mObj.optString("groupName", ""),
                            name = mObj.optString("name", ""),
                            price = mObj.optDouble("price", 0.0)
                        )
                    )
                }
            }

            val rawLineImg = lObj.optString("img", lObj.optString("imageUrl", "")).trim()
            val fullLineImg = when {
                rawLineImg.isBlank() -> ""
                rawLineImg.startsWith("http://") || rawLineImg.startsWith("https://") -> rawLineImg
                rawLineImg.startsWith("/") -> "https://www.bigiawasaana.com$rawLineImg"
                else -> "https://www.bigiawasaana.com/$rawLineImg"
            }

            parsedLines.add(
                LineItem(
                    lineId = lObj.optString("lineId", "l_$i"),
                    itemId = lObj.optString("itemId", "item_$i"),
                    name = lObj.optString("name", "Dish Item"),
                    unitPrice = lObj.optDouble("price", lObj.optDouble("unitPrice", 0.0)),
                    quantity = lObj.optInt("quantity", 1),
                    lineTotal = lObj.optDouble("lineTotal", lObj.optDouble("price", 0.0) * lObj.optInt("quantity", 1)),
                    modifiers = modList,
                    notes = lObj.optString("notes", ""),
                    imageUrl = fullLineImg,
                    isPromotionalReward = lObj.optBoolean("isPromotionalReward", false),
                    isCustomItem = lObj.optBoolean("isCustomItem", false),
                    taxable = lObj.optBoolean("taxable", true)
                )
            )
        }

        val baseSubtotalCents = fObj.optLong("baseSubtotalCents", 0L)
        val discountCents = fObj.optLong("discountCents", 0L)
        val discountedSubtotalCents = fObj.optLong("discountedSubtotalCents", baseSubtotalCents - discountCents)
        val salesTaxCents = fObj.optLong("salesTaxCents", 0L)
        val grandTotalCents = fObj.optLong("grandTotalCents", discountedSubtotalCents + salesTaxCents)

        val financials = FinancialSnapshot(
            baseSubtotalCents = baseSubtotalCents,
            baseSubtotal = fObj.optDouble("baseSubtotal", baseSubtotalCents / 100.0),
            discountCents = discountCents,
            discountTotal = fObj.optDouble("discountTotal", discountCents / 100.0),
            discountedSubtotalCents = discountedSubtotalCents,
            discountedSubtotal = fObj.optDouble("discountedSubtotal", discountedSubtotalCents / 100.0),
            salesTaxCents = salesTaxCents,
            salesTax = fObj.optDouble("salesTax", salesTaxCents / 100.0),
            taxRate = fObj.optDouble("taxRate", 0.1025),
            grandTotalCents = grandTotalCents,
            grandTotal = fObj.optDouble("grandTotal", grandTotalCents / 100.0)
        )

        val pReq = obj.optJSONObject("promotionRequest")
        val promoType = when (pReq?.optString("type")) {
            "discount_2" -> PromotionRewardType.DISCOUNT_2
            "free_drink" -> PromotionRewardType.FREE_DRINK
            else -> PromotionRewardType.NONE
        }
        val promoStatus = when (obj.optString("promotionStatus", pReq?.optString("status") ?: "IDLE")) {
            "PENDING_APPROVAL" -> PromotionApprovalStatus.PENDING_APPROVAL
            "APPROVED" -> PromotionApprovalStatus.APPROVED
            "REJECTED" -> PromotionApprovalStatus.REJECTED
            else -> PromotionApprovalStatus.IDLE
        }
        val promoState = PromotionState(
            selectedType = promoType,
            selectedDrinkId = pReq?.optString("drinkId") ?: "",
            selectedDrinkName = pReq?.optString("drinkName") ?: "",
            selectedDrinkPrice = pReq?.optDouble("drinkPrice", 0.0) ?: 0.0,
            approvalStatus = promoStatus,
            rejectionMessage = pReq?.optString("reason", "") ?: ""
        )

        return CheckoutSession(
            sessionId = obj.optString("sessionId"),
            registerId = obj.optString("registerId", "reg_front_01"),
            deviceId = obj.optString("deviceId", deviceId),
            status = obj.optString("status", "ORDER_REVIEW"),
            orderType = obj.optString("orderType", "walk_in"),
            customerName = obj.optString("customerName", "Walk-in Guest"),
            lines = parsedLines,
            financials = financials,
            quoteVersion = obj.optString("quoteVersion", ""),
            cartRevision = obj.optLong("cartRevision", 0L),
            tipRevision = obj.optInt("tipRevision", 0),
            promotionState = promoState,
            appliedRewardLabel = obj.optString("appliedRewardLabel", ""),
            editRequested = obj.optBoolean("editRequested", false),
            paymentNonce = obj.optString("paymentNonce", ""),
            paymentAttemptId = obj.optString("paymentAttemptId", ""),
            completedOrderId = obj.optString("completedOrderId", ""),
            expiresAt = obj.optLong("expiresAt", 0L),
            paymentStatus = obj.optString("paymentStatus", "UNPAID"),
            paymentLedger = parsePaymentLedgerJson(obj.optJSONObject("paymentLedger"))
        )
    }

    private fun parseSplitTenderSummaryJson(obj: JSONObject): CustomerSplitTenderSummary {
        return CustomerSplitTenderSummary(
            tenderId = obj.optString("tenderId", ""),
            sequence = obj.optInt("sequence", 1),
            method = obj.optString("method", "CARD_PIXEL"),
            appliedAmountCents = obj.optLong("appliedAmountCents", obj.optLong("principalAmountCents", 0L)),
            tipAmountCents = obj.optLong("tipAmountCents", 0L),
            totalChargedCents = obj.optLong("totalChargedCents", 0L),
            status = obj.optString("status", "AUTHORIZED"),
            cardBrand = obj.optString("cardBrand", ""),
            last4 = obj.optString("last4", "")
        )
    }

    private fun parsePaymentLedgerJson(obj: JSONObject?): CustomerPaymentLedger? {
        if (obj == null) return null
        val tendersArray = obj.optJSONArray("tenders") ?: JSONArray()
        val tendersList = buildList {
            for (i in 0 until tendersArray.length()) {
                val tObj = tendersArray.optJSONObject(i) ?: continue
                add(parseSplitTenderSummaryJson(tObj))
            }
        }
        val activeObj = obj.optJSONObject("activeSplitTender")
        val activeSplit = if (activeObj != null) {
            CustomerActiveSplitTender(
                tenderId = activeObj.optString("tenderId", ""),
                sequence = activeObj.optInt("sequence", 1),
                method = activeObj.optString("method", "CARD_PIXEL"),
                squareOrderId = activeObj.optString("squareOrderId", ""),
                amountCents = activeObj.optLong("amountCents", 0L),
                principalAmountCents = activeObj.optLong("principalAmountCents", 0L),
                frozenTipShareCents = activeObj.optLong("frozenTipShareCents", 0L),
                allocatedPreTaxBasisCents = activeObj.optLong("allocatedPreTaxBasisCents", 0L),
                allowCustomerTip = activeObj.optBoolean("allowCustomerTip", true),
                selectedTipType = activeObj.optString("selectedTipType", "tip_not_selected"),
                tipCents = activeObj.optLong("tipCents", 0L),
                tipRevision = activeObj.optInt("tipRevision", 0),
                totalToTapCents = activeObj.optLong("totalToTapCents", 0L),
                paymentAttemptId = activeObj.optString("paymentAttemptId", ""),
                paymentNonce = activeObj.optString("paymentNonce", ""),
                status = activeObj.optString("status", "READY_FOR_PAYMENT")
            )
        } else null

        return CustomerPaymentLedger(
            baseTotalCents = obj.optLong("baseTotalCents", 0L),
            tipMode = obj.optString("tipMode", "PER_TENDER"),
            frozenTipCents = obj.optLong("frozenTipCents", 0L),
            splitTargetCents = obj.optLong("splitTargetCents", 0L),
            squareOrderId = obj.optString("squareOrderId", ""),
            settled = obj.optBoolean("settled", false),
            ledgerStatus = obj.optString("ledgerStatus", "UNPAID"),
            collectedCashCents = obj.optLong("collectedCashCents", 0L),
            authorizedCardPrincipalCents = obj.optLong("authorizedCardPrincipalCents", 0L),
            capturedCardPrincipalCents = obj.optLong("capturedCardPrincipalCents", 0L),
            totalTipCents = obj.optLong("totalTipCents", 0L),
            remainingBalanceCents = obj.optLong("remainingBalanceCents", 0L),
            tenders = tendersList,
            activeSplitTender = activeSplit
        )
    }
}

sealed class TipConfirmResult {
    data class Success(val tipCents: Long, val finalTotalCents: Long, val paymentNonce: String, val tipRevision: Int = 0) : TipConfirmResult()
    data class Failure(val errorMessage: String) : TipConfirmResult()
}

sealed class PaymentTapResult {
    data class Success(
        val orderId: String,
        val isSimulation: Boolean,
        val settled: Boolean = true,
        val paymentLedger: CustomerPaymentLedger? = null,
        val tender: CustomerSplitTenderSummary? = null
    ) : PaymentTapResult()
    data class Declined(val reason: String) : PaymentTapResult()
}

sealed class PairResult {
    data class Success(val deviceAuthToken: String, val authorizedRegisterId: String) : PairResult()
    data class Failure(val error: String) : PairResult()
}

sealed class SdkAuthResult {
    data class Success(val appId: String, val locationId: String, val accessToken: String) : SdkAuthResult()
    data class Failure(val error: String) : SdkAuthResult()
}
