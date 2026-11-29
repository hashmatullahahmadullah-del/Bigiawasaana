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
            else -> when {
                httpCode == 401 || httpCode == 403 ->
                    "Customer terminal needs pairing. Open the Pixel 8a tab to pair."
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
                    isPromotionalReward = l.optBoolean("isPromotionalReward", false)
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
            paymentAttemptId = if (s.has("paymentAttemptId") && !s.isNull("paymentAttemptId")) s.optString("paymentAttemptId") else null
        )
    }
}
