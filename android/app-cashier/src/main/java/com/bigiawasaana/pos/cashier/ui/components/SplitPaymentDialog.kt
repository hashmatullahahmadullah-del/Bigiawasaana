package com.bigiawasaana.pos.cashier.ui.components

import android.content.res.Configuration
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Backspace
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Payments
import androidx.compose.material.icons.filled.Smartphone
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.bigiawasaana.pos.cashier.data.model.*
import com.bigiawasaana.pos.cashier.ui.theme.*
import com.bigiawasaana.pos.design.BigiSizes
import com.bigiawasaana.pos.design.BigiSpacing
import java.util.Locale
import kotlin.math.roundToLong

@Composable
fun SplitPaymentDialog(
    ledger: PaymentLedgerState,
    paymentState: PaymentState,
    isChargingOnPixel: Boolean,
    isPixelConnected: Boolean,
    isNetworkLoading: Boolean,
    lastPaymentError: String?,
    onTipModeSelected: (String) -> Unit,
    onCreateEqualPlan: (Int) -> Unit,
    onRecordCashSplit: (amountCents: Long, cashReceivedCents: Long, shareIndex: Int?) -> Unit,
    onChargeCardSplit: (amountCents: Long, shareIndex: Int?) -> Unit,
    onCheckPaymentStatus: () -> Unit,
    onCancelSplitCardPrompt: () -> Unit,
    onOpenVoidPinModal: () -> Unit,
    onDismiss: () -> Unit
) {
    val remainingCents = ledger.remainingBalanceCents.coerceAtLeast(0L)
    val orderTotalWithTipsCents = ledger.baseTotalCents + ledger.totalTipCents
    val cashCollectedCents = ledger.collectedCashCents
    val authorizedNotCapturedCents = ledger.authorizedCardPrincipalCents + ledger.authorizedCardTipCents
    val capturedCardCents = ledger.capturedCardPrincipalCents + ledger.capturedTipCents
    val activeTenders = ledger.tenders.filter { it.status != "CANCELED" || it.errorMessage.isNotBlank() }

    var rawAmountInput by remember(remainingCents) {
        mutableStateOf(String.format(Locale.US, "%.2f", remainingCents / 100.0))
    }
    var replaceAmountOnNextDigit by remember(remainingCents) { mutableStateOf(true) }
    var selectedShareIndex by remember { mutableStateOf<Int?>(null) }
    var splitMode by remember { mutableStateOf(if (ledger.equalSplitPlan != null) "EQUAL" else "REMAINING") }
    var showEqualPanel by remember { mutableStateOf(ledger.equalSplitPlan != null) }
    var selectedEqualCount by remember(ledger.equalSplitPlan?.splitCount) {
        mutableStateOf((ledger.equalSplitPlan?.splitCount ?: 2).coerceIn(2, 12))
    }

    // Inline Cash Split Confirmation mode (allocated portion vs physical bills received + change due)
    var cashStepActive by remember { mutableStateOf(false) }
    var rawCashReceivedInput by remember { mutableStateOf("") }
    var replaceCashOnNextDigit by remember { mutableStateOf(true) }

    val parsedAmountCents = remember(rawAmountInput) {
        val cleaned = rawAmountInput.trim()
        if (cleaned.isEmpty() || cleaned == ".") 0L
        else ((cleaned.toDoubleOrNull() ?: 0.0) * 100.0).roundToLong().coerceAtLeast(0L)
    }
    val parsedCashReceivedCents = remember(rawCashReceivedInput) {
        val cleaned = rawCashReceivedInput.trim()
        if (cleaned.isEmpty() || cleaned == ".") 0L
        else ((cleaned.toDoubleOrNull() ?: 0.0) * 100.0).roundToLong().coerceAtLeast(0L)
    }

    val isAmountValid = SplitMathEngine.isValidSplitPaymentAmount(parsedAmountCents, remainingCents)
    val isCashReceivedValid = parsedCashReceivedCents >= parsedAmountCents && parsedAmountCents > 0L
    val cashChangeCents = if (isCashReceivedValid) (parsedCashReceivedCents - parsedAmountCents) else 0L

    val activePixelCardPending = ledger.activeSplitTender != null ||
        paymentState == PaymentState.PAYMENT_PROCESSING

    val isLandscape = LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(
            color = BigiSurface,
            shape = RoundedCornerShape(BigiSizes.RadiusMd),
            modifier = Modifier
                .fillMaxWidth(0.96f)
                .widthIn(max = if (isLandscape) 960.dp else 480.dp)
                .fillMaxHeight(0.94f)
                .border(1.dp, BigiBorderDark, RoundedCornerShape(BigiSizes.RadiusMd))
        ) {
            Column(modifier = Modifier.fillMaxSize()) {
                // HEADER
                Row(
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiLightGray)
                        .border(1.dp, BigiBorder)
                        .padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.xs)
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = if (cashStepActive) "Split Cash Collection" else "Split Payment & Tenders",
                            fontWeight = FontWeight.Black,
                            fontSize = 16.sp,
                            color = BigiTextPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = if (ledger.tipMode == "ORDER_FROZEN") {
                                "Order Total $${"%.2f".format(orderTotalWithTipsCents / 100.0)} (Whole-Order Tip Locked)"
                            } else {
                                "Food+Tax $${"%.2f".format(ledger.baseTotalCents / 100.0)} • Tip Per Card"
                            },
                            fontSize = 11.5.sp,
                            color = BigiTextSecondary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }

                    Row(
                        horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        if (ledger.hasCompletedOrAuthorizedTenders) {
                            OutlinedButton(
                                onClick = onOpenVoidPinModal,
                                border = BorderStroke(1.dp, BigiRed),
                                colors = ButtonDefaults.outlinedButtonColors(contentColor = BigiRed),
                                shape = RoundedCornerShape(BigiSizes.RadiusSm),
                                contentPadding = PaddingValues(horizontal = BigiSpacing.sm, vertical = 0.dp),
                                modifier = Modifier.defaultMinSize(minHeight = 40.dp)
                            ) {
                                Text("Void / Refund", fontSize = 11.5.sp, fontWeight = FontWeight.Bold, maxLines = 1, softWrap = false)
                            }
                        }

                        IconButton(onClick = onDismiss, modifier = Modifier.size(BigiSizes.TouchTargetMin)) {
                            Icon(Icons.Default.Close, contentDescription = "Close", tint = BigiTextPrimary)
                        }
                    }
                }

                // BALANCE SUMMARY STRIP (Prominent Total, Cash Collected, Card Authorized, Remaining)
                Row(
                    horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(BigiSurface)
                        .border(1.dp, BigiBorder)
                        .padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.xs)
                ) {
                    LedgerMetricCell(
                        label = "Order Total",
                        amountCents = orderTotalWithTipsCents,
                        valueColor = BigiTextPrimary,
                        modifier = Modifier.weight(1f)
                    )
                    LedgerMetricCell(
                        label = "Collected",
                        amountCents = cashCollectedCents + capturedCardCents,
                        valueColor = BigiGreen,
                        modifier = Modifier.weight(1f)
                    )
                    LedgerMetricCell(
                        label = "Authorized",
                        amountCents = authorizedNotCapturedCents,
                        valueColor = BigiInfo,
                        modifier = Modifier.weight(1f)
                    )
                    LedgerMetricCell(
                        label = "Remaining",
                        amountCents = remainingCents,
                        valueColor = if (remainingCents > 0L) BigiAccessibleOrange else BigiGreen,
                        modifier = Modifier.weight(1f)
                    )
                }

                // ACTIVE CARD IN-FLIGHT OR ERROR BANNER
                if (activePixelCardPending) {
                    val activeTender = ledger.activeSplitTender
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(BigiSurface)
                            .border(1.5.dp, BigiAccessibleOrange)
                            .padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.xs)
                    ) {
                        Text(
                            text = if (activeTender != null) {
                                "Pixel 8a Card #${activeTender.sequence} active: $${String.format(Locale.US, "%.2f", activeTender.totalToTapCents / 100.0)}"
                            } else {
                                "Customer card payment active on Pixel 8a..."
                            },
                            fontWeight = FontWeight.Bold,
                            fontSize = 12.sp,
                            color = BigiAccessibleOrange,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f)
                        )
                        OutlinedButton(
                            onClick = onCancelSplitCardPrompt,
                            enabled = !isNetworkLoading,
                            border = BorderStroke(1.dp, BigiRed),
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            contentPadding = PaddingValues(horizontal = BigiSpacing.sm, vertical = 0.dp),
                            modifier = Modifier.defaultMinSize(minHeight = 36.dp)
                        ) {
                            Text("Cancel Prompt", fontSize = 11.5.sp, fontWeight = FontWeight.Bold, color = BigiRed, maxLines = 1, softWrap = false)
                        }
                        OutlinedButton(
                            onClick = onCheckPaymentStatus,
                            enabled = !isNetworkLoading,
                            border = BorderStroke(1.dp, BigiBorderDark),
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            contentPadding = PaddingValues(horizontal = BigiSpacing.sm, vertical = 0.dp),
                            modifier = Modifier.defaultMinSize(minHeight = 36.dp)
                        ) {
                            Text("Check Payment", fontSize = 11.5.sp, fontWeight = FontWeight.Bold, color = BigiTextPrimary, maxLines = 1, softWrap = false)
                        }
                    }
                } else if (!lastPaymentError.isNullOrBlank()) {
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(BigiSurface)
                            .border(1.5.dp, BigiRed)
                            .padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.xs)
                    ) {
                        Text(
                            text = lastPaymentError,
                            fontWeight = FontWeight.Bold,
                            fontSize = 11.5.sp,
                            color = BigiRed,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f)
                        )
                        OutlinedButton(
                            onClick = onCheckPaymentStatus,
                            border = BorderStroke(1.dp, BigiAccessibleOrange),
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            contentPadding = PaddingValues(horizontal = BigiSpacing.sm, vertical = 0.dp),
                            modifier = Modifier.defaultMinSize(minHeight = 36.dp)
                        ) {
                            Text("Verify", fontSize = 11.5.sp, fontWeight = FontWeight.Bold, color = BigiAccessibleOrange)
                        }
                    }
                }

                // MAIN BODY
                if (cashStepActive) {
                    // CASH COLLECTION SUB-VIEW (ALLOCATED vs CASH RECEIVED vs CHANGE DUE)
                    SplitCashCollectionBody(
                        allocatedCents = parsedAmountCents,
                        rawReceivedInput = rawCashReceivedInput,
                        cashReceivedCents = parsedCashReceivedCents,
                        changeDueCents = cashChangeCents,
                        isSufficient = isCashReceivedValid,
                        isLoading = isNetworkLoading,
                        isLandscape = isLandscape,
                        replaceOnNextDigit = replaceCashOnNextDigit,
                        onRawReceivedChanged = { raw, replaceNext ->
                            rawCashReceivedInput = raw
                            replaceCashOnNextDigit = replaceNext
                        },
                        onBack = { cashStepActive = false },
                        onConfirmCash = {
                            cashStepActive = false
                            onRecordCashSplit(parsedAmountCents, parsedCashReceivedCents, selectedShareIndex)
                            selectedShareIndex = null
                        },
                        modifier = Modifier.weight(1f)
                    )
                } else if (isLandscape) {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(BigiSpacing.md),
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxWidth()
                            .padding(BigiSpacing.md)
                    ) {
                        // LEFT COLUMN: Tip Mode + Equal Split + Tender History
                        Column(
                            verticalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                            modifier = Modifier
                                .weight(1.05f)
                                .fillMaxHeight()
                        ) {
                            TipModeAndEqualToggleRow(
                                tipMode = ledger.tipMode,
                                canChangeTipMode = !ledger.hasCompletedOrAuthorizedTenders,
                                splitMode = splitMode,
                                onSelectTipMode = onTipModeSelected,
                                onSelectSplitMode = { mode ->
                                    splitMode = mode
                                    when (mode) {
                                        "EQUAL" -> {
                                            showEqualPanel = true
                                            if (ledger.equalSplitPlan == null && remainingCents > 0L) {
                                                onCreateEqualPlan(selectedEqualCount)
                                            }
                                        }
                                        "REMAINING" -> {
                                            showEqualPanel = false
                                            selectedShareIndex = null
                                            rawAmountInput = String.format(Locale.US, "%.2f", remainingCents / 100.0)
                                            replaceAmountOnNextDigit = true
                                        }
                                        else -> {
                                            showEqualPanel = false
                                            selectedShareIndex = null
                                            replaceAmountOnNextDigit = true
                                        }
                                    }
                                }
                            )

                            if (showEqualPanel) {
                                EqualSplitControlBox(
                                    remainingCents = remainingCents,
                                    selectedCount = selectedEqualCount,
                                    plan = ledger.equalSplitPlan,
                                    enabled = !activePixelCardPending && remainingCents > 0L,
                                    onCountChanged = { c ->
                                        selectedEqualCount = c
                                        onCreateEqualPlan(c)
                                    },
                                    onSelectShare = { sh ->
                                        selectedShareIndex = sh.shareIndex
                                        rawAmountInput = String.format(Locale.US, "%.2f", sh.amountCents / 100.0)
                                        replaceAmountOnNextDigit = true
                                    }
                                )
                            }

                            Text(
                                text = "PAYMENT HISTORY (${activeTenders.size})",
                                fontWeight = FontWeight.Black,
                                fontSize = 11.5.sp,
                                color = BigiTextSecondary
                            )

                            TenderHistoryList(
                                tenders = activeTenders,
                                modifier = Modifier.weight(1f)
                            )
                        }

                        // RIGHT COLUMN: Amount Display, Shortcuts, Keypad, & Tender Actions
                        Column(
                            verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxHeight()
                        ) {
                            SplitAmountInputAndShortcuts(
                                rawAmountInput = rawAmountInput,
                                parsedAmountCents = parsedAmountCents,
                                remainingCents = remainingCents,
                                isValid = isAmountValid,
                                onAmountChanged = { raw ->
                                    selectedShareIndex = null
                                    splitMode = if (raw == String.format(Locale.US, "%.2f", remainingCents / 100.0)) "REMAINING" else "CUSTOM"
                                    rawAmountInput = raw
                                    replaceAmountOnNextDigit = true
                                }
                            )

                            SplitTouchKeypad(
                                onKeyPress = { k ->
                                    selectedShareIndex = null
                                    splitMode = "CUSTOM"
                                    val (nextRaw, nextReplace) = applyDollarKeypadInput(
                                        current = rawAmountInput,
                                        key = k,
                                        replaceOnNextDigit = replaceAmountOnNextDigit
                                    )
                                    rawAmountInput = nextRaw
                                    replaceAmountOnNextDigit = nextReplace
                                },
                                modifier = Modifier.weight(1f)
                            )

                            SplitTenderActionRow(
                                amountCents = parsedAmountCents,
                                enabled = isAmountValid && !activePixelCardPending && !isNetworkLoading,
                                pixelOnline = isPixelConnected,
                                onCashClick = {
                                    rawCashReceivedInput = String.format(Locale.US, "%.2f", parsedAmountCents / 100.0)
                                    replaceCashOnNextDigit = true
                                    cashStepActive = true
                                },
                                onCardPixelClick = {
                                    onChargeCardSplit(parsedAmountCents, selectedShareIndex)
                                    selectedShareIndex = null
                                }
                            )
                        }
                    }
                } else {
                    // PORTRAIT STACKED LAYOUT
                    Column(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxWidth()
                    ) {
                        Column(
                            verticalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxWidth()
                                .verticalScroll(rememberScrollState())
                                .padding(BigiSpacing.md)
                        ) {
                            TipModeAndEqualToggleRow(
                                tipMode = ledger.tipMode,
                                canChangeTipMode = !ledger.hasCompletedOrAuthorizedTenders,
                                splitMode = splitMode,
                                onSelectTipMode = onTipModeSelected,
                                onSelectSplitMode = { mode ->
                                    splitMode = mode
                                    when (mode) {
                                        "EQUAL" -> {
                                            showEqualPanel = true
                                            if (ledger.equalSplitPlan == null && remainingCents > 0L) {
                                                onCreateEqualPlan(selectedEqualCount)
                                            }
                                        }
                                        "REMAINING" -> {
                                            showEqualPanel = false
                                            selectedShareIndex = null
                                            rawAmountInput = String.format(Locale.US, "%.2f", remainingCents / 100.0)
                                            replaceAmountOnNextDigit = true
                                        }
                                        else -> {
                                            showEqualPanel = false
                                            selectedShareIndex = null
                                            replaceAmountOnNextDigit = true
                                        }
                                    }
                                }
                            )

                            if (showEqualPanel) {
                                EqualSplitControlBox(
                                    remainingCents = remainingCents,
                                    selectedCount = selectedEqualCount,
                                    plan = ledger.equalSplitPlan,
                                    enabled = !activePixelCardPending && remainingCents > 0L,
                                    onCountChanged = { c ->
                                        selectedEqualCount = c
                                        onCreateEqualPlan(c)
                                    },
                                    onSelectShare = { sh ->
                                        selectedShareIndex = sh.shareIndex
                                        rawAmountInput = String.format(Locale.US, "%.2f", sh.amountCents / 100.0)
                                        replaceAmountOnNextDigit = true
                                    }
                                )
                            }

                            SplitAmountInputAndShortcuts(
                                rawAmountInput = rawAmountInput,
                                parsedAmountCents = parsedAmountCents,
                                remainingCents = remainingCents,
                                isValid = isAmountValid,
                                onAmountChanged = { raw ->
                                    selectedShareIndex = null
                                    splitMode = if (raw == String.format(Locale.US, "%.2f", remainingCents / 100.0)) "REMAINING" else "CUSTOM"
                                    rawAmountInput = raw
                                    replaceAmountOnNextDigit = true
                                }
                            )

                            SplitTouchKeypad(
                                onKeyPress = { k ->
                                    selectedShareIndex = null
                                    splitMode = "CUSTOM"
                                    val (nextRaw, nextReplace) = applyDollarKeypadInput(
                                        current = rawAmountInput,
                                        key = k,
                                        replaceOnNextDigit = replaceAmountOnNextDigit
                                    )
                                    rawAmountInput = nextRaw
                                    replaceAmountOnNextDigit = nextReplace
                                },
                                fixedRowHeight = 46
                            )

                            if (activeTenders.isNotEmpty()) {
                                Text(
                                    text = "PAYMENT HISTORY (${activeTenders.size})",
                                    fontWeight = FontWeight.Black,
                                    fontSize = 11.5.sp,
                                    color = BigiTextSecondary
                                )
                                activeTenders.forEach { t ->
                                    TenderHistoryRowCard(t)
                                }
                            }
                        }

                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(BigiLightGray)
                                .border(1.dp, BigiBorder)
                                .padding(BigiSpacing.md)
                        ) {
                            SplitTenderActionRow(
                                amountCents = parsedAmountCents,
                                enabled = isAmountValid && !activePixelCardPending && !isNetworkLoading,
                                pixelOnline = isPixelConnected,
                                onCashClick = {
                                    rawCashReceivedInput = String.format(Locale.US, "%.2f", parsedAmountCents / 100.0)
                                    replaceCashOnNextDigit = true
                                    cashStepActive = true
                                },
                                onCardPixelClick = {
                                    onChargeCardSplit(parsedAmountCents, selectedShareIndex)
                                    selectedShareIndex = null
                                }
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun LedgerMetricCell(
    label: String,
    amountCents: Long,
    valueColor: Color,
    modifier: Modifier = Modifier
) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = modifier
            .clip(RoundedCornerShape(BigiSizes.RadiusSm))
            .background(BigiLightGray)
            .border(1.dp, BigiBorder, RoundedCornerShape(BigiSizes.RadiusSm))
            .padding(horizontal = BigiSpacing.xs, vertical = 4.dp)
    ) {
        Text(
            text = label.uppercase(),
            fontSize = 9.sp,
            fontWeight = FontWeight.Bold,
            color = BigiTextSecondary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        Text(
            text = "$${String.format(Locale.US, "%.2f", amountCents / 100.0)}",
            fontSize = 13.5.sp,
            fontWeight = FontWeight.Black,
            color = valueColor,
            maxLines = 1,
            softWrap = false
        )
    }
}

@Composable
private fun TipModeAndEqualToggleRow(
    tipMode: String,
    canChangeTipMode: Boolean,
    splitMode: String,
    onSelectTipMode: (String) -> Unit,
    onSelectSplitMode: (String) -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs)) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
        ) {
            SplitChipButton(
                text = "Custom Amount",
                selected = splitMode == "CUSTOM",
                enabled = true,
                onClick = { onSelectSplitMode("CUSTOM") }
            )
            SplitChipButton(
                text = "Split Equally",
                selected = splitMode == "EQUAL",
                enabled = true,
                onClick = { onSelectSplitMode("EQUAL") }
            )
            SplitChipButton(
                text = "Pay Remaining",
                selected = splitMode == "REMAINING",
                enabled = true,
                onClick = { onSelectSplitMode("REMAINING") }
            )
        }
        Row(
            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
        ) {
            val perCardSelected = tipMode != "ORDER_FROZEN"
            SplitChipButton(
                text = "Tip Per Card",
                selected = perCardSelected,
                enabled = canChangeTipMode,
                onClick = { onSelectTipMode("PER_TENDER") }
            )
            SplitChipButton(
                text = "One Order Tip",
                selected = !perCardSelected,
                enabled = canChangeTipMode,
                onClick = { onSelectTipMode("ORDER_FROZEN") }
            )
        }
    }
}

@Composable
private fun SplitChipButton(
    text: String,
    selected: Boolean,
    enabled: Boolean,
    onClick: () -> Unit
) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .defaultMinSize(minHeight = 40.dp)
            .clip(RoundedCornerShape(BigiSizes.RadiusSm))
            .background(
                when {
                    selected -> BigiCharcoal
                    enabled -> BigiSurface
                    else -> BigiDisabledBg
                }
            )
            .border(
                width = 1.dp,
                color = if (selected) BigiCharcoal else BigiBorder,
                shape = RoundedCornerShape(BigiSizes.RadiusSm)
            )
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
    ) {
        Text(
            text = text,
            fontSize = 11.5.sp,
            fontWeight = FontWeight.Bold,
            color = when {
                selected -> Color.White
                enabled -> BigiTextPrimary
                else -> BigiDisabledText
            },
            maxLines = 1,
            softWrap = false
        )
    }
}

@Composable
private fun EqualSplitControlBox(
    remainingCents: Long,
    selectedCount: Int,
    plan: EqualSplitPlan?,
    enabled: Boolean,
    onCountChanged: (Int) -> Unit,
    onSelectShare: (EqualSplitShare) -> Unit
) {
    val previewShares = remember(remainingCents, selectedCount, plan) {
        if (plan != null && plan.splitCount == selectedCount && plan.shares.isNotEmpty()) {
            plan.shares
        } else {
            SplitMathEngine.computeEqualSharesCents(remainingCents, selectedCount).mapIndexed { idx, amt ->
                EqualSplitShare(
                    shareIndex = idx + 1,
                    label = "Guest ${idx + 1}",
                    amountCents = amt,
                    status = "UNPAID"
                )
            }
        }
    }

    Column(
        verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(BigiSizes.RadiusSm))
            .background(BigiLightGray)
            .border(1.dp, BigiBorder, RoundedCornerShape(BigiSizes.RadiusSm))
            .padding(BigiSpacing.sm)
    ) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.fillMaxWidth()
        ) {
            Text("People:", fontWeight = FontWeight.Bold, fontSize = 12.sp, color = BigiTextPrimary)
            (2..6).forEach { count ->
                val active = selectedCount == count
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .weight(1f)
                        .defaultMinSize(minHeight = 36.dp)
                        .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                        .background(if (active) BigiAccessibleOrange else BigiSurface)
                        .border(1.dp, if (active) BigiAccessibleOrange else BigiBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                        .clickable(enabled = enabled) { onCountChanged(count) }
                ) {
                    Text(
                        text = "$count",
                        fontWeight = FontWeight.Black,
                        fontSize = 12.5.sp,
                        color = if (active) Color.White else BigiTextPrimary
                    )
                }
            }
        }

        Row(
            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
        ) {
            previewShares.forEach { sh ->
                val isSharePaid = sh.status == "PAID"
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier
                        .defaultMinSize(minWidth = 84.dp, minHeight = 46.dp)
                        .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                        .background(if (isSharePaid) BigiGreen else BigiSurface)
                        .border(1.dp, if (isSharePaid) BigiGreen else BigiBorderDark, RoundedCornerShape(BigiSizes.RadiusSm))
                        .clickable(enabled = enabled && !isSharePaid) { onSelectShare(sh) }
                        .padding(horizontal = BigiSpacing.sm, vertical = 4.dp)
                ) {
                    Text(
                        text = sh.label,
                        fontSize = 10.5.sp,
                        fontWeight = FontWeight.Bold,
                        color = if (isSharePaid) Color.White else BigiTextSecondary,
                        maxLines = 1,
                        softWrap = false
                    )
                    Text(
                        text = if (isSharePaid) "PAID" else "$${"%.2f".format(sh.amountCents / 100.0)}",
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.Black,
                        color = if (isSharePaid) Color.White else BigiAccessibleOrange,
                        maxLines = 1,
                        softWrap = false
                    )
                }
            }
        }
    }
}

@Composable
private fun TenderHistoryList(
    tenders: List<SplitTenderRecord>,
    modifier: Modifier = Modifier
) {
    if (tenders.isEmpty()) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                .background(BigiLightGray)
                .border(1.dp, BigiBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                .padding(BigiSpacing.md)
        ) {
            Text(
                text = "No partial payments collected yet.",
                fontSize = 12.5.sp,
                color = BigiTextSecondary
            )
        }
    } else {
        LazyColumn(
            verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
            modifier = modifier.fillMaxWidth()
        ) {
            items(tenders, key = { it.tenderId }) { t ->
                TenderHistoryRowCard(t)
            }
        }
    }
}

@Composable
private fun TenderHistoryRowCard(t: SplitTenderRecord) {
    val badgeBg = when (t.status) {
        "CAPTURED" -> BigiGreen
        "AUTHORIZED" -> BigiInfo
        "FAILED", "CANCELED", "REVERSED", "REFUNDED" -> BigiRed
        else -> BigiCharcoal
    }
    val subLine = buildString {
        if (t.type == "CASH" && t.cashReceivedCents > 0L) {
            append("Tendered $${"%.2f".format(t.cashReceivedCents / 100.0)}")
            if (t.changeDueCents > 0L) append(" • Change $${"%.2f".format(t.changeDueCents / 100.0)}")
        } else {
            if (t.tipAmountCents > 0L) append("Includes $${"%.2f".format(t.tipAmountCents / 100.0)} tip")
            if (t.squarePaymentId.isNotBlank()) {
                if (isNotEmpty()) append(" • ")
                append("Ref ${t.squarePaymentId.takeLast(6)}")
            }
        }
        if (t.errorMessage.isNotBlank() && (t.status == "FAILED" || t.status == "CANCELED")) {
            if (isNotEmpty()) append(" • ")
            append(t.errorMessage)
        }
    }
    Row(
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(BigiSizes.RadiusSm))
            .background(BigiSurface)
            .border(1.dp, BigiBorder, RoundedCornerShape(BigiSizes.RadiusSm))
            .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
    ) {
        Column(modifier = Modifier.weight(1f).padding(end = BigiSpacing.sm)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs)) {
                Text(
                    text = "#${t.sequence} ${t.label}",
                    fontWeight = FontWeight.Bold,
                    fontSize = 12.5.sp,
                    color = BigiTextPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                        .background(badgeBg)
                        .padding(horizontal = 5.dp, vertical = 1.dp)
                ) {
                    Text(t.status, fontSize = 9.5.sp, fontWeight = FontWeight.Bold, color = Color.White)
                }
            }
            if (subLine.isNotBlank()) {
                Text(
                    text = subLine,
                    fontSize = 11.sp,
                    color = BigiTextSecondary,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
        Text(
            text = "$${"%.2f".format(t.appliedAmountCents / 100.0)}",
            fontWeight = FontWeight.Black,
            fontSize = 14.sp,
            color = BigiTextPrimary,
            maxLines = 1,
            softWrap = false
        )
    }
}

@Composable
private fun SplitAmountInputAndShortcuts(
    rawAmountInput: String,
    parsedAmountCents: Long,
    remainingCents: Long,
    isValid: Boolean,
    onAmountChanged: (String) -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs), modifier = Modifier.fillMaxWidth()) {
        Row(
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                .background(BigiLightGray)
                .border(1.5.dp, if (isValid || parsedAmountCents == 0L) BigiBorder else BigiRed, RoundedCornerShape(BigiSizes.RadiusSm))
                .padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.xs)
        ) {
            Column {
                Text("PAY AMOUNT", fontWeight = FontWeight.Bold, fontSize = 10.5.sp, color = BigiTextSecondary)
                Text(
                    text = if (rawAmountInput.isBlank()) "$0.00" else "$$rawAmountInput",
                    fontWeight = FontWeight.Black,
                    fontSize = 22.sp,
                    color = if (isValid) BigiAccessibleOrange else BigiRed,
                    maxLines = 1,
                    softWrap = false
                )
            }
            if (!isValid && parsedAmountCents > remainingCents) {
                Text(
                    text = "Exceeds $${"%.2f".format(remainingCents / 100.0)}",
                    fontWeight = FontWeight.Bold,
                    fontSize = 11.5.sp,
                    color = BigiRed
                )
            } else if (parsedAmountCents <= 0L) {
                Text(
                    text = "Enter > $0.00",
                    fontWeight = FontWeight.Bold,
                    fontSize = 11.5.sp,
                    color = BigiTextSecondary
                )
            }
        }

        val halfCents = (remainingCents + 1L) / 2L
        val shortcuts = listOf(
            "$5" to 500L,
            "$10" to 1000L,
            "$20" to 2000L,
            "Half" to halfCents,
            "Remaining" to remainingCents
        )
        Row(
            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
            modifier = Modifier.fillMaxWidth()
        ) {
            shortcuts.forEach { (label, amtCents) ->
                val usable = amtCents in 1L..remainingCents
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .weight(1f)
                        .defaultMinSize(minHeight = 40.dp)
                        .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                        .background(if (usable) BigiSurface else BigiDisabledBg)
                        .border(1.dp, if (usable) BigiBorderDark else BigiBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                        .clickable(enabled = usable) {
                            onAmountChanged(String.format(Locale.US, "%.2f", amtCents / 100.0))
                        }
                ) {
                    Text(
                        text = label,
                        fontWeight = FontWeight.Bold,
                        fontSize = 11.5.sp,
                        color = if (usable) BigiTextPrimary else BigiDisabledText,
                        maxLines = 1,
                        softWrap = false
                    )
                }
            }
        }
    }
}

@Composable
private fun SplitTouchKeypad(
    onKeyPress: (String) -> Unit,
    fixedRowHeight: Int? = null,
    modifier: Modifier = Modifier
) {
    val rows = listOf(
        listOf("1", "2", "3", "DEL"),
        listOf("4", "5", "6", "CLR"),
        listOf("7", "8", "9", "."),
        listOf("0", "00")
    )
    Column(
        verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
        modifier = modifier.fillMaxWidth()
    ) {
        rows.forEach { keys ->
            Row(
                horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                modifier = if (fixedRowHeight != null) Modifier.fillMaxWidth().height(fixedRowHeight.dp) else Modifier.weight(1f).fillMaxWidth()
            ) {
                keys.forEach { key ->
                    val weight = if (keys.size == 2) 2f else 1f
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .weight(weight)
                            .fillMaxHeight()
                            .defaultMinSize(minHeight = 38.dp)
                            .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                            .background(BigiSurface)
                            .border(1.dp, BigiBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                            .clickable { onKeyPress(key) }
                    ) {
                        when (key) {
                            "DEL" -> Icon(Icons.AutoMirrored.Filled.Backspace, contentDescription = "Backspace", tint = BigiTextPrimary, modifier = Modifier.size(18.dp))
                            "CLR" -> Text("Clear", fontWeight = FontWeight.Bold, fontSize = 12.sp, color = BigiRed)
                            else -> Text(key, fontWeight = FontWeight.Black, fontSize = 15.5.sp, color = BigiTextPrimary)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SplitTenderActionRow(
    amountCents: Long,
    enabled: Boolean,
    pixelOnline: Boolean,
    onCashClick: () -> Unit,
    onCardPixelClick: () -> Unit
) {
    val labelAmt = "$${"%.2f".format(amountCents / 100.0)}"
    Row(
        horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
        modifier = Modifier.fillMaxWidth()
    ) {
        Button(
            onClick = onCashClick,
            enabled = enabled,
            colors = ButtonDefaults.buttonColors(
                containerColor = BigiCharcoal,
                contentColor = Color.White,
                disabledContainerColor = BigiDisabledBg,
                disabledContentColor = BigiDisabledText
            ),
            shape = RoundedCornerShape(BigiSizes.RadiusSm),
            modifier = Modifier
                .weight(1f)
                .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
        ) {
            Icon(Icons.Default.Payments, contentDescription = null, modifier = Modifier.size(17.dp))
            Spacer(modifier = Modifier.width(BigiSpacing.xs))
            Text(
                text = "Cash • $labelAmt",
                fontWeight = FontWeight.Black,
                fontSize = 13.sp,
                maxLines = 1,
                softWrap = false
            )
        }

        Button(
            onClick = onCardPixelClick,
            enabled = enabled,
            colors = ButtonDefaults.buttonColors(
                containerColor = BigiAccessibleOrange,
                contentColor = Color.White,
                disabledContainerColor = BigiDisabledBg,
                disabledContentColor = BigiDisabledText
            ),
            shape = RoundedCornerShape(BigiSizes.RadiusSm),
            modifier = Modifier
                .weight(1.2f)
                .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
        ) {
            Icon(Icons.Default.Smartphone, contentDescription = null, modifier = Modifier.size(17.dp))
            Spacer(modifier = Modifier.width(BigiSpacing.xs))
            Text(
                text = if (pixelOnline) "Card • $labelAmt" else "Card (Sync) • $labelAmt",
                fontWeight = FontWeight.Black,
                fontSize = 13.sp,
                maxLines = 1,
                softWrap = false
            )
        }
    }
}

@Composable
private fun SplitCashCollectionBody(
    allocatedCents: Long,
    rawReceivedInput: String,
    cashReceivedCents: Long,
    changeDueCents: Long,
    isSufficient: Boolean,
    isLoading: Boolean,
    isLandscape: Boolean,
    replaceOnNextDigit: Boolean,
    onRawReceivedChanged: (String, Boolean) -> Unit,
    onBack: () -> Unit,
    onConfirmCash: () -> Unit,
    modifier: Modifier = Modifier
) {
    val content: @Composable ColumnScope.() -> Unit = {
        Row(
            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
            modifier = Modifier.fillMaxWidth()
        ) {
            LedgerMetricCell("Allocated", allocatedCents, BigiAccessibleOrange, Modifier.weight(1f))
            LedgerMetricCell("Cash Received", cashReceivedCents, BigiTextPrimary, Modifier.weight(1f))
            LedgerMetricCell("Change Due", changeDueCents, if (isSufficient) BigiGreen else BigiRed, Modifier.weight(1f))
        }

        Row(horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs), modifier = Modifier.fillMaxWidth()) {
            listOf(
                "Exact" to allocatedCents,
                "$10" to 1000L,
                "$20" to 2000L,
                "$50" to 5000L,
                "$100" to 10000L
            ).forEach { (label, cents) ->
                val usable = label == "Exact" || cents >= allocatedCents
                if (usable) {
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .weight(1f)
                            .defaultMinSize(minHeight = 42.dp)
                            .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                            .background(BigiSurface)
                            .border(1.dp, BigiBorderDark, RoundedCornerShape(BigiSizes.RadiusSm))
                            .clickable { onRawReceivedChanged(String.format(Locale.US, "%.2f", cents / 100.0), true) }
                    ) {
                        Text(label, fontWeight = FontWeight.Bold, fontSize = 12.sp, color = BigiTextPrimary, maxLines = 1)
                    }
                }
            }
        }

        SplitTouchKeypad(
            onKeyPress = { k ->
                val (nextRaw, nextReplace) = applyDollarKeypadInput(rawReceivedInput, k, replaceOnNextDigit)
                onRawReceivedChanged(nextRaw, nextReplace)
            },
            fixedRowHeight = if (isLandscape) null else 46,
            modifier = if (isLandscape) Modifier.weight(1f) else Modifier.fillMaxWidth()
        )

        Row(horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm), modifier = Modifier.fillMaxWidth()) {
            OutlinedButton(
                onClick = onBack,
                border = BorderStroke(1.dp, BigiBorderDark),
                shape = RoundedCornerShape(BigiSizes.RadiusSm),
                modifier = Modifier
                    .weight(0.75f)
                    .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
            ) {
                Text("Back", fontWeight = FontWeight.Bold, color = BigiTextPrimary)
            }
            Button(
                onClick = onConfirmCash,
                enabled = isSufficient && !isLoading,
                colors = ButtonDefaults.buttonColors(
                    containerColor = BigiGreen,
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
                    text = if (isLoading) "Recording..." else "Confirm Cash Collected • $${"%.2f".format(allocatedCents / 100.0)}",
                    fontWeight = FontWeight.Black,
                    fontSize = 13.sp,
                    maxLines = 1,
                    softWrap = false
                )
            }
        }
    }

    Column(
        verticalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
        modifier = modifier
            .fillMaxWidth()
            .padding(BigiSpacing.md)
    ) {
        content()
    }
}

@Composable
fun SplitVoidManagerPinDialog(
    isLoading: Boolean,
    onDismiss: () -> Unit,
    onConfirmVoid: (managerPin: String, reason: String) -> Unit
) {
    var pin by remember { mutableStateOf("") }
    var reason by remember { mutableStateOf("Customer canceled remaining split payment") }

    Dialog(onDismissRequest = onDismiss) {
        Surface(
            color = BigiSurface,
            shape = RoundedCornerShape(BigiSizes.RadiusMd),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.5.dp, BigiRed, RoundedCornerShape(BigiSizes.RadiusMd))
        ) {
            Column(
                verticalArrangement = Arrangement.spacedBy(BigiSpacing.md),
                modifier = Modifier.padding(BigiSpacing.lg)
            ) {
                Text(
                    text = "Authorize Void / Refund Split",
                    fontWeight = FontWeight.Black,
                    fontSize = 16.sp,
                    color = BigiRed
                )
                Text(
                    text = "This cancels any uncaptured card authorizations, refunds captured card charges on Square, and records cash returned to customer.",
                    fontSize = 12.5.sp,
                    color = BigiTextSecondary
                )
                OutlinedTextField(
                    value = pin,
                    onValueChange = { if (it.length <= 12) pin = it },
                    label = { Text("Manager PIN") },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = reason,
                    onValueChange = { if (it.length <= 160) reason = it },
                    label = { Text("Reason") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Row(horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm), modifier = Modifier.fillMaxWidth()) {
                    OutlinedButton(
                        onClick = onDismiss,
                        border = BorderStroke(1.dp, BigiBorderDark),
                        shape = RoundedCornerShape(BigiSizes.RadiusSm),
                        modifier = Modifier.weight(1f).defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                    ) {
                        Text("Back", fontWeight = FontWeight.Bold, color = BigiTextPrimary)
                    }
                    Button(
                        onClick = { onConfirmVoid(pin.trim(), reason.trim()) },
                        enabled = pin.trim().isNotEmpty() && !isLoading,
                        colors = ButtonDefaults.buttonColors(containerColor = BigiRed, contentColor = Color.White),
                        shape = RoundedCornerShape(BigiSizes.RadiusSm),
                        modifier = Modifier.weight(1.3f).defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                    ) {
                        Text(
                            text = if (isLoading) "Processing..." else "Void & Reverse All",
                            fontWeight = FontWeight.Black,
                            fontSize = 13.sp,
                            maxLines = 1,
                            softWrap = false
                        )
                    }
                }
            }
        }
    }
}
