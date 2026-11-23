package com.bigiawasaana.pos.cashier.data.network

import com.bigiawasaana.pos.cashier.data.model.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

/**
 * BIGI AWASAANA NATIVE CHROMEOS CASHIER POS — API CLIENT
 * High-performance, lightweight HTTP REST client connecting to staging posDeviceApi.
 */
class PosCashierApiClient(
    initialBaseUrl: String = "https://us-central1-bigi-awasaana-staging.cloudfunctions.net/posDeviceApi",
    val registerId: String = "reg_chromebook_01"
) {

    private var activeBaseUrl: String = initialBaseUrl.trimEnd('/')

    val baseUrl: String
        get() = activeBaseUrl

    fun setBaseUrl(url: String) {
        activeBaseUrl = url.trimEnd('/')
    }

    /**
     * Fetches the authoritative, live menu snapshot directly from Cloud Functions / Firestore.
     */
    suspend fun fetchMenu(): Result<Pair<List<String>, List<CatalogItem>>> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/menu")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 4000
                readTimeout = 6000
            }

            if (conn.responseCode == 200) {
                val reader = BufferedReader(InputStreamReader(conn.inputStream))
                val jsonStr = reader.readText()
                reader.close()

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
                Result.failure(Exception("Failed to fetch menu: HTTP ${conn.responseCode}"))
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Polls the active session state of the customer terminal (Pixel 8a).
     */
    suspend fun pollCustomerSession(deviceId: String): Result<CustomerDisplayState> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/session?deviceId=$deviceId")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 2500
                readTimeout = 2500
            }

            if (conn.responseCode == 200) {
                val reader = BufferedReader(InputStreamReader(conn.inputStream))
                val jsonStr = reader.readText()
                reader.close()

                val root = JSONObject(jsonStr)
                if (root.optBoolean("success") && !root.isNull("session")) {
                    val s = root.getJSONObject("session")
                    val state = parseCustomerDisplayState(deviceId, s)
                    Result.success(state)
                } else {
                    Result.success(CustomerDisplayState(deviceId = deviceId, status = "WELCOME_IDLE"))
                }
            } else {
                Result.failure(Exception("Session poll failed: HTTP ${conn.responseCode}"))
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Synchronizes the active cashier cart to the customer terminal session.
     */
    suspend fun updateCart(
        deviceId: String,
        sessionId: String?,
        lines: List<CartLineItem>,
        discountPercent: Double = 0.0,
        discountAmount: Double = 0.0,
        orderType: String = "walk_in",
        customerName: String = "Walk-in Guest"
    ): Result<String> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/cart/update")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                doOutput = true
                connectTimeout = 3000
                readTimeout = 3000
            }

            val body = JSONObject().apply {
                put("deviceId", deviceId)
                if (!sessionId.isNullOrBlank()) put("sessionId", sessionId)
                put("orderType", orderType)
                put("customerName", customerName)
                put("discountPercent", discountPercent)
                put("discountAmount", discountAmount)

                val linesArray = JSONArray()
                lines.forEach { line ->
                    val lineObj = JSONObject().apply {
                        put("lineId", line.lineId)
                        put("itemId", line.itemId)
                        put("name", line.name)
                        put("basePrice", line.basePrice)
                        put("price", line.unitPrice)
                        put("quantity", line.quantity)
                        put("lineTotal", line.lineTotal)
                        put("notes", line.notes)

                        val modsArray = JSONArray()
                        line.modifiers.forEach { mod ->
                            modsArray.put(JSONObject().apply {
                                put("groupName", mod.groupName)
                                put("name", mod.name)
                                put("price", mod.price)
                            })
                        }
                        put("modifiers", modsArray)
                    }
                    linesArray.put(lineObj)
                }
                put("lines", linesArray)
            }

            OutputStreamWriter(conn.outputStream).use {
                it.write(body.toString())
                it.flush()
            }

            if (conn.responseCode == 200) {
                val reader = BufferedReader(InputStreamReader(conn.inputStream))
                val json = JSONObject(reader.readText())
                reader.close()
                val newSessionId = json.optJSONObject("session")?.optString("sessionId") ?: ""
                Result.success(newSessionId)
            } else if (conn.responseCode == 409) {
                // Payment processing or conflict
                val stream = conn.errorStream ?: conn.inputStream
                val errText = BufferedReader(InputStreamReader(stream)).use { it.readText() }
                Result.failure(Exception("409 Conflict: $errText"))
            } else {
                Result.failure(Exception("Cart update failed: HTTP ${conn.responseCode}"))
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Cashier clicks "Charge on Pixel 8a" to initiate customer tip selection and payment.
     */
    suspend fun chargeOnPixel(deviceId: String): Result<Boolean> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/checkout/charge")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                doOutput = true
                connectTimeout = 3000
                readTimeout = 3000
            }

            val body = JSONObject().apply {
                put("deviceId", deviceId)
            }

            OutputStreamWriter(conn.outputStream).use {
                it.write(body.toString())
                it.flush()
            }

            if (conn.responseCode == 200) {
                Result.success(true)
            } else {
                val stream = conn.errorStream ?: conn.inputStream
                val err = BufferedReader(InputStreamReader(stream)).use { it.readText() }
                Result.failure(Exception("Charge failed: $err"))
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Executes real cash tender on the register.
     */
    suspend fun tenderCash(
        deviceId: String,
        sessionId: String?,
        lines: List<CartLineItem>,
        cashReceived: Double,
        orderType: String,
        customerName: String,
        notes: String,
        discountPercent: Double = 0.0,
        discountAmount: Double = 0.0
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
                put("cashReceived", cashReceived)
                put("orderType", orderType)
                put("customerName", customerName)
                put("notes", notes)
                put("discountPercent", discountPercent)
                put("discountAmount", discountAmount)

                val linesArray = JSONArray()
                lines.forEach { line ->
                    val lineObj = JSONObject().apply {
                        put("lineId", line.lineId)
                        put("itemId", line.itemId)
                        put("name", line.name)
                        put("basePrice", line.basePrice)
                        put("price", line.unitPrice)
                        put("quantity", line.quantity)
                        put("lineTotal", line.lineTotal)
                        put("notes", line.notes)

                        val modsArray = JSONArray()
                        line.modifiers.forEach { mod ->
                            modsArray.put(JSONObject().apply {
                                put("groupName", mod.groupName)
                                put("name", mod.name)
                                put("price", mod.price)
                            })
                        }
                        put("modifiers", modsArray)
                    }
                    linesArray.put(lineObj)
                }
                put("lines", linesArray)
            }

            OutputStreamWriter(conn.outputStream).use {
                it.write(body.toString())
                it.flush()
            }

            if (conn.responseCode == 200) {
                val reader = BufferedReader(InputStreamReader(conn.inputStream))
                val json = JSONObject(reader.readText())
                reader.close()

                Result.success(
                    CashTenderResult(
                        success = json.optBoolean("success", true),
                        orderId = json.optString("orderId"),
                        grandTotal = json.optDouble("grandTotal", 0.0),
                        cashReceived = json.optDouble("cashReceived", cashReceived),
                        changeDue = json.optDouble("changeDue", 0.0)
                    )
                )
            } else {
                val stream = conn.errorStream ?: conn.inputStream
                val err = BufferedReader(InputStreamReader(stream)).use { it.readText() }
                Result.failure(Exception("Cash tender failed: $err"))
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Cashier approves customer reward request ($2 OFF or FREE DRINK).
     */
    suspend fun approvePromotion(deviceId: String, sessionId: String, type: String): Result<Boolean> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/promotion/approve")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                doOutput = true
                connectTimeout = 3000
                readTimeout = 3000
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
                Result.failure(Exception("Promotion approval failed: HTTP ${conn.responseCode}"))
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Cashier rejects customer reward request.
     */
    suspend fun rejectPromotion(deviceId: String, sessionId: String, reason: String = "Declined by cashier"): Result<Boolean> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/promotion/reject")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                doOutput = true
                connectTimeout = 3000
                readTimeout = 3000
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
                Result.failure(Exception("Promotion rejection failed: HTTP ${conn.responseCode}"))
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Fetches recent orders for the Orders management tab.
     */
    suspend fun fetchOrders(): Result<List<PosOrder>> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/orders")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 3000
                readTimeout = 4000
            }

            if (conn.responseCode == 200) {
                val reader = BufferedReader(InputStreamReader(conn.inputStream))
                val json = JSONObject(reader.readText())
                reader.close()

                val ordersArray = json.optJSONArray("orders") ?: JSONArray()
                val list = mutableListOf<PosOrder>()
                for (i in 0 until ordersArray.length()) {
                    val o = ordersArray.getJSONObject(i)
                    list.add(
                        PosOrder(
                            orderId = o.optString("orderId"),
                            orderType = o.optString("orderType", "walk_in"),
                            customerName = o.optString("customerName", "Walk-in Guest"),
                            grandTotal = o.optDouble("grandTotal", 0.0),
                            paymentStatus = o.optString("paymentStatus", "PAID"),
                            tenderType = o.optString("tenderType", "Cash"),
                            status = o.optString("status", "pending"),
                            itemCount = o.optInt("itemCount", 1),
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
     * Fetches held orders for the Held Orders tab.
     */
    suspend fun fetchHeldOrders(): Result<List<HeldTicket>> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/heldOrders")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 3000
                readTimeout = 4000
            }

            if (conn.responseCode == 200) {
                val reader = BufferedReader(InputStreamReader(conn.inputStream))
                val json = JSONObject(reader.readText())
                reader.close()

                val draftsArray = json.optJSONArray("drafts") ?: JSONArray()
                val list = mutableListOf<HeldTicket>()
                for (i in 0 until draftsArray.length()) {
                    val d = draftsArray.getJSONObject(i)
                    list.add(
                        HeldTicket(
                            draftId = d.optString("draftId"),
                            customerName = d.optString("customerName", "Held Order"),
                            orderType = d.optString("orderType", "walk_in"),
                            itemCount = d.optInt("itemCount", 0),
                            grandTotal = d.optDouble("grandTotal", 0.0),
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
    suspend fun saveHeldOrder(
        customerName: String,
        orderType: String,
        lines: List<CartLineItem>,
        notes: String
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

                val linesArray = JSONArray()
                lines.forEach { line ->
                    linesArray.put(JSONObject().apply {
                        put("lineId", line.lineId)
                        put("itemId", line.itemId)
                        put("name", line.name)
                        put("basePrice", line.basePrice)
                        put("price", line.unitPrice)
                        put("quantity", line.quantity)
                        put("lineTotal", line.lineTotal)
                        put("notes", line.notes)
                    })
                }
                put("lines", linesArray)
            }

            OutputStreamWriter(conn.outputStream).use {
                it.write(body.toString())
                it.flush()
            }

            if (conn.responseCode == 200) {
                val reader = BufferedReader(InputStreamReader(conn.inputStream))
                val json = JSONObject(reader.readText())
                reader.close()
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
    suspend fun releaseHeldOrder(draftId: String): Result<Boolean> = withContext(Dispatchers.IO) {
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
     * Checks online status of the paired customer terminal.
     */
    suspend fun fetchDeviceStatus(deviceId: String): Result<Boolean> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/status?deviceId=$deviceId")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 2500
                readTimeout = 2500
            }

            if (conn.responseCode == 200) {
                val reader = BufferedReader(InputStreamReader(conn.inputStream))
                val json = JSONObject(reader.readText())
                reader.close()
                Result.success(json.optBoolean("isOnline", false))
            } else {
                Result.success(false)
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Generates a 6-digit register pairing code for the Pixel 8a.
     */
    suspend fun generatePairingCode(): Result<String> = withContext(Dispatchers.IO) {
        try {
            val url = URL("$baseUrl/pair/code")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                doOutput = true
                connectTimeout = 3000
                readTimeout = 3000
            }

            val body = JSONObject().apply {
                put("registerId", registerId)
            }

            OutputStreamWriter(conn.outputStream).use {
                it.write(body.toString())
                it.flush()
            }

            if (conn.responseCode == 200) {
                val reader = BufferedReader(InputStreamReader(conn.inputStream))
                val json = JSONObject(reader.readText())
                reader.close()
                Result.success(json.optString("code"))
            } else {
                Result.failure(Exception("Failed to generate code: HTTP ${conn.responseCode}"))
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    private fun parseCatalogItem(obj: JSONObject): CatalogItem {
        val modsArray = obj.optJSONArray("modifiers")
        val groups = mutableListOf<ModifierGroup>()
        if (modsArray != null) {
            for (i in 0 until modsArray.length()) {
                val g = modsArray.getJSONObject(i)
                val optsArray = g.optJSONArray("options")
                val opts = mutableListOf<ModifierOption>()
                if (optsArray != null) {
                    for (j in 0 until optsArray.length()) {
                        val o = optsArray.getJSONObject(j)
                        opts.add(
                            ModifierOption(
                                name = o.optString("name"),
                                price = o.optDouble("price", 0.0)
                            )
                        )
                    }
                }
                groups.add(
                    ModifierGroup(
                        name = g.optString("name"),
                        required = g.optBoolean("required", false),
                        minSelections = g.optInt("minSelections", 0),
                        maxSelections = g.optInt("maxSelections", 1),
                        multi = g.optBoolean("multi", false),
                        options = opts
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
            img = obj.optString("img", ""),
            desc = obj.optString("desc", ""),
            isSoldOut = obj.optBoolean("isSoldOut", false),
            hasModifiers = obj.optBoolean("hasModifiers", false) || groups.isNotEmpty(),
            modifiers = groups
        )
    }

    private fun parseCustomerDisplayState(deviceId: String, s: JSONObject): CustomerDisplayState {
        val fObj = s.optJSONObject("financials")
        val pReq = s.optJSONObject("promotionRequest")
        val pDetails = s.optJSONObject("paymentDetails")

        val promo = if (pReq != null) {
            PromotionRequest(
                type = pReq.optString("type", "none"),
                drinkId = pReq.optString("drinkId", ""),
                drinkName = pReq.optString("drinkName", ""),
                drinkPrice = pReq.optDouble("drinkPrice", 0.0),
                status = s.optString("promotionStatus", pReq.optString("status", "IDLE")),
                reason = pReq.optString("reason", "")
            )
        } else null

        val payment = if (pDetails != null) {
            PaymentDetails(
                method = pDetails.optString("method", "Card"),
                cashReceived = if (pDetails.has("cashReceived")) pDetails.optDouble("cashReceived") else null,
                changeDue = if (pDetails.has("changeDue")) pDetails.optDouble("changeDue") else null
            )
        } else null

        return CustomerDisplayState(
            deviceId = deviceId,
            isDeviceConnected = true,
            sessionId = s.optString("sessionId", ""),
            status = s.optString("status", "ORDER_REVIEW"),
            paymentStatus = if (s.has("paymentStatus") && !s.isNull("paymentStatus")) s.optString("paymentStatus") else null,
            tipAmount = s.optDouble("tipAmount", fObj?.optDouble("tipAmount", 0.0) ?: 0.0),
            tipPercent = s.optString("tipSelection", ""),
            finalTotal = s.optDouble("finalTotal", fObj?.optDouble("grandTotal", 0.0) ?: 0.0),
            completedOrderId = if (s.has("completedOrderId") && !s.isNull("completedOrderId")) s.optString("completedOrderId") else null,
            paymentDetails = payment,
            promotionRequest = promo,
            lastHeartbeatMs = s.optLong("updatedAt", System.currentTimeMillis())
        )
    }
}
