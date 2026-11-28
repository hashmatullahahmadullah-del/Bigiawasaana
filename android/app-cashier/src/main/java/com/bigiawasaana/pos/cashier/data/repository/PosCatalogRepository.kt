package com.bigiawasaana.pos.cashier.data.repository

import android.content.Context
import com.bigiawasaana.pos.cashier.data.model.*
import com.bigiawasaana.pos.cashier.data.network.PosCashierApiClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * BIGI AWASAANA NATIVE CHROMEOS CASHIER POS — CATALOG REPOSITORY
 * Dual-tier caching: In-memory StateFlow + local disk snapshot for instant <100ms startup.
 */
open class PosCatalogRepository(
    private val context: Context,
    private val apiClient: PosCashierApiClient = PosCashierApiClient()
) {

    protected val _items = MutableStateFlow<List<CatalogItem>>(emptyList())
    open val items: StateFlow<List<CatalogItem>> = _items.asStateFlow()

    protected val _categories = MutableStateFlow<List<String>>(emptyList())
    open val categories: StateFlow<List<String>> = _categories.asStateFlow()

    private val _isLoading = MutableStateFlow(false)
    val isLoading: StateFlow<Boolean> = _isLoading.asStateFlow()

    private val cacheFile by lazy {
        File(context.filesDir, "pos_catalog_cache.json")
    }

    open suspend fun initialize() = withContext(Dispatchers.IO) {
        // Step 1: Instant load from disk cache if present
        loadFromDiskCache()

        // If disk cache is empty, load embedded seed snapshot so app is never blank
        if (_items.value.isEmpty()) {
            loadEmbeddedSeed()
        }

        // Step 2: Asynchronously refresh from backend
        refreshFromNetwork()
    }

    open suspend fun refreshFromNetwork(): Result<Unit> = withContext(Dispatchers.IO) {
        _isLoading.value = true
        try {
            val result = apiClient.fetchMenu()
            if (result.isSuccess) {
                val (cats, catalogItems) = result.getOrThrow()
                if (catalogItems.isNotEmpty()) {
                    _categories.value = cats
                    _items.value = catalogItems
                    saveToDiskCache(cats, catalogItems)
                }
                _isLoading.value = false
                Result.success(Unit)
            } else {
                _isLoading.value = false
                Result.failure(result.exceptionOrNull() ?: Exception("Unknown menu fetch failure"))
            }
        } catch (e: Exception) {
            _isLoading.value = false
            Result.failure(e)
        }
    }

    fun findImgForItem(itemId: String, itemName: String): String {
        val byId = _items.value.firstOrNull { it.id == itemId && it.img.isNotBlank() }?.img
        if (!byId.isNullOrBlank()) return byId
        val normalized = itemName.replace(Regex("^FREE\\s+", RegexOption.IGNORE_CASE), "").trim()
        return _items.value.firstOrNull {
            it.name.equals(normalized, ignoreCase = true) && it.img.isNotBlank()
        }?.img ?: ""
    }

    private fun parseOptionArray(arr: JSONArray?): List<ModifierOption> {
        if (arr == null) return emptyList()
        val list = mutableListOf<ModifierOption>()
        for (j in 0 until arr.length()) {
            val o = arr.optJSONObject(j) ?: continue
            list.add(
                ModifierOption(
                    name = o.optString("name", ""),
                    price = o.optDouble("price", 0.0),
                    optionIndex = o.optInt("optionIndex", j)
                )
            )
        }
        return list
    }

    private fun serializeOptionArray(opts: List<ModifierOption>): JSONArray {
        return JSONArray().apply {
            opts.forEachIndexed { idx, opt ->
                put(JSONObject().apply {
                    put("name", opt.name)
                    put("price", opt.price)
                    put("optionIndex", if (opt.optionIndex >= 0) opt.optionIndex else idx)
                })
            }
        }
    }

    private fun loadFromDiskCache() {
        try {
            if (cacheFile.exists()) {
                val text = cacheFile.readText()
                val json = JSONObject(text)
                val cacheVersion = json.optInt("cacheVersion", 1)
                if (cacheVersion < 2) return // Invalidate pre-modifier cache snapshot so network populates full variant groups

                val catsArray = json.optJSONArray("categories") ?: JSONArray()
                val cats = mutableListOf<String>()
                for (i in 0 until catsArray.length()) cats.add(catsArray.getString(i))

                val itemsArray = json.optJSONArray("items") ?: JSONArray()
                val catalogItems = mutableListOf<CatalogItem>()
                for (i in 0 until itemsArray.length()) {
                    val o = itemsArray.getJSONObject(i)
                    val modsArray = o.optJSONArray("modifiers")
                    val groups = mutableListOf<ModifierGroup>()
                    if (modsArray != null) {
                        for (gIdx in 0 until modsArray.length()) {
                            val gObj = modsArray.optJSONObject(gIdx) ?: continue
                            val gName = gObj.optString("name", "")
                            val isVar = gObj.optBoolean("isVariant", false) ||
                                gName.contains("size", ignoreCase = true) ||
                                gName.contains("variant", ignoreCase = true)
                            groups.add(
                                ModifierGroup(
                                    name = gName,
                                    required = gObj.optBoolean("required", false),
                                    minSelections = gObj.optInt("minSelections", 0),
                                    maxSelections = gObj.optInt("maxSelections", 1),
                                    multi = gObj.optBoolean("multi", false),
                                    isVariant = isVar,
                                    priceMode = gObj.optString("priceMode", ""),
                                    options = parseOptionArray(gObj.optJSONArray("options"))
                                )
                            )
                        }
                    }
                    val variantsList = parseOptionArray(o.optJSONArray("variants"))
                    val addOnsList = parseOptionArray(o.optJSONArray("addOns"))
                    catalogItems.add(
                        CatalogItem(
                            id = o.optString("id"),
                            name = o.optString("name"),
                            category = o.optString("category"),
                            rawCategory = o.optString("rawCategory"),
                            price = o.optDouble("price", 0.0),
                            img = o.optString("img"),
                            desc = o.optString("desc"),
                            isSoldOut = o.optBoolean("isSoldOut", false),
                            hasModifiers = o.optBoolean("hasModifiers", false) || groups.isNotEmpty() || variantsList.isNotEmpty() || addOnsList.isNotEmpty(),
                            modifiers = groups,
                            variants = variantsList,
                            addOns = addOnsList
                        )
                    )
                }
                if (catalogItems.isNotEmpty()) {
                    _categories.value = cats
                    _items.value = catalogItems
                }
            }
        } catch (_: Exception) {}
    }

    private fun saveToDiskCache(cats: List<String>, catalogItems: List<CatalogItem>) {
        try {
            val root = JSONObject().apply {
                put("cacheVersion", 2)
                val catsArray = JSONArray()
                cats.forEach { catsArray.put(it) }
                put("categories", catsArray)

                val itemsArray = JSONArray()
                catalogItems.forEach { item ->
                    itemsArray.put(JSONObject().apply {
                        put("id", item.id)
                        put("name", item.name)
                        put("category", item.category)
                        put("rawCategory", item.rawCategory)
                        put("price", item.price)
                        put("img", item.img)
                        put("desc", item.desc)
                        put("isSoldOut", item.isSoldOut)
                        put("hasModifiers", item.hasModifiers)
                        val modsArray = JSONArray().apply {
                            item.modifiers.forEach { g ->
                                put(JSONObject().apply {
                                    put("name", g.name)
                                    put("required", g.required)
                                    put("minSelections", g.minSelections)
                                    put("maxSelections", g.maxSelections)
                                    put("multi", g.multi)
                                    put("isVariant", g.isVariant)
                                    put("priceMode", g.priceMode)
                                    put("options", serializeOptionArray(g.options))
                                })
                            }
                        }
                        put("modifiers", modsArray)
                        put("variants", serializeOptionArray(item.variants))
                        put("addOns", serializeOptionArray(item.addOns))
                    })
                }
                put("items", itemsArray)
                put("timestamp", System.currentTimeMillis())
            }
            cacheFile.writeText(root.toString())
        } catch (_: Exception) {}
    }

    private fun loadEmbeddedSeed() {
        val defaultCategories = listOf(
            "Traditional Afghan Plates",
            "Burgers & Sandwiches",
            "Drinks",
            "Street Bites & Sides",
            "Wraps & Rolls",
            "Desserts & Sweets",
            "Charcoal Kabobs"
        )
        val defaultItems = listOf(
            CatalogItem(
                id = "chapli_kabab_plate",
                name = "Authentic Chapli Kabab Plate",
                category = "Traditional Afghan Plates",
                price = 19.99,
                img = "https://www.bigiawasaana.com/m-img/chapli-kabab.webp?cb=2",
                desc = "Two spiced pan-seared ground beef patties with seasoned basmati rice and chutney."
            ),
            CatalogItem(
                id = "kobideh_kabob_plate",
                name = "Bigi's Kobideh Kabob Plate",
                category = "Traditional Afghan Plates",
                price = 19.99,
                img = "https://www.bigiawasaana.com/m-img/kobideh-kabob.webp?cb=2",
                desc = "Charcoal grilled seasoned minced beef skewers over fragrant basmati rice.",
                hasModifiers = true,
                modifiers = listOf(
                    ModifierGroup(
                        name = "Rice Selection",
                        required = true,
                        options = listOf(
                            ModifierOption("Basmati White Rice", 0.0),
                            ModifierOption("Qabuli Brown Rice with Raisins & Carrots", 2.99)
                        )
                    ),
                    ModifierGroup(
                        name = "Add-Ons",
                        required = false,
                        multi = true,
                        maxSelections = 5,
                        options = listOf(
                            ModifierOption("Extra Garlic Sauce", 0.99),
                            ModifierOption("Extra Green Chutney", 0.99),
                            ModifierOption("Extra Skewer", 7.99)
                        )
                    )
                )
            ),
            CatalogItem(
                id = "chicken_tikka_plate",
                name = "Chicken Tikka Kabob Plate",
                category = "Traditional Afghan Plates",
                price = 17.99,
                img = "https://www.bigiawasaana.com/m-img/chicken-tikka.webp?cb=2",
                desc = "Marinated chicken breast skewers grilled over natural charcoal."
            ),
            CatalogItem(
                id = "bolani_leek",
                name = "Bigi's Leek & Potato Bolani",
                category = "Street Bites & Sides",
                price = 14.99,
                img = "https://www.bigiawasaana.com/m-img/bolani.webp?cb=2",
                desc = "Crispy pan-fried Afghan flatbread stuffed with spiced leeks and potatoes.",
                hasModifiers = true,
                modifiers = listOf(
                    ModifierGroup(
                        name = "Filling Choice",
                        required = true,
                        options = listOf(
                            ModifierOption("Spiced Leek & Scallion", 0.0),
                            ModifierOption("Potato & Herb", 0.0),
                            ModifierOption("Pumpkin (Kadu)", 1.00)
                        )
                    ),
                    ModifierGroup(
                        name = "Add-Ons",
                        required = false,
                        multi = true,
                        options = listOf(
                            ModifierOption("Extra Garlic Yogurt Dip", 0.99),
                            ModifierOption("Spicy Afghan Chutney", 0.99)
                        )
                    )
                )
            ),
            CatalogItem(
                id = "gyro_rice_bowl",
                name = "Gyro Rice Bowl",
                category = "Traditional Afghan Plates",
                price = 16.99,
                img = "https://www.bigiawasaana.com/m-img/gyro-rice-bowl.webp?cb=2",
                desc = "Thinly sliced seasoned gyro meat over fluffy basmati rice with white sauce."
            ),
            CatalogItem(
                id = "afghan_burger",
                name = "Bigi's Classic Afghan Burger",
                category = "Burgers & Sandwiches",
                price = 13.99,
                img = "https://www.bigiawasaana.com/m-img/afghan-burger.webp?cb=2",
                desc = "Wrapped in lavash with fries, boiled eggs, sausages, cilantro chutney, and garlic sauce."
            ),
            CatalogItem(
                id = "bigis_doogh",
                name = "Bigi's Doogh (Mint Yogurt Drink)",
                category = "Drinks",
                price = 4.99,
                img = "https://www.bigiawasaana.com/m-img/doogh.webp?cb=2",
                desc = "Authentic refreshing yogurt drink with crushed dried mint and cucumber."
            ),
            CatalogItem(
                id = "milk_tea_chai",
                name = "Milk Tea - Afghan Chai",
                category = "Drinks",
                price = 2.49,
                img = "https://www.bigiawasaana.com/m-img/chai.webp?cb=2",
                desc = "Slow-brewed cardamom tea infused with whole milk."
            ),
            CatalogItem(
                id = "soft_drinks",
                name = "Soft Drinks",
                category = "Drinks",
                price = 2.45,
                img = "https://www.bigiawasaana.com/m-img/soda.webp?cb=2",
                desc = "Canned soda selection.",
                hasModifiers = true,
                modifiers = listOf(
                    ModifierGroup(
                        name = "Flavor Choice",
                        required = true,
                        options = listOf(
                            ModifierOption("Coca-Cola", 0.0),
                            ModifierOption("Diet Coke", 0.0),
                            ModifierOption("Sprite", 0.0),
                            ModifierOption("Fanta Orange", 0.0)
                        )
                    )
                )
            ),
            CatalogItem(
                id = "bottled_water",
                name = "Bottled Water",
                category = "Drinks",
                price = 0.99,
                img = "https://www.bigiawasaana.com/m-img/water.webp?cb=2",
                desc = "Chilled pure spring water."
            ),
            CatalogItem(
                id = "shawarma_wrap",
                name = "Bigi's Chicken Shawarma Wrap Meal",
                category = "Wraps & Rolls",
                price = 14.99,
                img = "https://www.bigiawasaana.com/m-img/shawarma-wrap.webp?cb=2",
                desc = "Toasted wrap with spiced chicken shawarma, garlic toum, pickles, and fries."
            ),
            CatalogItem(
                id = "firni_dessert",
                name = "Cardamom Rosewater Firni",
                category = "Desserts & Sweets",
                price = 5.99,
                img = "https://www.bigiawasaana.com/m-img/firni.webp?cb=2",
                desc = "Traditional Afghan sweet milk pudding topped with sliced pistachios."
            )
        )
        _categories.value = defaultCategories
        _items.value = defaultItems
    }
}
