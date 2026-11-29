package com.bigiawasaana.pos.cashier.ui.components

import android.content.res.Configuration
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Backspace
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.bigiawasaana.pos.cashier.data.model.CustomItemConfig
import com.bigiawasaana.pos.cashier.data.model.TaxClassification
import com.bigiawasaana.pos.cashier.ui.theme.*
import com.bigiawasaana.pos.design.BigiSizes
import com.bigiawasaana.pos.design.BigiSpacing
import java.util.Locale
import kotlin.math.roundToLong

@Composable
fun CustomSaleItemDialog(
    config: CustomItemConfig,
    isLoading: Boolean,
    onDismiss: () -> Unit,
    onSubmit: (
        description: String,
        unitPriceCents: Long,
        quantity: Int,
        taxClass: TaxClassification,
        notes: String,
        managerPin: String,
        onError: (String) -> Unit
    ) -> Unit
) {
    var description by remember { mutableStateOf("") }
    var rawPriceInput by remember { mutableStateOf("") }
    var replacePriceOnNextDigit by remember { mutableStateOf(false) }
    var quantity by remember { mutableStateOf(1) }
    var selectedTax by remember { mutableStateOf(TaxClassification.PREPARED_FOOD_TAXABLE) }
    var notes by remember { mutableStateOf("") }
    var managerPin by remember { mutableStateOf("") }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    val unitPriceCents = remember(rawPriceInput) {
        val cleaned = rawPriceInput.trim()
        if (cleaned.isEmpty() || cleaned == ".") 0L
        else ((cleaned.toDoubleOrNull() ?: 0.0) * 100.0).roundToLong().coerceAtLeast(0L)
    }

    val needsManagerPin = config.requireManagerPinAlways ||
        unitPriceCents > config.maxCashierUnitPriceCents ||
        (config.requirePinForTaxExempt && !selectedTax.taxable)

    val lineTotalCents = unitPriceCents * quantity
    val isLandscape = LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(
            color = BigiSurface,
            shape = RoundedCornerShape(BigiSizes.RadiusMd),
            modifier = Modifier
                .fillMaxWidth(0.95f)
                .widthIn(max = if (isLandscape) 860.dp else 460.dp)
                .fillMaxHeight(if (isLandscape) 0.94f else 0.90f)
                .imePadding()
                .border(1.dp, BigiBorderDark, RoundedCornerShape(BigiSizes.RadiusMd))
        ) {
            Column(modifier = Modifier.fillMaxSize()) {
                // Header
                Row(
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiLightGray)
                        .border(1.dp, BigiBorder)
                        .padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.sm)
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "Custom Sale Item",
                            fontWeight = FontWeight.Black,
                            fontSize = 16.sp,
                            color = BigiTextPrimary
                        )
                        Text(
                            text = "Tax & authorization enforced on server",
                            fontSize = 11.5.sp,
                            color = BigiTextSecondary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    IconButton(onClick = onDismiss, modifier = Modifier.size(BigiSizes.TouchTargetMin)) {
                        Icon(Icons.Default.Close, contentDescription = "Close", tint = BigiTextPrimary)
                    }
                }

                // Body (Adaptive 2-col on Landscape, 1-col scroll on Portrait)
                val scrollState = rememberScrollState()
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .padding(BigiSpacing.md)
                ) {
                    if (isLandscape) {
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.md),
                            modifier = Modifier.fillMaxSize()
                        ) {
                            Column(
                                verticalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                                modifier = Modifier
                                    .weight(1.1f)
                                    .fillMaxHeight()
                                    .verticalScroll(scrollState)
                            ) {
                                CustomItemDetailsFields(
                                    description = description,
                                    onDescriptionChange = { description = it; errorMsg = null },
                                    quantity = quantity,
                                    onQuantityChange = { quantity = it.coerceIn(1, 99) },
                                    selectedTax = selectedTax,
                                    onTaxSelected = { selectedTax = it; errorMsg = null },
                                    notes = notes,
                                    onNotesChange = { notes = it },
                                    needsManagerPin = needsManagerPin,
                                    pinConfigured = config.pinConfigured,
                                    maxCashierCents = config.maxCashierUnitPriceCents,
                                    managerPin = managerPin,
                                    onManagerPinChange = { managerPin = it; errorMsg = null }
                                )
                            }
                            Column(
                                verticalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                                modifier = Modifier
                                    .weight(0.95f)
                                    .fillMaxHeight()
                            ) {
                                CustomPriceKeypadSection(
                                    rawPriceInput = rawPriceInput,
                                    unitPriceCents = unitPriceCents,
                                    lineTotalCents = lineTotalCents,
                                    onQuickAddCents = { cents ->
                                        rawPriceInput = String.format(Locale.US, "%.2f", (unitPriceCents + cents) / 100.0)
                                        replacePriceOnNextDigit = true
                                        errorMsg = null
                                    },
                                    onKeyPress = { key ->
                                        val (nextRaw, nextReplace) = applyDollarKeypadInput(rawPriceInput, key, replacePriceOnNextDigit)
                                        rawPriceInput = nextRaw
                                        replacePriceOnNextDigit = nextReplace
                                        errorMsg = null
                                    },
                                    modifier = Modifier.weight(1f)
                                )
                            }
                        }
                    } else {
                        Column(
                            verticalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                            modifier = Modifier
                                .fillMaxSize()
                                .verticalScroll(scrollState)
                        ) {
                            CustomPriceKeypadSection(
                                rawPriceInput = rawPriceInput,
                                unitPriceCents = unitPriceCents,
                                lineTotalCents = lineTotalCents,
                                onQuickAddCents = { cents ->
                                    rawPriceInput = String.format(Locale.US, "%.2f", (unitPriceCents + cents) / 100.0)
                                    replacePriceOnNextDigit = true
                                    errorMsg = null
                                },
                                onKeyPress = { key ->
                                    val (nextRaw, nextReplace) = applyDollarKeypadInput(rawPriceInput, key, replacePriceOnNextDigit)
                                    rawPriceInput = nextRaw
                                    replacePriceOnNextDigit = nextReplace
                                    errorMsg = null
                                },
                                compactMode = true
                            )
                            CustomItemDetailsFields(
                                description = description,
                                onDescriptionChange = { description = it; errorMsg = null },
                                quantity = quantity,
                                onQuantityChange = { quantity = it.coerceIn(1, 99) },
                                selectedTax = selectedTax,
                                onTaxSelected = { selectedTax = it; errorMsg = null },
                                notes = notes,
                                onNotesChange = { notes = it },
                                needsManagerPin = needsManagerPin,
                                pinConfigured = config.pinConfigured,
                                maxCashierCents = config.maxCashierUnitPriceCents,
                                managerPin = managerPin,
                                onManagerPinChange = { managerPin = it; errorMsg = null }
                            )
                        }
                    }
                }

                // Error Bar + Bottom Confirm Action
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiLightGray)
                        .border(1.dp, BigiBorder)
                        .padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.sm)
                ) {
                    if (!errorMsg.isNullOrBlank()) {
                        Text(
                            text = errorMsg!!,
                            color = BigiRed,
                            fontWeight = FontWeight.Bold,
                            fontSize = 12.sp,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.padding(bottom = BigiSpacing.xs)
                        )
                    }
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        OutlinedButton(
                            onClick = onDismiss,
                            border = BorderStroke(1.dp, BigiBorderDark),
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            modifier = Modifier
                                .weight(0.7f)
                                .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                        ) {
                            Text("Cancel", fontWeight = FontWeight.Bold, color = BigiTextPrimary)
                        }
                        Button(
                            onClick = {
                                if (needsManagerPin && !config.pinConfigured) {
                                    errorMsg = "Manager PIN is not configured in staging POS settings."
                                    return@Button
                                }
                                if (needsManagerPin && managerPin.isBlank()) {
                                    errorMsg = "Enter Manager PIN to authorize this custom item."
                                    return@Button
                                }
                                errorMsg = null
                                onSubmit(
                                    description,
                                    unitPriceCents,
                                    quantity,
                                    selectedTax,
                                    notes,
                                    managerPin
                                ) { err -> errorMsg = err }
                            },
                            enabled = !isLoading && description.isNotBlank() && unitPriceCents > 0L,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = BigiAccessibleOrange,
                                contentColor = Color.White,
                                disabledContainerColor = BigiDisabledBg,
                                disabledContentColor = BigiDisabledText
                            ),
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            modifier = Modifier
                                .weight(1.4f)
                                .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                        ) {
                            Text(
                                text = if (isLoading) "Authorizing..." else "Add Custom Item • $${"%.2f".format(lineTotalCents / 100.0)}",
                                fontWeight = FontWeight.Black,
                                fontSize = 13.5.sp,
                                maxLines = 1,
                                softWrap = false
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun CustomItemDetailsFields(
    description: String,
    onDescriptionChange: (String) -> Unit,
    quantity: Int,
    onQuantityChange: (Int) -> Unit,
    selectedTax: TaxClassification,
    onTaxSelected: (TaxClassification) -> Unit,
    notes: String,
    onNotesChange: (String) -> Unit,
    needsManagerPin: Boolean,
    pinConfigured: Boolean,
    maxCashierCents: Long,
    managerPin: String,
    onManagerPinChange: (String) -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(BigiSpacing.sm)) {
        Text("Item Description", fontWeight = FontWeight.Bold, fontSize = 12.sp, color = BigiTextSecondary)
        FlatTextBox(
            value = description,
            onValueChange = { if (it.length <= 80) onDescriptionChange(it) },
            placeholder = "e.g., Extra Catering Tray, Grill Packaging Fee"
        )

        Row(
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.fillMaxWidth()
        ) {
            Text("Quantity", fontWeight = FontWeight.Bold, fontSize = 12.sp, color = BigiTextSecondary)
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                    .background(BigiLightGray)
                    .border(1.dp, BigiBorder, RoundedCornerShape(BigiSizes.RadiusSm))
            ) {
                IconButton(onClick = { onQuantityChange(quantity - 1) }, modifier = Modifier.size(44.dp)) {
                    Icon(Icons.Default.Remove, contentDescription = "Decrease", tint = BigiTextPrimary)
                }
                Text(
                    text = "$quantity",
                    fontWeight = FontWeight.Black,
                    fontSize = 15.sp,
                    color = BigiTextPrimary,
                    modifier = Modifier.padding(horizontal = BigiSpacing.md)
                )
                IconButton(onClick = { onQuantityChange(quantity + 1) }, modifier = Modifier.size(44.dp)) {
                    Icon(Icons.Default.Add, contentDescription = "Increase", tint = BigiTextPrimary)
                }
            }
        }

        Text("Tax Classification", fontWeight = FontWeight.Bold, fontSize = 12.sp, color = BigiTextSecondary)
        TaxClassification.entries.forEach { tc ->
            val selected = tc == selectedTax
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .fillMaxWidth()
                    .defaultMinSize(minHeight = 42.dp)
                    .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                    .background(if (selected) BigiAccessibleOrange else BigiSurface)
                    .border(
                        width = if (selected) 1.5.dp else 1.dp,
                        color = if (selected) BigiAccessibleOrange else BigiBorder,
                        shape = RoundedCornerShape(BigiSizes.RadiusSm)
                    )
                    .clickable { onTaxSelected(tc) }
                    .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
            ) {
                Text(
                    text = tc.label,
                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                    fontSize = 12.5.sp,
                    color = if (selected) Color.White else BigiTextPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }

        Text("Optional Kitchen / Order Note", fontWeight = FontWeight.Bold, fontSize = 12.sp, color = BigiTextSecondary)
        FlatTextBox(
            value = notes,
            onValueChange = { if (it.length <= 150) onNotesChange(it) },
            placeholder = "Optional note (e.g., extra sumac)"
        )

        if (needsManagerPin) {
            Column(
                verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                    .background(BigiSurface)
                    .border(1.5.dp, BigiAccessibleOrange, RoundedCornerShape(BigiSizes.RadiusSm))
                    .padding(BigiSpacing.sm)
            ) {
                Text(
                    text = if (!pinConfigured) {
                        "Manager PIN not configured on staging settings. Set PIN in Firestore first."
                    } else if (!selectedTax.taxable) {
                        "Manager Approval Required (Tax-Exempt Classification)"
                    } else {
                        "Manager Approval Required (Over $${String.format(Locale.US, "%.2f", maxCashierCents / 100.0)})"
                    },
                    fontWeight = FontWeight.Bold,
                    fontSize = 11.5.sp,
                    color = if (pinConfigured) BigiAccessibleOrange else BigiRed
                )
                OutlinedTextField(
                    value = managerPin,
                    onValueChange = { if (it.length <= 12) onManagerPinChange(it) },
                    label = { Text("Enter Manager PIN") },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    modifier = Modifier.fillMaxWidth()
                )
            }
        }
    }
}

@Composable
private fun CustomPriceKeypadSection(
    rawPriceInput: String,
    unitPriceCents: Long,
    lineTotalCents: Long,
    onQuickAddCents: (Long) -> Unit,
    onKeyPress: (String) -> Unit,
    compactMode: Boolean = false,
    modifier: Modifier = Modifier
) {
    Column(
        verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
        modifier = modifier.fillMaxWidth()
    ) {
        Row(
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                .background(BigiLightGray)
                .border(1.dp, BigiBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                .padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.sm)
        ) {
            Column {
                Text("UNIT PRICE", fontWeight = FontWeight.Bold, fontSize = 11.sp, color = BigiTextSecondary)
                Text(
                    text = if (rawPriceInput.isBlank()) "$0.00" else "$$rawPriceInput",
                    fontWeight = FontWeight.Black,
                    fontSize = 22.sp,
                    color = BigiAccessibleOrange,
                    maxLines = 1,
                    softWrap = false
                )
            }
            Column(horizontalAlignment = Alignment.End) {
                Text("LINE TOTAL", fontWeight = FontWeight.Bold, fontSize = 11.sp, color = BigiTextSecondary)
                Text(
                    text = "$${"%.2f".format(lineTotalCents / 100.0)}",
                    fontWeight = FontWeight.Black,
                    fontSize = 18.sp,
                    color = BigiTextPrimary,
                    maxLines = 1,
                    softWrap = false
                )
            }
        }

        Row(
            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
            modifier = Modifier.fillMaxWidth()
        ) {
            listOf(100L to "$1", 500L to "$5", 1000L to "$10", 2500L to "$25").forEach { (cents, label) ->
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .weight(1f)
                        .defaultMinSize(minHeight = 38.dp)
                        .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                        .background(BigiSurface)
                        .border(1.dp, BigiBorderDark, RoundedCornerShape(BigiSizes.RadiusSm))
                        .clickable { onQuickAddCents(cents) }
                ) {
                    Text(
                        text = "+$label",
                        fontWeight = FontWeight.Bold,
                        fontSize = 12.sp,
                        color = BigiTextPrimary,
                        maxLines = 1,
                        softWrap = false
                    )
                }
            }
        }

        val rows = listOf(
            listOf("1", "2", "3", "DEL"),
            listOf("4", "5", "6", "CLR"),
            listOf("7", "8", "9", "."),
            listOf("0", "00")
        )
        Column(
            verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
            modifier = if (compactMode) Modifier.fillMaxWidth() else Modifier.weight(1f).fillMaxWidth()
        ) {
            rows.forEach { keys ->
                Row(
                    horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                    modifier = if (compactMode) Modifier.fillMaxWidth().height(46.dp) else Modifier.weight(1f).fillMaxWidth()
                ) {
                    keys.forEach { k ->
                        val weight = if (keys.size == 2 && k == "0") 2f else if (keys.size == 2 && k == "00") 2f else 1f
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier
                                .weight(weight)
                                .fillMaxHeight()
                                .defaultMinSize(minHeight = 40.dp)
                                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                .background(BigiSurface)
                                .border(1.dp, BigiBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                                .clickable { onKeyPress(k) }
                        ) {
                            when (k) {
                                "DEL" -> Icon(Icons.AutoMirrored.Filled.Backspace, contentDescription = "Backspace", tint = BigiTextPrimary, modifier = Modifier.size(18.dp))
                                "CLR" -> Text("Clear", fontWeight = FontWeight.Bold, fontSize = 12.sp, color = BigiRed)
                                else -> Text(k, fontWeight = FontWeight.Black, fontSize = 16.sp, color = BigiTextPrimary)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun FlatTextBox(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String
) {
    Box(
        contentAlignment = Alignment.CenterStart,
        modifier = Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 44.dp)
            .clip(RoundedCornerShape(BigiSizes.RadiusSm))
            .background(BigiLightGray)
            .border(1.dp, BigiBorder, RoundedCornerShape(BigiSizes.RadiusSm))
            .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
    ) {
        if (value.isEmpty()) {
            Text(placeholder, fontSize = 12.5.sp, color = BigiTextSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            singleLine = true,
            cursorBrush = SolidColor(BigiOrange),
            textStyle = TextStyle(fontSize = 13.5.sp, fontWeight = FontWeight.Medium, color = BigiTextPrimary),
            modifier = Modifier.fillMaxWidth()
        )
    }
}

internal fun applyDollarKeypadInput(
    current: String,
    key: String,
    replaceOnNextDigit: Boolean
): Pair<String, Boolean> {
    if (key == "CLR") return "" to false
    if (key == "DEL") {
        val next = if (replaceOnNextDigit) "" else current.dropLast(1)
        return next to false
    }
    val base = if (replaceOnNextDigit) "" else current
    return appendDollarKeypadKey(base, key) to false
}

internal fun appendDollarKeypadKey(current: String, key: String): String {
    return when (key) {
        "DEL" -> current.dropLast(1)
        "CLR" -> ""
        "." -> {
            if (current.contains(".")) current
            else if (current.isEmpty()) "0." else "$current."
        }
        "00" -> {
            if (current.contains(".")) {
                val dec = current.substringAfter(".")
                val add = (2 - dec.length).coerceAtLeast(0)
                if (add == 0) current else current + "0".repeat(add)
            } else if (current.isEmpty() || current == "0") {
                "0"
            } else if (current.length <= 3) {
                current + "00"
            } else current
        }
        else -> {
            if (current.contains(".")) {
                val dec = current.substringAfter(".")
                if (dec.length >= 2) current else current + key
            } else {
                val base = if (current == "0") "" else current
                if (base.length >= 4) current else base + key
            }
        }
    }
}
