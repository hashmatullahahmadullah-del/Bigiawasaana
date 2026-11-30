package com.bigiawasaana.pos.cashier.util

/**
 * Resolves menu dish photos to locally bundled webp assets in assets/m-img/
 * for 100% instant, offline-capable image loading with zero network dependency.
 */
object LocalMenuImageResolver {

    private val nameToAssetMap = mapOf(
        "chapli" to "file:///android_asset/m-img/1787957249457_BigiAwasaana_KobidehKabob.webp",
        "kobideh" to "file:///android_asset/m-img/1787957249457_BigiAwasaana_KobidehKabob.webp",
        "chicken gyro rice bowl" to "file:///android_asset/m-img/1790390079047_BigiAwasaana_ChickenGyroPlate.webp",
        "chicken gyro plate" to "file:///android_asset/m-img/1790390079047_BigiAwasaana_ChickenGyroPlate.webp",
        "gyro rice bowl" to "file:///android_asset/m-img/1788492934792_BigiAwasaana_ChickenGyroPlate.webp",
        "beef gyro" to "file:///android_asset/m-img/1790468044644_BigiAwasaana_BeefGyroPlate.webp",
        "smash burger" to "file:///android_asset/m-img/1790734233849_BigiAwasaana_CheeseburgerCombo.webp",
        "cheeseburger" to "file:///android_asset/m-img/1790734233849_BigiAwasaana_CheeseburgerCombo.webp",
        "burger" to "file:///android_asset/m-img/1788133800877_BigiAwasaana_AfganiBargar.webp",
        "afghan burger" to "file:///android_asset/m-img/1788133800877_BigiAwasaana_AfganiBargar.webp",
        "afgani bargar" to "file:///android_asset/m-img/1788133800877_BigiAwasaana_AfganiBargar.webp",
        "silk road wrap" to "file:///android_asset/m-img/1788130024385_101757-middle.webp",
        "silk road meal" to "file:///android_asset/m-img/1788130024385_101757-middle.webp",
        "shawarma" to "file:///android_asset/m-img/1788494143573_BigiAwasaana_BigisShawarmaWrap.webp",
        "shawarma wrap" to "file:///android_asset/m-img/1788494035585_BigiAwasaana_BigisShawarmaWrapCombo.webp",
        "bolani" to "file:///android_asset/m-img/1788493142188_BigiAwasaana_BolaniPotato.webp",
        "samosa" to "file:///android_asset/m-img/1788130453606_BigiAwasaana_BigChickenSamosa.webp",
        "chicken tikka" to "file:///android_asset/m-img/1790463609278_BigiAwasaana_ChickenTikaKabob.webp",
        "beef tika" to "file:///android_asset/m-img/1789064755515_BigiAwasaana_BeefTikaKabob.webp",
        "qabuli" to "file:///android_asset/m-img/1788493414501_BigiAwasaana_QabuliPalau.webp",
        "kabob skewer" to "file:///android_asset/m-img/1787957249457_BigiAwasaana_KobidehKabob.webp",
        "soup" to "file:///android_asset/m-img/1788493169048_BigiAwasaana_ChickenSoup.webp",
        "firni" to "file:///android_asset/m-img/1788130417913_BigiAwasaana_Firmi.webp",
        "firmi" to "file:///android_asset/m-img/1788130417913_BigiAwasaana_Firmi.webp",
        "doogh" to "file:///android_asset/m-img/1790103676733_BigiAwasaana_YougurtDrinkDogh.webp",
        "chai" to "file:///android_asset/m-img/1790103595926_BigiAwasaana_KadhakChai_2880x2304.webp",
        "tea" to "file:///android_asset/m-img/1790103595926_BigiAwasaana_KadhakChai_2880x2304.webp",
        "water" to "file:///android_asset/m-img/bottled-water.webp",
        "soda" to "file:///android_asset/m-img/1788492769556_dreamstime_xl_12522351.webp",
        "soft drink" to "file:///android_asset/m-img/1788492769556_dreamstime_xl_12522351.webp"
    )

    fun resolve(rawUrl: String?, itemName: String? = null): String {
        // If an explicit URL has a filename, check if we have it locally
        if (!rawUrl.isNullOrBlank()) {
            val filename = rawUrl.substringAfterLast("/").substringBefore("?")
            if (filename.isNotBlank()) {
                return "file:///android_asset/m-img/$filename"
            }
        }

        // Match by item name keywords
        if (!itemName.isNullOrBlank()) {
            val lower = itemName.lowercase()
            for ((key, assetUri) in nameToAssetMap) {
                if (lower.contains(key)) {
                    return assetUri
                }
            }
        }

        // Default fallback dish image
        return "file:///android_asset/m-img/1787957249457_BigiAwasaana_KobidehKabob.webp"
    }
}
