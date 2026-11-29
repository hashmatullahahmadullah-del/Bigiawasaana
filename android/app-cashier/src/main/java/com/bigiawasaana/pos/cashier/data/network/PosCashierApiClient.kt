package com.bigiawasaana.pos.cashier.data.network

import com.bigiawasaana.pos.cashier.data.model.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.IOException
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.net.URLEncoder
import java.net.UnknownHostException

/**
 * Structured API error separating clean UI messaging from technical diagnostic logs.
 */
class PosApiException(
    val httpCode: Int,
    val errorCode: String,
    val userMessage: String,
    val technicalDetail: String,
    val sessionStatus: String? = null,
    val sessionId: String? = null
) : Exception(userMessage)

object PosApiErrorParser {
    fun fromHttpResponse(httpCode: Int, rawBody: String, endpoint: String): PosApiException {
        val trimmed = rawBody.trim()
        val json = try {
            if (trimmed.startsWith("{")) JSONObject(trimmed) else null
        } catch (_: Throwable) {
            null
        }
        val rawError = json?.optString("error", "")?.trim().orEmpty()
        val explicitCode = json?.optString("code", "")?.trim().orEmpty()
        val sessionStatus = json?.optString("status", "")?.trim()?.ifBlank { null }
        val sessionId = json?.optString("sessionId", "")?.trim()?.ifBlank { null }
        val jsonMsg = json?.optString("message", "")?.trim().orEmpty()

        val errorCode = when {
            explicitCode.isNotBlank() -> explicitCode
            rawError.contains("CANNOT_MODIFY_CART_DURING_PAYMENT", ignoreCase = true) -> "CANNOT_MODIFY_CART_DURING_PAYMENT"
            rawError.contains("PAYMENT_IN_FLIGHT", ignoreCase = true) -> "PAYMENT_IN_FLIGHT"
            rawError.contains("CANNOT_MODIFY_PAID_SESSION", ignoreCase = true) -> "CANNOT_MODIFY_PAID_SESSION"
            rawError.contains("CANNOT_CANCEL_DURING_PAYMENT", ignoreCase = true) -> "CANNOT_CANCEL_DURING_PAYMENT"
            rawError.contains("CANNOT_RESET_DURING_PAYMENT", ignoreCase = true) -> "CANNOT_RESET_DURING_PAYMENT"
            rawError.contains("CANNOT_CANCEL_PAID_SESSION", ignoreCase = true) -> "CANNOT_CANCEL_PAID_SESSION"
            rawError.contains("STALE_CART_REVISION", ignoreCase = true) -> "STALE_CART_REVISION"
            rawError.contains("SQUARE_VERIFICATION_UNAVAILABLE", ignoreCase = true) -> "SQUARE_VERIFICATION_UNAVAILABLE"
            rawError.contains(":") -> rawError.substringBefore(":").trim().uppercase()
            rawError.isNotBlank() -> rawError.uppercase().take(48)
            else -> "HTTP_$httpCode"
        }

        val cleanMsg = when (errorCode) {
            "CANNOT_MODIFY_CART_DURING_PAYMENT", "PAYMENT_IN_FLIGHT" ->
                "Card payment is in progress on Customer Pixel. Wait or tap Check Payment."
            "CANNOT_MODIFY_PAID_SESSION", "SESSION_ALREADY_PAID", "CANNOT_CANCEL_PAID_SESSION" ->
                "This order is already paid. Tap Next Customer to begin a new ticket."
            "CANNOT_CANCEL_DURING_PAYMENT", "CANNOT_RESET_DURING_PAYMENT" ->
                "Check previous card payment before canceling or resetting."
            "SQUARE_VERIFICATION_UNAVAILABLE" ->
                "Unable to verify payment right now. Check Wi-Fi and tap Check Payment."
            "STALE_CART_REVISION" ->
                "Cart synced with newer terminal update. Please retry."
            "MANAGER_PIN_REQUIRED" ->
                "Manager PIN is required for this custom item or reversal."
            "MANAGER_PIN_NOT_CONFIGURED" ->
                "Manager PIN is not configured on staging POS settings. Configure a manager PIN in Firestore or Employees first."
            "INVALID_MANAGER_PIN" ->
                "Incorrect Manager PIN. Verify and try again."
            "CUSTOM_ITEM_EXCEEDS_MAX_LIMIT" ->
                "Custom item amount exceeds the maximum allowed limit."
            "CUSTOM_ITEMS_DISABLED" ->
                "Custom sale items are currently disabled."
            "ORDER_FINANCIAL_LOCKED_AFTER_TENDER" ->
                "Order total is locked because a partial payment has already been collected."
            "EXCEEDS_REMAINING_BALANCE", "INVALID_SPLIT_AMOUNT" ->
                "Payment amount must be greater than $0.00 and within the remaining balance."
            "TENDER_ALREADY_IN_FLIGHT" ->
                "Another card tender is currently processing on Customer Pixel."
            "CANNOT_CANCEL_WITH_COLLECTED_TENDERS", "CANNOT_RESET_PARTIALLY_PAID", "SPLIT_PAYMENT_ACTIVE" ->
                "Partial payments collected. Finish remaining split payment or authorize Void/Refund."
            "TERMINAL_NOT_PAIRED", "SQUARE_TERMINAL_UNSUPPORTED_OR_OFFLINE" ->
                "Square Terminal is unavailable or unpaired. Use Pixel 8a or Cash."
            "SQUARE_SETTLEMENT_FAILED" ->
                "Unable to finalize split order on Square yet. Check Payment to retry."
            "SQUARE_VOID_FAILED", "SQUARE_REFUND_FAILED" ->
                "Unable to reverse Square payment right now. Retry with Manager PIN."
            else -> when {
                httpCode == 401 ->
                    "Customer terminal needs pairing. Open the Pixel 8a tab to pair."
                httpCode == 403 ->
                    jsonMsg.ifBlank { "Manager authorization required." }
                httpCode == 404 ->
                    "No active checkout session found on terminal."
                httpCode == 409 ->
                    "Checkout state changed on terminal. Syncing latest status."
                httpCode >= 500 ->
                    "Checkout server temporarily unavailable. Tap Reconnect or retry."
                jsonMsg.isNotBlank() && !jsonMsg.contains("{") && !jsonMsg.contains("}") && !jsonMsg.contains("Exception") ->
                    jsonMsg
                rawError.contains("sold out", ignoreCase = true) ->
                    rawError.substringAfter(":").trim().ifBlank { "Selected item is currently sold out." }
                else ->
                    "Unable to sync with checkout server. Tap Reconnect or retry."
            }
        }

        val techDetail = "[$endpoint] HTTP $httpCode code=$errorCode session=${sessionId ?: "-"} raw=${trimmed.take(280)}"
        return PosApiException(
            httpCode = httpCode,
            errorCode = errorCode,
            userMessage = cleanMsg,
            technicalDetail = techDetail,
            sessionStatus = sessionStatus,
            sessionId = sessionId
        )
    }

    fun fromThrowable(t: Throwable, endpoint: String): PosApiException {
        if (t is PosApiException) return t
        val code = when (t) {
            is SocketTimeoutException -> "TIMEOUT"
            is UnknownHostException -> "NO_DNS"
            is ConnectException -> "CONNECT_FAILED"
            is IOException -> "NETWORK_IO"
            else -> "CLIENT_ERROR"
        }
        val userMsg = when (t) {
            is SocketTimeoutException -> "Connection timed out. Checking customer terminal..."
            is UnknownHostException, is ConnectException -> "Customer server unreachable. Check Wi-Fi and tap Reconnect."
            is IOException -> "Network interruption detected. Reconnecting..."
            else -> "Unable to complete action. Check Diagnostics for details."
        }
        return PosApiException(
            httpCode = -1,
            errorCode = code,
            userMessage = userMsg,
            technicalDetail = "[$endpoint] ${t::class.java.simpleName}: ${t.message}"
        )
    }
}

/**
 * BIGI AWASAANA NATIVE CHROMEOS CASHIER POS — API CLIENT
 * High-performance, lightweight HTTP REST client connecting to staging posDeviceApi.
 */
data class SplitCashApiResult(
    val success: Boolean,
    val settled: Boolean,
    val orderId: String? = null,
    val cashReceived: Double = 0.0,
    val changeDue: Double = 0.0,
    val amountApplied: Double = 0.0,
    val paymentLedger: PaymentLedgerState? = null
)

open class PosCashierApiClient(
    initialBaseUrl: String = "https://us-central1-bigi-awasaana-staging.cloudfunctions.net/posDeviceApi",
    val registerId: String = "reg_chromebook_01"
) {

    private var activeBaseUrl: String = initialBaseUrl.trimEnd('/')

    @Volatile
    var preferBoundDiscoveryNext: Boolean = false

    val baseUrl: String
        get() = activeBaseUrl

    fun setBaseUrl(url: String) {
        activeBaseUrl = url.trimEnd('/')
    }

    private fun readHttpResponseBody(conn: HttpURLConnection, isError: Boolean): String {
        val stream = if (isError) (conn.errorStream ?: conn.inputStream) else conn.inputStream
        return stream?.let { BufferedReader(InputStreamReader(it)).use { r -> r.readText() } } ?: ""
    }

    /**
     * Fetches the authoritative, live menu snapshot directly from Cloud Functions / Firestore.
     */
    open suspend fun fetchMenu(): Result<Pair<List<String>, List<CatalogItem>>> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/menu")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 5000
                readTimeout = 7000
            }

            if (conn.responseCode == 200) {
                val jsonStr = readHttpResponseBody(conn, isError = false)
                val root = JSONObject(jsonStr)
                val categoriesArray = root.optJSONArray("categories") ?: JSONArray()
                val categories = mutableListOf<String>()
                for (i in 0 until categoriesArray.length()) {
                    categories.add(categoriesArray.getString(i))
                }

                val itemsArray = root.optJSONArray("items") ?: JSONArray()
                val items = mutableListOf<CatalogItem>()
                for (i in 0 until itemsArray.length()) {
                    val obj = itemsArray.getJSONObject(i)
                    items.add(parseCatalogItem(obj))
                }

                Result.success(Pair(categories, items))
            } else {
                Result.failure(PosApiErrorParser.fromHttpResponse(conn.responseCode, readHttpResponseBody(conn, true), "/menu"))
            }
        } catch (e: Exception) {
            Result.failure(PosApiErrorParser.fromThrowable(e, "/menu"))
        }
    }

    /**
     * Polls real Customer Pixel connectivity (/status) + active session state without faking heartbeats.
     */
    open suspend fun pollCustomerSession(
        deviceId: String,
        registerId: String = this.registerId
    ): Result<CustomerDisplayState> = withContext(Dispatchers.IO) {
        try {
            val preferBound = preferBoundDiscoveryNext
            preferBoundDiscoveryNext = false
            val preferQuery = if (preferBound) "&preferBound=true" else ""
            val encDev = URLEncoder.encode(deviceId, "UTF-8")
            val encReg = URLEncoder.encode(registerId, "UTF-8")
            val url = URL("$baseUrl/status?deviceId=$encDev&registerId=$encReg$preferQuery")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 4000
                readTimeout = 5000
            }

            if (conn.responseCode == 200) {
                val jsonStr = readHttpResponseBody(conn, isError = false)
                val root = JSONObject(jsonStr)
                val isConnected = root.optBoolean("isDeviceConnected", false)
                val lastHb = root.optLong("lastHeartbeatMs", 0L)
                val resolvedDeviceId = root.optString("deviceId", deviceId).ifBlank { deviceId }
                val boundDeviceId = root.optString("boundDeviceId", "")
                val boundAtMs = root.optLong("boundAtMs", 0L)
                val s = root.optJSONObject("liveSession")
                if (s != null) {
                    val state = parseCustomerDisplayState(
                        deviceId = resolvedDeviceId,
                        s = s,
                        isConnected = isConnected,
                        lastHeartbeat = lastHb,
                        boundDeviceId = boundDeviceId,
                        boundAtMs = boundAtMs
                    )
                    Result.success(state)
                } else {
                    Result.success(
                        CustomerDisplayState(
                            deviceId = resolvedDeviceId,
                            isDeviceConnected = isConnected,
                            status = "WELCOME_IDLE",
                            lastHeartbeatMs = lastHb,
                            boundDeviceId = boundDeviceId,
                            boundAtMs = boundAtMs
                        )
                    )
                }
            } else {
                Result.failure(PosApiErrorParser.fromHttpResponse(conn.responseCode, readHttpResponseBody(conn, true), "/status"))
            }
        } catch (e: Exception) {
            Result.failure(PosApiErrorParser.fromThrowable(e, "/status"))
        }
    }

    /**
     * Synchronizes the active cashier cart to the customer terminal session.
     */
    open suspend fun updateCart(
        deviceId: String,
        sessionId: String?,
        lines: List<CartLineItem>,
        discountPercent: Double = 0.0,
        discountAmount: Double = 0.0,
        orderType: String = "walk_in",
        customerName: String = "Walk-in Guest",
        cartRevision: Long = 0L,
        isDraft: Boolean = false
    ): Result<CustomerDisplayState> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/cart/update")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                doOutput = true
                connectTimeout = 4000
                readTimeout = 5000
            }

            val body = JSONObject().apply {
                put("deviceId", deviceId)
                put("registerId", registerId)
                if (!sessionId.isNullOrBlank()) put("sessionId", sessionId)
                if (cartRevision > 0L) put("cartRevision", cartRevision)
                put("isDraft", isDraft)
                put("orderType", orderType)
                put("customerName", customerName)
                put("discountPercent", discountPercent)
                put("discountAmount", discountAmount)
                put("lines", serializeCartLines(lines))
            }

            OutputStreamWriter(conn.outputStream).use {
                it.write(body.toString())
                it.flush()
            }

            if (conn.responseCode == 200) {
                val jsonStr = readHttpResponseBody(conn, isError = false)
                val json = JSONObject(jsonStr)
                val sessionObj = json.optJSONObject("session")
                if (sessionObj != null) {
                    Result.success(parseCustomerDisplayState(deviceId, sessionObj, isConnected = true, lastHeartbeat = System.currentTimeMillis()))
                } else {
                    Result.success(CustomerDisplayState(deviceId = deviceId, status = "WELCOME_IDLE"))
                }
            } else {
                Result.failure(PosApiErrorParser.fromHttpResponse(conn.responseCode, readHttpResponseBody(conn, true), "/cart/update"))
            }
        } catch (e: Exception) {
            Result.failure(PosApiErrorParser.fromThrowable(e, "/cart/update"))
        }
    }

    /**
     * Cancels an active checkout session on the Customer Pixel without losing local draft capability.
     */
    open suspend fun cancelCheckout(deviceId: String, sessionId: String? = null): Result<Boolean> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/checkout/cancel")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                doOutput = true
                connectTimeout = 4000
                readTimeout = 5000
            }
            OutputStreamWriter(conn.outputStream).use {
                it.write(JSONObject().apply {
                    put("deviceId", deviceId)
                    if (!sessionId.isNullOrBlank()) put("sessionId", sessionId)
                }.toString())
                it.flush()
            }
            if (conn.responseCode == 200) {
                Result.success(true)
            } else {
                Result.failure(PosApiErrorParser.fromHttpResponse(conn.responseCode, readHttpResponseBody(conn, true), "/checkout/cancel"))
            }
        } catch (e: Exception) {
            Result.failure(PosApiErrorParser.fromThrowable(e, "/checkout/cancel"))
        }
    }

    /**
     * Reconciles a potentially lost or in-flight Square Sandbox payment directly against backend/Square.
     */
    open suspend fun reconcilePayment(
        deviceId: String,
        sessionId: String? = null,
        paymentId: String? = null
    ): Result<JSONObject> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/payments/reconcile")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                doOutput = true
                connectTimeout = 5000
                readTimeout = 7000
            }
            val body = JSONObject().apply {
                put("deviceId", deviceId)
                if (!sessionId.isNullOrBlank()) put("sessionId", sessionId)
                if (!paymentId.isNullOrBlank()) put("paymentId", paymentId)
                put("unlockIfUnpaid", true)
            }
            OutputStreamWriter(conn.outputStream).use {
                it.write(body.toString())
                it.flush()
            }
            if (conn.responseCode == 200) {
                val txt = readHttpResponseBody(conn, isError = false)
                Result.success(JSONObject(txt))
            } else {
                Result.failure(PosApiErrorParser.fromHttpResponse(conn.responseCode, readHttpResponseBody(conn, true), "/payments/reconcile"))
            }
        } catch (e: Exception) {
            Result.failure(PosApiErrorParser.fromThrowable(e, "/payments/reconcile"))
        }
    }

    /**
     * Resets/archives the customer terminal session to clean WELCOME_IDLE state.
     */
    open suspend fun resetSession(
        deviceId: String,
        sessionId: String? = null,
        completedOrderId: String? = null
    ): Result<Boolean> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/session/reset")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                doOutput = true
                connectTimeout = 4000
                readTimeout = 5000
            }

            val body = JSONObject().apply {
                put("deviceId", deviceId)
                if (!sessionId.isNullOrBlank()) put("sessionId", sessionId)
                if (!completedOrderId.isNullOrBlank()) put("completedOrderId", completedOrderId)
            }

            OutputStreamWriter(conn.outputStream).use {
                it.write(body.toString())
                it.flush()
            }

            if (conn.responseCode == 200) {
                Result.success(true)
            } else {
                Result.failure(PosApiErrorParser.fromHttpResponse(conn.responseCode, readHttpResponseBody(conn, true), "/session/reset"))
            }
        } catch (e: Exception) {
            Result.failure(PosApiErrorParser.fromThrowable(e, "/session/reset"))
        }
    }

    /**
     * Cashier clicks "Charge on Pixel 8a" to initiate customer tip selection and payment.
     */
    open suspend fun chargeOnPixel(deviceId: String, sessionId: String? = null): Result<Boolean> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/checkout/charge")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                doOutput = true
                connectTimeout = 4000
                readTimeout = 5000
            }

            val body = JSONObject().apply {
                put("deviceId", deviceId)
                if (!sessionId.isNullOrBlank()) put("sessionId", sessionId)
            }

            OutputStreamWriter(conn.outputStream).use {
                it.write(body.toString())
                it.flush()
            }

            if (conn.responseCode == 200) {
                Result.success(true)
            } else {
                Result.failure(PosApiErrorParser.fromHttpResponse(conn.responseCode, readHttpResponseBody(conn, true), "/checkout/charge"))
            }
        } catch (e: Exception) {
            Result.failure(PosApiErrorParser.fromThrowable(e, "/checkout/charge"))
        }
    }

    /**
     * Executes real cash tender on the register with duplicate/replay idempotency protection.
     */
    open suspend fun tenderCash(
        deviceId: String,
        sessionId: String?,
        lines: List<CartLineItem>,
        cashReceived: Double,
        orderType: String,
        customerName: String,
        notes: String,
        discountPercent: Double = 0.0,
        discountAmount: Double = 0.0,
        idempotencyKey: String? = null
    ): Result<CashTenderResult> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/cart/tenderCash")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                doOutput = true
                connectTimeout = 4000
                readTimeout = 5000
            }

            val body = JSONObject().apply {
                put("deviceId", deviceId)
                if (!sessionId.isNullOrBlank()) put("sessionId", sessionId)
                if (!idempotencyKey.isNullOrBlank()) put("idempotencyKey", idempotencyKey)
                put("cashReceived", cashReceived)
                put("orderType", orderType)
                put("customerName", customerName)
                put("notes", notes)
                put("discountPercent", discountPercent)
                put("discountAmount", discountAmount)
                put("lines", serializeCartLines(lines))
            }

            OutputStreamWriter(conn.outputStream).use {
                it.write(body.toString())
                it.flush()
            }

            if (conn.responseCode == 200) {
                val jsonStr = readHttpResponseBody(conn, isError = false)
                val json = JSONObject(jsonStr)
                Result.success(
                    CashTenderResult(
                        success = json.optBoolean("success", true),
                        orderId = json.optString("orderId"),
                        sessionId = json.optString("sessionId", ""),
                        grandTotal = json.optDouble("grandTotal", 0.0),
                        cashReceived = json.optDouble("cashReceived", cashReceived),
                        changeDue = json.optDouble("changeDue", 0.0)
                    )
                )
            } else {
                Result.failure(PosApiErrorParser.fromHttpResponse(conn.responseCode, readHttpResponseBody(conn, true), "/cart/tenderCash"))
            }
        } catch (e: Exception) {
            Result.failure(PosApiErrorParser.fromThrowable(e, "/cart/tenderCash"))
        }
    }

    /**
     * Cashier approves customer reward request ($2 OFF or FREE DRINK).
     */
    open suspend fun approvePromotion(deviceId: String, sessionId: String, type: String): Result<Boolean> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/promotion/approve")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                doOutput = true
                connectTimeout = 4000
                readTimeout = 5000
            }

            val body = JSONObject().apply {
                put("deviceId", deviceId)
                put("sessionId", sessionId)
                put("type", type)
            }

            OutputStreamWriter(conn.outputStream).use {
                it.write(body.toString())
                it.flush()
            }

            if (conn.responseCode == 200) {
                Result.success(true)
            } else {
                Result.failure(PosApiErrorParser.fromHttpResponse(conn.responseCode, readHttpResponseBody(conn, true), "/promotion/approve"))
            }
        } catch (e: Exception) {
            Result.failure(PosApiErrorParser.fromThrowable(e, "/promotion/approve"))
        }
    }

    /**
     * Cashier rejects customer reward request.
     */
    open suspend fun rejectPromotion(deviceId: String, sessionId: String, reason: String = "Declined by cashier"): Result<Boolean> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/promotion/reject")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                doOutput = true
                connectTimeout = 4000
                readTimeout = 5000
            }

            val body = JSONObject().apply {
                put("deviceId", deviceId)
                put("sessionId", sessionId)
                put("reason", reason)
            }

            OutputStreamWriter(conn.outputStream).use {
                it.write(body.toString())
                it.flush()
            }

            if (conn.responseCode == 200) {
                Result.success(true)
            } else {
                Result.failure(PosApiErrorParser.fromHttpResponse(conn.responseCode, readHttpResponseBody(conn, true), "/promotion/reject"))
            }
        } catch (e: Exception) {
            Result.failure(PosApiErrorParser.fromThrowable(e, "/promotion/reject"))
        }
    }

    /**
     * Fetches recent orders for the Orders management tab.
     */
    open suspend fun fetchOrders(): Result<List<PosOrder>> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/orders")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 3500
                readTimeout = 4500
            }

            if (conn.responseCode == 200) {
                val jsonStr = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
                val json = JSONObject(jsonStr)

                val ordersArray = json.optJSONArray("orders") ?: JSONArray()
                val list = mutableListOf<PosOrder>()
                for (i in 0 until ordersArray.length()) {
                    val o = ordersArray.getJSONObject(i)
                    val linesList = parseCartLines(o.optJSONArray("lines"))

                    list.add(
                        PosOrder(
                            orderId = o.optString("orderId"),
                            displayNumber = o.optString("displayNumber", ""),
                            collectionName = o.optString("collectionName", "orders"),
                            orderType = o.optString("orderType", "walk_in"),
                            source = o.optString("source", o.optString("orderType", "walk_in")),
                            isCatering = o.optBoolean("isCatering", false),
                            isScheduled = o.optBoolean("isScheduled", false),
                            customerName = o.optString("customerName", "Walk-in Guest"),
                            customerPhone = o.optString("customerPhone", ""),
                            customerEmail = o.optString("customerEmail", ""),
                            deliveryAddress = o.optString("deliveryAddress", ""),
                            driverNote = o.optString("driverNote", ""),
                            baseSubtotal = o.optDouble("baseSubtotal", 0.0),
                            discountTotal = o.optDouble("discountTotal", 0.0),
                            salesTax = o.optDouble("salesTax", 0.0),
                            tipAmount = o.optDouble("tipAmount", 0.0),
                            grandTotal = o.optDouble("grandTotal", 0.0),
                            depositPaid = o.optDouble("depositPaid", 0.0),
                            balanceDue = o.optDouble("balanceDue", 0.0),
                            paymentStatus = o.optString("paymentStatus", "PAID"),
                            tenderType = o.optString("tenderType", "Cash"),
                            isSplitPayment = o.optBoolean("isSplitPayment", false),
                            tenders = parseSplitTenders(o.optJSONArray("tenders")),
                            cashCollected = o.optDouble("cashCollected", 0.0),
                            cardCollected = o.optDouble("cardCollected", 0.0),
                            refundedAmount = o.optDouble("refundedAmount", 0.0),
                            squareOrderId = o.optString("squareOrderId", ""),
                            status = o.optString("status", "pending"),
                            rawStatus = o.optString("rawStatus", o.optString("status", "pending")),
                            itemCount = o.optInt("itemCount", if (linesList.isNotEmpty()) linesList.sumOf { it.quantity } else 1),
                            scheduledTime = o.optString("scheduledTime", ""),
                            lines = linesList,
                            notes = o.optString("notes", ""),
                            createdAt = o.optLong("createdAt", System.currentTimeMillis())
                        )
                    )
                }
                Result.success(list)
            } else {
                Result.failure(Exception("Failed to fetch orders: HTTP ${conn.responseCode}"))
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Updates an order's fulfillment status (e.g. "preparing", "ready", "completed", "canceled") without re-charging.
     */
    open suspend fun updateOrderStatus(
        orderId: String,
        status: String,
        collectionName: String = "orders"
    ): Result<Boolean> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/orders/status")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                doOutput = true
                connectTimeout = 3000
                readTimeout = 3000
            }

            val body = JSONObject().apply {
                put("orderId", orderId)
                put("status", status)
                if (collectionName.isNotBlank()) put("collectionName", collectionName)
            }

            OutputStreamWriter(conn.outputStream).use {
                it.write(body.toString())
                it.flush()
            }

            if (conn.responseCode == 200) {
                Result.success(true)
            } else {
                Result.failure(PosApiErrorParser.fromHttpResponse(conn.responseCode, readHttpResponseBody(conn, true), "/orders/status"))
            }
        } catch (e: Exception) {
            Result.failure(PosApiErrorParser.fromThrowable(e, "/orders/status"))
        }
    }

    /**
     * Fetches held orders for the Held Orders tab including full lines & thumbnails.
     */
    open suspend fun fetchHeldOrders(): Result<List<HeldTicket>> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/heldOrders")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 3000
                readTimeout = 4000
            }

            if (conn.responseCode == 200) {
                val jsonStr = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
                val json = JSONObject(jsonStr)

                val draftsArray = json.optJSONArray("drafts") ?: JSONArray()
                val list = mutableListOf<HeldTicket>()
                for (i in 0 until draftsArray.length()) {
                    val d = draftsArray.getJSONObject(i)
                    val draftLines = parseCartLines(d.optJSONArray("lines"))
                    list.add(
                        HeldTicket(
                            draftId = d.optString("draftId"),
                            customerName = d.optString("customerName", "Held Order"),
                            orderType = d.optString("orderType", "walk_in"),
                            itemCount = d.optInt("itemCount", draftLines.sumOf { it.quantity }),
                            grandTotal = d.optDouble("grandTotal", 0.0),
                            lines = draftLines,
                            discountPercent = d.optDouble("discountPercent", 0.0),
                            discountAmount = d.optDouble("discountAmount", 0.0),
                            notes = d.optString("notes", ""),
                            createdAt = d.optLong("createdAt", System.currentTimeMillis())
                        )
                    )
                }
                Result.success(list)
            } else {
                Result.failure(Exception("Failed to fetch held orders: HTTP ${conn.responseCode}"))
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Saves the current active cart as a held order.
     */
    open suspend fun saveHeldOrder(
        customerName: String,
        orderType: String,
        lines: List<CartLineItem>,
        notes: String,
        discountPercent: Double = 0.0,
        discountAmount: Double = 0.0
    ): Result<String> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/heldOrders/save")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                doOutput = true
                connectTimeout = 3000
                readTimeout = 3000
            }

            val body = JSONObject().apply {
                put("customerName", customerName)
                put("orderType", orderType)
                put("notes", notes)
                put("discountPercent", discountPercent)
                put("discountAmount", discountAmount)
                put("lines", serializeCartLines(lines))
            }

            OutputStreamWriter(conn.outputStream).use {
                it.write(body.toString())
                it.flush()
            }

            if (conn.responseCode == 200) {
                val jsonStr = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
                val json = JSONObject(jsonStr)
                Result.success(json.optString("draftId"))
            } else {
                Result.failure(Exception("Failed to save held order: HTTP ${conn.responseCode}"))
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Releases (deletes) a held order.
     */
    open suspend fun releaseHeldOrder(draftId: String): Result<Boolean> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/heldOrders/release")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                doOutput = true
                connectTimeout = 3000
                readTimeout = 3000
            }

            val body = JSONObject().apply {
                put("draftId", draftId)
            }

            OutputStreamWriter(conn.outputStream).use {
                it.write(body.toString())
                it.flush()
            }

            Result.success(conn.responseCode == 200)
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Checks true online heartbeat status of the paired customer terminal.
     */
    open suspend fun fetchDeviceStatus(deviceId: String): Result<Boolean> = withContext(Dispatchers.IO) {
        try {
            val encDev = URLEncoder.encode(deviceId, "UTF-8")
            val encReg = URLEncoder.encode(registerId, "UTF-8")
            val url = URL("$baseUrl/status?deviceId=$encDev&registerId=$encReg")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 4000
                readTimeout = 5000
            }

            if (conn.responseCode == 200) {
                val jsonStr = readHttpResponseBody(conn, isError = false)
                val json = JSONObject(jsonStr)
                val connected = json.optBoolean("isDeviceConnected", json.optBoolean("isOnline", false))
                Result.success(connected)
            } else {
                Result.success(false)
            }
        } catch (e: Exception) {
            Result.failure(PosApiErrorParser.fromThrowable(e, "/status"))
        }
    }

    /**
     * Generates a 6-digit register pairing code for the Pixel 8a.
     */
    open suspend fun generatePairingCode(): Result<String> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/pair/code")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                doOutput = true
                connectTimeout = 4000
                readTimeout = 5000
            }

            val body = JSONObject().apply {
                put("registerId", registerId)
            }

            OutputStreamWriter(conn.outputStream).use {
                it.write(body.toString())
                it.flush()
            }

            if (conn.responseCode == 200) {
                val jsonStr = readHttpResponseBody(conn, isError = false)
                val json = JSONObject(jsonStr)
                Result.success(json.optString("code"))
            } else {
                Result.failure(PosApiErrorParser.fromHttpResponse(conn.responseCode, readHttpResponseBody(conn, true), "/pair/code"))
            }
        } catch (e: Exception) {
            Result.failure(PosApiErrorParser.fromThrowable(e, "/pair/code"))
        }
    }

    private fun serializeCartLines(lines: List<CartLineItem>): JSONArray {
        return JSONArray().apply {
            lines.forEach { line ->
                put(JSONObject().apply {
                    put("lineId", line.lineId)
                    put("itemId", line.itemId)
                    put("name", line.name)
                    put("img", line.img)
                    put("basePrice", line.basePrice)
                    put("price", line.unitPrice)
                    put("unitPrice", line.unitPrice)
                    put("quantity", line.quantity)
                    put("lineTotal", line.lineTotal)
                    put("notes", line.notes)
                    put("isPromotionalReward", line.isPromotionalReward)
                    if (line.isCustomItem) {
                        put("isCustomItem", true)
                        put("taxClass", line.taxClass)
                        put("taxable", line.taxable)
                        put("approvedByManager", line.approvedByManager)
                        put("managerAuthorized", line.managerAuthorized)
                        if (line.managerAuthDigest.isNotBlank()) put("managerAuthDigest", line.managerAuthDigest)
                    }

                    val modsArray = JSONArray()
                    line.modifiers.forEach { mod ->
                        modsArray.put(JSONObject().apply {
                            put("groupName", mod.groupName)
                            put("name", mod.name)
                            put("price", mod.price)
                            put("isVariant", mod.isVariant)
                            put("priceMode", mod.priceMode)
                            if (mod.optionIndex >= 0) put("optionIndex", mod.optionIndex)
                        })
                    }
                    put("modifiers", modsArray)
                })
            }
        }
    }

    private fun parseCartLines(linesArray: JSONArray?): List<CartLineItem> {
        if (linesArray == null) return emptyList()
        val linesList = mutableListOf<CartLineItem>()
        for (j in 0 until linesArray.length()) {
            val l = linesArray.optJSONObject(j) ?: continue
            val modsArr = l.optJSONArray("modifiers")
            val parsedMods = mutableListOf<SelectedModifier>()
            if (modsArr != null) {
                for (mIdx in 0 until modsArr.length()) {
                    val m = modsArr.optJSONObject(mIdx) ?: continue
                    val gName = m.optString("groupName", "Option")
                    val isVar = m.optBoolean("isVariant", gName.contains("variant", ignoreCase = true) || gName.contains("size", ignoreCase = true))
                    parsedMods.add(
                        SelectedModifier(
                            groupName = gName,
                            name = m.optString("name", ""),
                            price = m.optDouble("price", 0.0),
                            isVariant = isVar,
                            priceMode = m.optString("priceMode", if (isVar) "replacement" else "surcharge"),
                            optionIndex = m.optInt("optionIndex", -1)
                        )
                    )
                }
            }
            val qty = l.optInt("quantity", l.optInt("qty", 1)).coerceAtLeast(1)
            val unitP = l.optDouble("price", l.optDouble("unitPrice", 0.0))
            val computedTotal = if (l.has("lineTotal") && !l.isNull("lineTotal")) l.optDouble("lineTotal", unitP * qty) else unitP * qty
            linesList.add(
                CartLineItem(
                    lineId = l.optString("lineId", "line_$j"),
                    itemId = l.optString("itemId", l.optString("id", "")),
                    name = l.optString("name", "Item"),
                    basePrice = l.optDouble("basePrice", unitP),
                    unitPrice = unitP,
                    quantity = qty,
                    lineTotal = computedTotal,
                    img = resolveFullImgUrl(l.optString("img", l.optString("imageUrl", ""))),
                    modifiers = parsedMods,
                    notes = l.optString("notes", ""),
                    isPromotionalReward = l.optBoolean("isPromotionalReward", false),
                    isCustomItem = l.optBoolean("isCustomItem", l.optString("itemId", "").startsWith("custom_")),
                    taxClass = l.optString("taxClass", TaxClassification.PREPARED_FOOD_TAXABLE.code),
                    taxable = l.optBoolean("taxable", true),
                    approvedByManager = l.optBoolean("approvedByManager", false),
                    managerAuthorized = l.optBoolean("managerAuthorized", false),
                    managerAuthDigest = l.optString("managerAuthDigest", "")
                )
            )
        }
        return linesList
    }

    private fun resolveFullImgUrl(rawImg: String): String {
        val clean = rawImg.trim()
        return when {
            clean.isBlank() -> ""
            clean.startsWith("http://") || clean.startsWith("https://") -> clean
            clean.startsWith("/") -> "https://www.bigiawasaana.com$clean"
            else -> "https://www.bigiawasaana.com/$clean"
        }
    }

    private fun parseOptionList(arr: JSONArray?): List<ModifierOption> {
        if (arr == null) return emptyList()
        val opts = mutableListOf<ModifierOption>()
        for (j in 0 until arr.length()) {
            val o = arr.optJSONObject(j) ?: continue
            opts.add(
                ModifierOption(
                    name = o.optString("name", ""),
                    price = o.optDouble("price", 0.0),
                    optionIndex = j
                )
            )
        }
        return opts
    }

    private fun parseCatalogItem(obj: JSONObject): CatalogItem {
        val modsArray = obj.optJSONArray("modifiers")
        val variantsList = parseOptionList(obj.optJSONArray("variants"))
        val addOnsList = parseOptionList(obj.optJSONArray("addOns"))
        val groups = mutableListOf<ModifierGroup>()

        if (modsArray != null) {
            for (i in 0 until modsArray.length()) {
                val g = modsArray.getJSONObject(i)
                val gName = g.optString("name")
                val isVariantGroup = g.optBoolean("isVariant", false) ||
                    gName.contains("size", ignoreCase = true) ||
                    gName.contains("variant", ignoreCase = true) ||
                    (gName.contains("option", ignoreCase = true) && g.optBoolean("required", false))

                val opts = parseOptionList(g.optJSONArray("options"))
                groups.add(
                    ModifierGroup(
                        name = gName,
                        required = g.optBoolean("required", false),
                        minSelections = g.optInt("minSelections", 0),
                        maxSelections = g.optInt("maxSelections", 1),
                        multi = g.optBoolean("multi", false),
                        isVariant = isVariantGroup,
                        priceMode = g.optString("priceMode", ""),
                        options = opts
                    )
                )
            }
        }

        if (groups.isEmpty()) {
            if (variantsList.isNotEmpty()) {
                groups.add(
                    ModifierGroup(
                        name = "Size / Variant",
                        required = true,
                        minSelections = 1,
                        maxSelections = 1,
                        multi = false,
                        isVariant = true,
                        options = variantsList
                    )
                )
            }
            if (addOnsList.isNotEmpty()) {
                groups.add(
                    ModifierGroup(
                        name = "Add-Ons",
                        required = false,
                        minSelections = 0,
                        maxSelections = 10,
                        multi = true,
                        isVariant = false,
                        priceMode = "surcharge",
                        options = addOnsList
                    )
                )
            }
        }

        return CatalogItem(
            id = obj.optString("id"),
            name = obj.optString("name", "Unnamed Item"),
            category = obj.optString("category", "General"),
            rawCategory = obj.optString("rawCategory", obj.optString("category", "General")),
            price = obj.optDouble("price", 0.0),
            img = resolveFullImgUrl(obj.optString("img", "")),
            desc = obj.optString("desc", ""),
            isSoldOut = obj.optBoolean("isSoldOut", false),
            hasModifiers = obj.optBoolean("hasModifiers", false) || groups.isNotEmpty(),
            modifiers = groups,
            variants = variantsList,
            addOns = addOnsList
        )
    }

    private fun parseCustomerDisplayState(
        deviceId: String,
        s: JSONObject,
        isConnected: Boolean = true,
        lastHeartbeat: Long = 0L,
        boundDeviceId: String = "",
        boundAtMs: Long = 0L
    ): CustomerDisplayState {
        val fObj = s.optJSONObject("financials")
        val pReq = s.optJSONObject("promotionRequest")
        val pDetails = s.optJSONObject("paymentDetails")

        val promo = if (pReq != null) {
            PromotionRequest(
                type = pReq.optString("type", "none"),
                drinkId = pReq.optString("drinkId", ""),
                drinkName = pReq.optString("drinkName", ""),
                drinkPrice = pReq.optDouble("drinkPrice", 0.0),
                drinkImg = resolveFullImgUrl(pReq.optString("drinkImg", "")),
                status = s.optString("promotionStatus", pReq.optString("status", "IDLE")),
                reason = pReq.optString("reason", "")
            )
        } else null

        val payment = if (pDetails != null) {
            PaymentDetails(
                method = pDetails.optString("method", "Card"),
                cashReceived = if (pDetails.has("cashReceived") && !pDetails.isNull("cashReceived")) pDetails.optDouble("cashReceived") else null,
                changeDue = if (pDetails.has("changeDue") && !pDetails.isNull("changeDue")) pDetails.optDouble("changeDue") else null
            )
        } else null

        return CustomerDisplayState(
            deviceId = deviceId,
            isDeviceConnected = isConnected,
            sessionId = s.optString("sessionId", ""),
            status = s.optString("status", "WELCOME_IDLE"),
            paymentStatus = if (s.has("paymentStatus") && !s.isNull("paymentStatus")) s.optString("paymentStatus") else null,
            tipAmount = s.optDouble("tipAmount", fObj?.optDouble("tipAmount", 0.0) ?: 0.0),
            tipPercent = s.optString("selectedTipType", s.optString("tipSelection", "")),
            tipRevision = s.optLong("tipRevision", 0L),
            cartRevision = s.optLong("cartRevision", 0L),
            quoteVersion = s.optString("quoteVersion", ""),
            baseSubtotal = fObj?.optDouble("baseSubtotal", 0.0) ?: 0.0,
            discountTotal = fObj?.optDouble("discountTotal", 0.0) ?: 0.0,
            salesTax = fObj?.optDouble("salesTax", 0.0) ?: 0.0,
            finalTotal = s.optDouble("finalTotal", fObj?.optDouble("grandTotal", 0.0) ?: 0.0),
            completedOrderId = if (s.has("completedOrderId") && !s.isNull("completedOrderId")) s.optString("completedOrderId") else null,
            editRequested = s.optBoolean("editRequested", false),
            lastError = if (s.has("lastError") && !s.isNull("lastError")) s.optString("lastError") else null,
            appliedRewardLabel = s.optString("appliedRewardLabel", ""),
            lines = parseCartLines(s.optJSONArray("lines")),
            paymentDetails = payment,
            promotionRequest = promo,
            lastHeartbeatMs = if (lastHeartbeat > 0L) lastHeartbeat else s.optLong("updatedAt", System.currentTimeMillis()),
            boundDeviceId = boundDeviceId,
            boundAtMs = boundAtMs,
            isExpired = s.optBoolean("isExpired", false),
            paymentAttemptId = if (s.has("paymentAttemptId") && !s.isNull("paymentAttemptId")) s.optString("paymentAttemptId") else null,
            paymentLedger = parsePaymentLedger(s.optJSONObject("paymentLedger"))
        )
    }

    private suspend fun postJsonEndpoint(endpoint: String, body: JSONObject, readTimeoutMs: Int = 7000): Result<JSONObject> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl$endpoint")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                doOutput = true
                connectTimeout = 5000
                readTimeout = readTimeoutMs
            }
            OutputStreamWriter(conn.outputStream).use {
                it.write(body.toString())
                it.flush()
            }
            if (conn.responseCode == 200) {
                Result.success(JSONObject(readHttpResponseBody(conn, isError = false)))
            } else {
                Result.failure(PosApiErrorParser.fromHttpResponse(conn.responseCode, readHttpResponseBody(conn, true), endpoint))
            }
        } catch (e: Exception) {
            Result.failure(PosApiErrorParser.fromThrowable(e, endpoint))
        }
    }

    open suspend fun fetchCustomItemConfig(): Result<CustomItemConfig> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/customItem/config")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 4000
                readTimeout = 5000
            }
            if (conn.responseCode == 200) {
                val json = JSONObject(readHttpResponseBody(conn, isError = false))
                val c = json.optJSONObject("config") ?: JSONObject()
                Result.success(
                    CustomItemConfig(
                        allowCustomItems = c.optBoolean("allowCustomItems", true),
                        maxCashierUnitPriceCents = c.optLong("maxCashierUnitPriceCents", 10000L),
                        maxManagerUnitPriceCents = c.optLong("maxManagerUnitPriceCents", 100000L),
                        requirePinForTaxExempt = c.optBoolean("requirePinForTaxExempt", true),
                        requireManagerPinAlways = c.optBoolean("requireManagerPinAlways", false),
                        pinConfigured = c.optBoolean("pinConfigured", true)
                    )
                )
            } else {
                Result.failure(PosApiErrorParser.fromHttpResponse(conn.responseCode, readHttpResponseBody(conn, true), "/customItem/config"))
            }
        } catch (e: Exception) {
            Result.failure(PosApiErrorParser.fromThrowable(e, "/customItem/config"))
        }
    }

    open suspend fun validateCustomSaleItem(
        line: CartLineItem,
        managerPin: String = ""
    ): Result<CartLineItem> {
        val body = JSONObject().apply {
            put("registerId", registerId)
            if (managerPin.isNotBlank()) put("managerPin", managerPin)
            put("line", JSONObject().apply {
                put("lineId", line.lineId)
                put("itemId", line.itemId)
                put("name", line.name)
                put("unitPriceCents", kotlin.math.round(line.unitPrice * 100.0).toLong())
                put("unitPrice", line.unitPrice)
                put("quantity", line.quantity)
                put("taxClass", line.taxClass)
                put("taxable", line.taxable)
                put("notes", line.notes)
                put("isCustomItem", true)
            })
        }
        return postJsonEndpoint("/customItem/validate", body).map { json ->
            val validated = parseCartLines(JSONArray().apply { put(json.getJSONObject("line")) }).firstOrNull()
                ?: line.copy(isCustomItem = true)
            validated
        }
    }

    open suspend fun setSplitTipMode(
        deviceId: String,
        tipMode: String,
        frozenTipCents: Long = 0L
    ): Result<PaymentLedgerState> {
        val body = JSONObject().apply {
            put("deviceId", deviceId)
            put("tipMode", tipMode)
            put("frozenTipCents", frozenTipCents)
        }
        return postJsonEndpoint("/split/tipMode", body).map { json ->
            parsePaymentLedger(json.optJSONObject("paymentLedger")) ?: PaymentLedgerState(tipMode = tipMode, frozenTipCents = frozenTipCents)
        }
    }

    open suspend fun createEqualSplitPlan(
        deviceId: String,
        splitCount: Int
    ): Result<PaymentLedgerState> {
        val body = JSONObject().apply {
            put("deviceId", deviceId)
            put("splitCount", splitCount)
        }
        return postJsonEndpoint("/split/equalPlan", body).map { json ->
            parsePaymentLedger(json.optJSONObject("paymentLedger")) ?: PaymentLedgerState()
        }
    }

    open suspend fun recordSplitCashTender(
        deviceId: String,
        amountCents: Long,
        cashReceivedCents: Long,
        idempotencyKey: String,
        shareIndex: Int? = null
    ): Result<SplitCashApiResult> {
        val body = JSONObject().apply {
            put("deviceId", deviceId)
            put("amountCents", amountCents)
            put("cashReceivedCents", cashReceivedCents)
            put("idempotencyKey", idempotencyKey)
            if (shareIndex != null) put("shareIndex", shareIndex)
        }
        return postJsonEndpoint("/split/cash", body, readTimeoutMs = 9000).map { json ->
            SplitCashApiResult(
                success = json.optBoolean("success", true),
                settled = json.optBoolean("settled", false),
                orderId = json.optString("orderId", "").ifBlank { null },
                cashReceived = json.optDouble("cashReceived", cashReceivedCents / 100.0),
                changeDue = json.optDouble("changeDue", 0.0),
                amountApplied = json.optDouble("amountApplied", amountCents / 100.0),
                paymentLedger = parsePaymentLedger(json.optJSONObject("paymentLedger"))
            )
        }
    }

    open suspend fun startSplitCardTender(
        deviceId: String,
        amountCents: Long,
        shareIndex: Int? = null
    ): Result<PaymentLedgerState> {
        val body = JSONObject().apply {
            put("deviceId", deviceId)
            put("amountCents", amountCents)
            if (shareIndex != null) put("shareIndex", shareIndex)
        }
        return postJsonEndpoint("/split/card/start", body, readTimeoutMs = 9000).map { json ->
            parsePaymentLedger(json.optJSONObject("paymentLedger")) ?: PaymentLedgerState()
        }
    }

    open suspend fun cancelSplitCardTender(
        deviceId: String
    ): Result<PaymentLedgerState> {
        val body = JSONObject().apply {
            put("deviceId", deviceId)
        }
        return postJsonEndpoint("/split/card/cancel", body, readTimeoutMs = 8000).map { json ->
            parsePaymentLedger(json.optJSONObject("paymentLedger")) ?: PaymentLedgerState()
        }
    }

    open suspend fun startSplitTerminalTender(
        deviceId: String,
        amountCents: Long,
        terminalDeviceId: String
    ): Result<PaymentLedgerState> {
        val body = JSONObject().apply {
            put("deviceId", deviceId)
            put("amountCents", amountCents)
            put("terminalDeviceId", terminalDeviceId)
        }
        return postJsonEndpoint("/split/terminal/start", body, readTimeoutMs = 9000).map { json ->
            parsePaymentLedger(json.optJSONObject("paymentLedger")) ?: PaymentLedgerState()
        }
    }

    open suspend fun cancelAndReverseSplit(
        deviceId: String,
        managerPin: String,
        reason: String = "Split checkout canceled by cashier"
    ): Result<PaymentLedgerState> {
        val body = JSONObject().apply {
            put("deviceId", deviceId)
            put("managerPin", managerPin)
            put("reason", reason)
        }
        return postJsonEndpoint("/split/cancelAndReverse", body, readTimeoutMs = 10000).map { json ->
            parsePaymentLedger(json.optJSONObject("paymentLedger")) ?: PaymentLedgerState(ledgerStatus = "CANCELED")
        }
    }

    private fun parseSplitTenders(arr: JSONArray?): List<SplitTenderRecord> {
        if (arr == null) return emptyList()
        val out = mutableListOf<SplitTenderRecord>()
        for (i in 0 until arr.length()) {
            val t = arr.optJSONObject(i) ?: continue
            val method = t.optString("method", t.optString("type", "CARD_PIXEL"))
            val isCash = method.equals("CASH", ignoreCase = true) || t.optString("type", "").equals("CASH", ignoreCase = true)
            val cardBrand = if (t.has("cardBrand") && !t.isNull("cardBrand")) t.optString("cardBrand", "") else ""
            val last4 = if (t.has("last4") && !t.isNull("last4")) t.optString("last4", "") else ""
            val defaultLabel = if (isCash) "Cash" else if (last4.isNotBlank() && last4 != "XXXX") "${cardBrand.ifBlank { "Card" }} ending in $last4" else cardBrand.ifBlank { "Card" }
            out.add(
                SplitTenderRecord(
                    tenderId = t.optString("tenderId", "tnd_$i"),
                    sequence = t.optInt("sequence", i + 1),
                    type = if (isCash) "CASH" else "CARD",
                    method = method,
                    label = t.optString("label", t.optString("receiptLabel", defaultLabel)).ifBlank { defaultLabel },
                    principalCents = t.optLong("principalAmountCents", t.optLong("principalCents", 0L)),
                    frozenTipShareCents = t.optLong("frozenTipShareCents", 0L),
                    appliedAmountCents = t.optLong("appliedAmountCents", t.optLong("amountCents", t.optLong("principalAmountCents", 0L))),
                    tipAmountCents = t.optLong("tipAmountCents", t.optLong("tipCents", 0L)),
                    totalChargedCents = t.optLong("totalChargedCents", t.optLong("amountCents", 0L)),
                    cashReceivedCents = t.optLong("cashReceivedCents", 0L),
                    changeDueCents = t.optLong("changeDueCents", 0L),
                    status = t.optString("status", "AUTHORIZED"),
                    squarePaymentId = if (t.has("squarePaymentId") && !t.isNull("squarePaymentId")) t.optString("squarePaymentId", "") else "",
                    squareOrderId = if (t.has("squareOrderId") && !t.isNull("squareOrderId")) t.optString("squareOrderId", "") else "",
                    cardBrand = cardBrand,
                    last4 = last4,
                    authorizationCode = if (t.has("authorizationCode") && !t.isNull("authorizationCode")) t.optString("authorizationCode", "") else "",
                    errorMessage = if (t.has("errorMessage") && !t.isNull("errorMessage")) t.optString("errorMessage", "") else "",
                    createdAt = t.optLong("createdAt", 0L)
                )
            )
        }
        return out
    }

    private fun parsePaymentLedger(obj: JSONObject?): PaymentLedgerState? {
        if (obj == null) return null
        val activeObj = obj.optJSONObject("activeSplitTender")
        val activeTender = if (activeObj != null) {
            ActiveSplitTenderState(
                tenderId = activeObj.optString("tenderId", ""),
                sequence = activeObj.optInt("sequence", 1),
                method = activeObj.optString("method", "CARD_PIXEL"),
                squareOrderId = activeObj.optString("squareOrderId", ""),
                amountCents = activeObj.optLong("amountCents", 0L),
                principalAmountCents = activeObj.optLong("principalAmountCents", 0L),
                frozenTipShareCents = activeObj.optLong("frozenTipShareCents", 0L),
                allocatedPreTaxBasisCents = activeObj.optLong("allocatedPreTaxBasisCents", 0L),
                allowCustomerTip = activeObj.optBoolean("allowCustomerTip", true),
                selectedTipType = activeObj.optString("selectedTipType", "no_tip"),
                tipCents = activeObj.optLong("tipCents", 0L),
                tipRevision = activeObj.optLong("tipRevision", 0L),
                totalToTapCents = activeObj.optLong("totalToTapCents", 0L),
                paymentAttemptId = activeObj.optString("paymentAttemptId", ""),
                shareIndex = if (activeObj.has("shareIndex") && !activeObj.isNull("shareIndex")) activeObj.optInt("shareIndex") else null,
                status = activeObj.optString("status", "READY_FOR_PAYMENT"),
                errorMessage = if (activeObj.has("errorMessage") && !activeObj.isNull("errorMessage")) activeObj.optString("errorMessage", "") else ""
            )
        } else null

        val planObj = obj.optJSONObject("equalSplitPlan")
        val plan = if (planObj != null) {
            val shArr = planObj.optJSONArray("shares") ?: JSONArray()
            val sharesList = mutableListOf<EqualSplitShare>()
            for (k in 0 until shArr.length()) {
                val sh = shArr.optJSONObject(k) ?: continue
                sharesList.add(
                    EqualSplitShare(
                        shareIndex = sh.optInt("shareIndex", k + 1),
                        label = sh.optString("label", "Share ${k + 1}"),
                        amountCents = sh.optLong("amountCents", 0L),
                        status = sh.optString("status", "UNPAID"),
                        tenderId = if (sh.has("tenderId") && !sh.isNull("tenderId")) sh.optString("tenderId") else null
                    )
                )
            }
            EqualSplitPlan(
                splitCount = planObj.optInt("splitCount", 2),
                totalSplitCents = planObj.optLong("totalSplitCents", 0L),
                shares = sharesList
            )
        } else null

        return PaymentLedgerState(
            baseTotalCents = obj.optLong("baseTotalCents", 0L),
            tipMode = obj.optString("tipMode", "PER_TENDER"),
            frozenTipCents = obj.optLong("frozenTipCents", 0L),
            splitTargetCents = obj.optLong("splitTargetCents", 0L),
            squareOrderId = if (obj.has("squareOrderId") && !obj.isNull("squareOrderId")) obj.optString("squareOrderId", "") else "",
            settled = obj.optBoolean("settled", false),
            orderSnapshotLocked = obj.optBoolean("orderSnapshotLocked", false),
            hasCompletedOrAuthorizedTenders = obj.optBoolean("hasCompletedOrAuthorizedTenders", false),
            ledgerStatus = obj.optString("ledgerStatus", "UNPAID"),
            collectedCashCents = obj.optLong("collectedCashCents", 0L),
            authorizedCardPrincipalCents = obj.optLong("authorizedCardPrincipalCents", 0L),
            capturedCardPrincipalCents = obj.optLong("capturedCardPrincipalCents", 0L),
            authorizedCardTipCents = obj.optLong("authorizedCardTipCents", 0L),
            capturedTipCents = obj.optLong("capturedTipCents", 0L),
            collectedTipSoFarCents = obj.optLong("collectedTipSoFarCents", 0L),
            totalTipCents = obj.optLong("totalTipCents", 0L),
            totalAppliedToBalanceCents = obj.optLong("totalAppliedToBalanceCents", 0L),
            remainingBalanceCents = obj.optLong("remainingBalanceCents", 0L),
            tenders = parseSplitTenders(obj.optJSONArray("tenders")),
            activeSplitTender = activeTender,
            equalSplitPlan = plan
        )
    }
}
