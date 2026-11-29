package com.bigiawasaana.pos.customer.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Backspace
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Contactless
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.bigiawasaana.pos.customer.model.*
import com.bigiawasaana.pos.customer.theme.*
import com.bigiawasaana.pos.design.BigiSizes
import com.bigiawasaana.pos.design.BigiSpacing
import java.util.Locale

/**
 * BIGI AWASAANA CUSTOMER TERMINAL UX V3 — DEDICATED TIP SELECTION SCREEN
 * Exact visual order: 20%, 15%, 10%, Custom Tip, No Tip (with pre-tax dollar values underneath).
 * Starts at TIP_NOT_SELECTED with Pay disabled until an explicit customer selection is made.
 */
@Composable
fun DedicatedTipScreen(
    session: CheckoutSession,
    customTipWarning: String? = null,
    onSelectTip: (TipOption, String) -> Unit,
    onBack: () -> Unit,
    onPay: () -> Unit
) {
    val splitActive = session.paymentLedger?.activeSplitTender
    val ledger = session.paymentLedger
    val focusManager = LocalFocusManager.current

    var showCustomKeypad by remember(session.sessionId, splitActive?.tenderId) {
        mutableStateOf(false)
    }
    var customTipText by remember(session.sessionId, splitActive?.tenderId) {
        mutableStateOf(session.customTipInput)
    }
    LaunchedEffect(session.customTipInput) {
        if (session.selectedTipOption == TipOption.CUSTOM) {
            customTipText = session.customTipInput
        }
    }

    val tipBasisDollars = if (splitActive != null) {
        splitActive.allocatedPreTaxBasisCents / 100.0
    } else {
        session.financials.discountedSubtotal
    }
    val hasExplicitSelection = session.selectedTipOption != TipOption.NOT_SELECTED
    val tipDollars = (splitActive?.tipCents ?: session.calculatedTipCents) / 100.0
    val grandTotalDollars = if (splitActive != null) {
        splitActive.totalToTapCents / 100.0
    } else {
        session.calculatedGrandTotalCents / 100.0
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(ColorWhite)
            .padding(horizontal = BigiSpacing.lg, vertical = BigiSpacing.md),
        verticalArrangement = Arrangement.spacedBy(BigiSpacing.md)
    ) {
        // Top Header: Back Button + Headline + Order / Split Badge
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier.fillMaxWidth()
        ) {
            OutlinedButton(
                onClick = {
                    focusManager.clearFocus()
                    onBack()
                },
                border = BorderStroke(1.5.dp, ColorCharcoal),
                shape = RoundedCornerShape(BigiSizes.RadiusSm),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = ColorCharcoal),
                contentPadding = PaddingValues(horizontal = BigiSpacing.md, vertical = 0.dp),
                modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
            ) {
                Icon(
                    imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                    contentDescription = "Back",
                    modifier = Modifier.size(18.dp)
                )
                Spacer(modifier = Modifier.width(BigiSpacing.xs))
                Text("Back", fontSize = 14.sp, fontWeight = FontWeight.Bold)
            }

            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text(
                    text = "Choose a Tip",
                    color = ColorCharcoal,
                    fontSize = 24.sp,
                    fontWeight = FontWeight.Black
                )
                if (splitActive != null && ledger != null) {
                    Text(
                        text = "Split Card #${splitActive.sequence} • Paying \$${String.format(Locale.US, "%.2f", splitActive.principalAmountCents / 100.0)}",
                        color = ColorOrangeAccessible,
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.Bold
                    )
                }
            }

            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                    .background(ColorLightGray)
                    .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                    .padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.xs)
            ) {
                Text(
                    text = if (splitActive != null) {
                        "Portion \$${String.format(Locale.US, "%.2f", splitActive.principalAmountCents / 100.0)}"
                    } else {
                        "Order \$${String.format(Locale.US, "%.2f", session.financials.discountedSubtotal + session.financials.salesTax)}"
                    },
                    color = ColorCharcoal,
                    fontSize = 13.5.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    softWrap = false
                )
            }
        }

        // Single Top Horizontal Row in exact requested order: 20%, 15%, 10%, Custom Tip, No Tip
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm)
        ) {
            TipOptionCard(
                label = "20%",
                subLabel = "\$${String.format(Locale.US, "%.2f", tipBasisDollars * 0.20)}",
                isSelected = session.selectedTipOption == TipOption.TIP_20,
                onClick = {
                    showCustomKeypad = false
                    onSelectTip(TipOption.TIP_20, "")
                },
                modifier = Modifier.weight(1f)
            )
            TipOptionCard(
                label = "15%",
                subLabel = "\$${String.format(Locale.US, "%.2f", tipBasisDollars * 0.15)}",
                isSelected = session.selectedTipOption == TipOption.TIP_15,
                onClick = {
                    showCustomKeypad = false
                    onSelectTip(TipOption.TIP_15, "")
                },
                modifier = Modifier.weight(1f)
            )
            TipOptionCard(
                label = "10%",
                subLabel = "\$${String.format(Locale.US, "%.2f", tipBasisDollars * 0.10)}",
                isSelected = session.selectedTipOption == TipOption.TIP_10,
                onClick = {
                    showCustomKeypad = false
                    onSelectTip(TipOption.TIP_10, "")
                },
                modifier = Modifier.weight(1f)
            )
            TipOptionCard(
                label = "Custom Tip",
                subLabel = if (session.selectedTipOption == TipOption.CUSTOM) {
                    "\$${String.format(Locale.US, "%.2f", tipDollars)}"
                } else "Enter \$",
                isSelected = session.selectedTipOption == TipOption.CUSTOM,
                onClick = {
                    showCustomKeypad = true
                    onSelectTip(TipOption.CUSTOM, customTipText)
                },
                modifier = Modifier.weight(1f)
            )
            TipOptionCard(
                label = "No Tip",
                subLabel = "\$0.00",
                isSelected = session.selectedTipOption == TipOption.NO_TIP,
                onClick = {
                    showCustomKeypad = false
                    customTipText = ""
                    onSelectTip(TipOption.NO_TIP, "")
                },
                modifier = Modifier.weight(1f)
            )
        }

        // Body Row: Left Summary & Pay CTA, Right Optional In-App Custom Keypad (never covers Pay/No Tip/Back)
        Row(
            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.md),
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
        ) {
            // Left Column: Financial Breakdown + Single Explicit Pay Button
            Column(
                verticalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier
                    .weight(if (showCustomKeypad) 0.9f else 1f)
                    .fillMaxHeight()
            ) {
                Column(
                    verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                        .background(ColorLightGray)
                        .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                        .padding(BigiSpacing.md)
                ) {
                    if (splitActive != null) {
                        SummaryLineRow(
                            label = "Amount to Pay Now",
                            value = "\$${String.format(Locale.US, "%.2f", splitActive.principalAmountCents / 100.0)}"
                        )
                        if (ledger != null) {
                            val remAfter = maxOf(0L, ledger.remainingBalanceCents - splitActive.amountCents)
                            SummaryLineRow(
                                label = "Remaining Order Balance After Card",
                                value = "\$${String.format(Locale.US, "%.2f", remAfter / 100.0)}"
                            )
                        }
                    } else {
                        SummaryLineRow(
                            label = "Subtotal",
                            value = "\$${String.format(Locale.US, "%.2f", session.financials.discountedSubtotal)}"
                        )
                        SummaryLineRow(
                            label = "Sales Tax (10.25%)",
                            value = "\$${String.format(Locale.US, "%.2f", session.financials.salesTax)}"
                        )
                    }

                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = "Tip",
                            color = ColorTextMuted,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            text = if (!hasExplicitSelection) {
                                "Select a tip above"
                            } else {
                                "\$${String.format(Locale.US, "%.2f", tipDollars)}"
                            },
                            color = if (!hasExplicitSelection) ColorOrangeAccessible else if (tipDollars > 0.0) ColorSuccess else ColorCharcoal,
                            fontSize = 15.sp,
                            fontWeight = FontWeight.Black,
                            maxLines = 1,
                            softWrap = false
                        )
                    }

                    HorizontalDivider(color = ColorSurfaceBorder)

                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = if (splitActive != null) "Total to Tap" else "Total Due",
                            color = ColorCharcoal,
                            fontSize = 18.sp,
                            fontWeight = FontWeight.Black
                        )
                        Text(
                            text = "\$${String.format(Locale.US, "%.2f", grandTotalDollars)}",
                            color = ColorCharcoal,
                            fontSize = 26.sp,
                            fontWeight = FontWeight.Black,
                            maxLines = 1,
                            softWrap = false
                        )
                    }
                }

                // Single Dedicated Pay CTA (STRICTLY DISABLED while TIP_NOT_SELECTED)
                Button(
                    onClick = {
                        focusManager.clearFocus()
                        onPay()
                    },
                    enabled = hasExplicitSelection,
                    shape = RoundedCornerShape(BigiSizes.RadiusSm),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = ColorOrangeAccessible,
                        contentColor = ColorWhite,
                        disabledContainerColor = ColorSurfaceBorder,
                        disabledContentColor = ColorTextMuted
                    ),
                    modifier = Modifier
                        .fillMaxWidth()
                        .defaultMinSize(minHeight = BigiSizes.ActionButtonHeight)
                ) {
                    Icon(Icons.Default.Contactless, contentDescription = null, modifier = Modifier.size(22.dp))
                    Spacer(modifier = Modifier.width(BigiSpacing.sm))
                    Text(
                        text = if (!hasExplicitSelection) {
                            "Select Tip to Continue"
                        } else {
                            "Pay \$${String.format(Locale.US, "%.2f", grandTotalDollars)}"
                        },
                        fontSize = 18.sp,
                        fontWeight = FontWeight.Black,
                        maxLines = 1,
                        softWrap = false
                    )
                }
            }

            // Right Column: Native Custom Tip Keypad (ONLY visible when Custom Tip chosen; Done saves tip without auto-paying)
            if (showCustomKeypad) {
                Box(
                    modifier = Modifier
                        .weight(1.1f)
                        .fillMaxHeight()
                        .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                        .background(ColorLightGray)
                        .border(1.5.dp, ColorCharcoal, RoundedCornerShape(BigiSizes.RadiusSm))
                        .padding(BigiSpacing.sm)
                ) {
                    DedicatedCustomTipKeypad(
                        tipInputText = customTipText,
                        tipAmount = tipDollars,
                        warningMessage = customTipWarning,
                        onDigitOrDot = { ch ->
                            val next = customTipText + ch
                            val parsed = CustomTipValidator.sanitizeInput(next)
                            customTipText = parsed.sanitizedText
                            onSelectTip(TipOption.CUSTOM, parsed.sanitizedText)
                        },
                        onBackspace = {
                            val next = customTipText.dropLast(1)
                            val parsed = CustomTipValidator.sanitizeInput(next)
                            customTipText = parsed.sanitizedText
                            onSelectTip(TipOption.CUSTOM, parsed.sanitizedText)
                        },
                        onClear = {
                            customTipText = ""
                            onSelectTip(TipOption.CUSTOM, "")
                        },
                        onDone = {
                            val parsed = CustomTipValidator.sanitizeInput(customTipText)
                            customTipText = parsed.sanitizedText
                            onSelectTip(TipOption.CUSTOM, parsed.sanitizedText)
                            showCustomKeypad = false
                        }
                    )
                }
            }
        }
    }
}

@Composable
private fun SummaryLineRow(label: String, value: String) {
    Row(
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier.fillMaxWidth()
    ) {
        Text(
            text = label,
            color = ColorTextMuted,
            fontSize = 13.sp,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f)
        )
        Text(
            text = value,
            color = ColorCharcoal,
            fontSize = 14.sp,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
            softWrap = false
        )
    }
}

@Composable
private fun TipOptionCard(
    label: String,
    subLabel: String,
    isSelected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .defaultMinSize(minHeight = 68.dp)
            .clip(RoundedCornerShape(BigiSizes.RadiusSm))
            .background(if (isSelected) ColorOrangeAccessible else ColorWhite)
            .border(
                width = if (isSelected) 2.dp else 1.5.dp,
                color = if (isSelected) ColorOrangeAccessible else ColorSurfaceBorder,
                shape = RoundedCornerShape(BigiSizes.RadiusSm)
            )
            .clickable(onClick = onClick)
            .padding(horizontal = BigiSpacing.xs, vertical = BigiSpacing.xs)
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (isSelected) {
                    Icon(
                        imageVector = Icons.Default.Check,
                        contentDescription = null,
                        tint = ColorWhite,
                        modifier = Modifier.size(15.dp)
                    )
                    Spacer(modifier = Modifier.width(4.dp))
                }
                Text(
                    text = label,
                    color = if (isSelected) ColorWhite else ColorCharcoal,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Black,
                    textAlign = TextAlign.Center,
                    maxLines = 1,
                    softWrap = false
                )
            }
            Spacer(modifier = Modifier.height(2.dp))
            Text(
                text = subLabel,
                color = if (isSelected) ColorWhite else ColorTextMuted,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
                softWrap = false
            )
        }
    }
}

@Composable
private fun DedicatedCustomTipKeypad(
    tipInputText: String,
    tipAmount: Double,
    warningMessage: String?,
    onDigitOrDot: (String) -> Unit,
    onBackspace: () -> Unit,
    onClear: () -> Unit,
    onDone: () -> Unit
) {
    Column(
        verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
        modifier = Modifier.fillMaxSize()
    ) {
        Row(
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                .background(ColorWhite)
                .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                .padding(horizontal = BigiSpacing.md, vertical = 6.dp)
        ) {
            Text("Custom Tip", color = ColorTextMuted, fontSize = 12.sp, fontWeight = FontWeight.Bold)
            Text(
                text = if (tipInputText.isBlank()) "\$0.00" else "\$$tipInputText (\$${String.format(Locale.US, "%.2f", tipAmount)})",
                color = ColorOrangeAccessible,
                fontSize = 18.sp,
                fontWeight = FontWeight.Black,
                maxLines = 1,
                softWrap = false
            )
        }

        if (!warningMessage.isNullOrBlank()) {
            Text(
                text = warningMessage,
                color = ColorDestructive,
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 1
            )
        }

        val keypadRows = listOf(
            listOf("1", "2", "3", "DEL"),
            listOf("4", "5", "6", "CLR"),
            listOf("7", "8", "9", "."),
            listOf("0", "00", "DONE")
        )
        Column(
            verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
            modifier = Modifier.weight(1f).fillMaxWidth()
        ) {
            keypadRows.forEach { rowKeys ->
                Row(
                    horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                    modifier = Modifier.weight(1f).fillMaxWidth()
                ) {
                    rowKeys.forEach { key ->
                        val weight = if (key == "DONE") 2f else 1f
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier
                                .weight(weight)
                                .fillMaxHeight()
                                .defaultMinSize(minHeight = 36.dp)
                                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                .background(if (key == "DONE") ColorCharcoal else ColorWhite)
                                .border(1.dp, if (key == "DONE") ColorCharcoal else ColorSurfaceBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                                .clickable {
                                    when (key) {
                                        "DEL" -> onBackspace()
                                        "CLR" -> onClear()
                                        "DONE" -> onDone()
                                        else -> onDigitOrDot(key)
                                    }
                                }
                        ) {
                            when (key) {
                                "DEL" -> Icon(
                                    imageVector = Icons.AutoMirrored.Filled.Backspace,
                                    contentDescription = "Delete",
                                    tint = ColorCharcoal,
                                    modifier = Modifier.size(18.dp)
                                )
                                "DONE" -> Text(
                                    text = "Done",
                                    color = ColorWhite,
                                    fontSize = 13.5.sp,
                                    fontWeight = FontWeight.Bold
                                )
                                "CLR" -> Text(
                                    text = "Clear",
                                    color = ColorDestructive,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Bold
                                )
                                else -> Text(
                                    text = key,
                                    color = ColorCharcoal,
                                    fontSize = 16.sp,
                                    fontWeight = FontWeight.Black
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
