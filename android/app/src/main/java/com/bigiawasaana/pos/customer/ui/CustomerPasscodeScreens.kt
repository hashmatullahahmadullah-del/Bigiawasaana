package com.bigiawasaana.pos.customer.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Backspace
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.bigiawasaana.pos.customer.kiosk.ActualKioskState
import com.bigiawasaana.pos.customer.kiosk.KioskOperatingMode
import com.bigiawasaana.pos.customer.kiosk.KioskStatusSnapshot
import com.bigiawasaana.pos.customer.theme.*
import com.bigiawasaana.pos.design.BigiSizes
import com.bigiawasaana.pos.design.BigiSpacing
import com.bigiawasaana.pos.design.safeCutoutPadding

private enum class StaffSubView {
    MAIN,
    CHANGE_PIN,
    OWNER_RECOVERY,
    SECURITY_LOG
}

/**
 * Employee-only Customer Terminal Setup, Passcode Activation, Kiosk Selector, and Recovery UI.
 * Never exposed to customers during active checkout.
 */
@Composable
fun StaffTerminalGateScreen(
    hasPasscodeConfigured: Boolean,
    kioskStatus: KioskStatusSnapshot,
    selectedKioskMode: KioskOperatingMode,
    isPaired: Boolean,
    pairedRegisterId: String,
    securityLogs: List<String>,
    lockoutSecondsRemaining: Long,
    errorMessage: String?,
    onSelectKioskMode: (KioskOperatingMode) -> Unit,
    onSetupInitialPasscode: (pin: String, confirmPin: String) -> Unit,
    onVerifyAndActivateCustomerMode: (pin: String) -> Unit,
    onChangePasscode: (oldPin: String, newPin: String, confirmPin: String) -> Unit,
    onRecoverPasscodeWithCode: (pairCode: String, newPin: String, confirmPin: String, callback: (Result<Unit>) -> Unit) -> Unit,
    onOpenPairing: () -> Unit,
    onExitApplication: () -> Unit
) {
    if (!hasPasscodeConfigured) {
        InitialStaffPinSetupScreen(
            errorMessage = errorMessage,
            onConfirmSetup = onSetupInitialPasscode,
            onExitApplication = onExitApplication
        )
        return
    }

    var subView by remember { mutableStateOf(StaffSubView.MAIN) }
    var enteredPin by remember { mutableStateOf("") }

    // Clear PIN buffer if an error update arrives cleanly
    LaunchedEffect(errorMessage) {
        if (!errorMessage.isNullOrBlank()) {
            enteredPin = ""
        }
    }

    when (subView) {
        StaffSubView.CHANGE_PIN -> StaffChangePinScreen(
            onSubmitChange = onChangePasscode,
            onBack = { subView = StaffSubView.MAIN }
        )
        StaffSubView.OWNER_RECOVERY -> OwnerRecoveryScreen(
            onRecoverWithCode = onRecoverPasscodeWithCode,
            onBack = { subView = StaffSubView.MAIN }
        )
        StaffSubView.SECURITY_LOG -> SecurityEventLogScreen(
            logs = securityLogs,
            onBack = { subView = StaffSubView.MAIN }
        )
        StaffSubView.MAIN -> {
            Row(
                horizontalArrangement = Arrangement.spacedBy(BigiSpacing.lg),
                modifier = Modifier
                    .fillMaxSize()
                    .background(ColorWhite)
                    .safeCutoutPadding()
                    .padding(BigiSpacing.md)
            ) {
                // LEFT: Kiosk Protection Status, Operating Mode Choice & Staff Admin Actions
                Column(
                    verticalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier
                        .weight(1.05f)
                        .fillMaxHeight()
                        .verticalScroll(rememberScrollState())
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(BigiSpacing.sm)) {
                        Row(
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = "Staff Terminal Setup & Kiosk Control",
                                    fontWeight = FontWeight.Black,
                                    fontSize = 18.sp,
                                    color = ColorCharcoal
                                )
                                Text(
                                    text = if (isPaired) "Paired with Register ($pairedRegisterId)" else "Register Pairing Required",
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = if (isPaired) ColorSuccess else ColorOrangeAccessible
                                )
                            }

                            val badgeColor = when (kioskStatus.actualState) {
                                ActualKioskState.MANAGED_LOCK_TASK -> ColorSuccess
                                ActualKioskState.APP_PINNING_ACTIVE -> ColorOrangeAccessible
                                ActualKioskState.INACTIVE -> ColorDestructive
                            }
                            Box(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                    .background(badgeColor)
                                    .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
                            ) {
                                Text(
                                    text = kioskStatus.actualState.label,
                                    color = ColorWhite,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                        }

                        Surface(
                            color = ColorLightGray,
                            shape = RoundedCornerShape(BigiSizes.RadiusMd),
                            modifier = Modifier
                                .fillMaxWidth()
                                .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(BigiSizes.RadiusMd))
                        ) {
                            Column(
                                verticalArrangement = Arrangement.spacedBy(2.dp),
                                modifier = Modifier.padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.sm)
                            ) {
                                Text(
                                    text = "OS Kiosk Status: ${kioskStatus.statusNote}",
                                    fontSize = 11.5.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = ColorCharcoal
                                )
                                Text(
                                    text = "DPC Allowlisted: ${if (kioskStatus.isPackageAllowlisted) "Yes" else "No"} • Device Owner: ${if (kioskStatus.isDeviceOwner) "Yes" else "No"}",
                                    fontSize = 11.sp,
                                    color = ColorTextMuted
                                )
                            }
                        }

                        Text(
                            text = "Select Kiosk Protection Mode",
                            fontWeight = FontWeight.Bold,
                            fontSize = 12.5.sp,
                            color = ColorCharcoal
                        )

                        KioskOperatingMode.entries.forEach { mode ->
                            val isSelected = selectedKioskMode == mode
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(BigiSizes.RadiusMd))
                                    .background(if (isSelected) ColorOrangeAccessible else ColorWhite)
                                    .border(
                                        width = if (isSelected) 2.dp else 1.dp,
                                        color = if (isSelected) ColorOrangeAccessible else ColorSurfaceBorder,
                                        shape = RoundedCornerShape(BigiSizes.RadiusMd)
                                    )
                                    .clickable { onSelectKioskMode(mode) }
                                    .padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.sm)
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm)
                                ) {
                                    if (isSelected) {
                                        Icon(
                                            imageVector = Icons.Default.Check,
                                            contentDescription = null,
                                            tint = ColorWhite,
                                            modifier = Modifier.size(18.dp)
                                        )
                                    }
                                    Column {
                                        Text(
                                            text = mode.title,
                                            fontWeight = FontWeight.Bold,
                                            fontSize = 13.5.sp,
                                            color = if (isSelected) ColorWhite else ColorCharcoal
                                        )
                                        Text(
                                            text = mode.subtitle,
                                            fontSize = 11.5.sp,
                                            color = if (isSelected) ColorWhite else ColorTextMuted
                                        )
                                    }
                                }
                            }
                        }
                    }

                    Spacer(modifier = Modifier.height(BigiSpacing.sm))

                    // Staff Utility Row
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        OutlinedButton(
                            onClick = onOpenPairing,
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            contentPadding = PaddingValues(horizontal = BigiSpacing.sm),
                            modifier = Modifier
                                .weight(1f)
                                .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                        ) {
                            Text("Pair", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = ColorCharcoal, maxLines = 1)
                        }
                        OutlinedButton(
                            onClick = { subView = StaffSubView.CHANGE_PIN },
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            contentPadding = PaddingValues(horizontal = BigiSpacing.sm),
                            modifier = Modifier
                                .weight(1f)
                                .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                        ) {
                            Text("Change PIN", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = ColorCharcoal, maxLines = 1)
                        }
                        OutlinedButton(
                            onClick = { subView = StaffSubView.OWNER_RECOVERY },
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            contentPadding = PaddingValues(horizontal = BigiSpacing.sm),
                            modifier = Modifier
                                .weight(1f)
                                .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                        ) {
                            Text("Recover", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = ColorCharcoal, maxLines = 1)
                        }
                        OutlinedButton(
                            onClick = { subView = StaffSubView.SECURITY_LOG },
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            contentPadding = PaddingValues(horizontal = BigiSpacing.sm),
                            modifier = Modifier
                                .weight(0.9f)
                                .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                        ) {
                            Text("Logs", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = ColorCharcoal, maxLines = 1)
                        }
                        OutlinedButton(
                            onClick = onExitApplication,
                            border = BorderStroke(1.dp, ColorDestructive),
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            contentPadding = PaddingValues(horizontal = BigiSpacing.sm),
                            modifier = Modifier
                                .weight(0.85f)
                                .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                        ) {
                            Text("Exit", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = ColorDestructive, maxLines = 1)
                        }
                    }
                }

                // RIGHT: Masked Staff PIN Keypad to Enter Customer Mode
                Surface(
                    color = ColorLightGray,
                    shape = RoundedCornerShape(BigiSizes.RadiusMd),
                    modifier = Modifier
                        .weight(0.85f)
                        .fillMaxHeight()
                        .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(BigiSizes.RadiusMd))
                ) {
                    Column(
                        verticalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(BigiSpacing.md)
                    ) {
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                text = "Enter Staff Passcode to Start Customer Mode",
                                fontWeight = FontWeight.Bold,
                                fontSize = 13.5.sp,
                                color = ColorCharcoal,
                                textAlign = TextAlign.Center
                            )

                            PinDotRow(length = enteredPin.length, totalSlots = 4)

                            if (lockoutSecondsRemaining > 0L) {
                                Text(
                                    text = "Too many attempts. Locked for ${lockoutSecondsRemaining}s",
                                    color = ColorDestructive,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Bold,
                                    textAlign = TextAlign.Center
                                )
                            } else if (!errorMessage.isNullOrBlank()) {
                                Text(
                                    text = errorMessage,
                                    color = ColorDestructive,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Bold,
                                    textAlign = TextAlign.Center,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }

                        StaffPinKeypad(
                            enabled = lockoutSecondsRemaining <= 0L,
                            onDigit = { d ->
                                if (enteredPin.length < 8) {
                                    enteredPin += d
                                }
                            },
                            onBackspace = {
                                if (enteredPin.isNotEmpty()) {
                                    enteredPin = enteredPin.dropLast(1)
                                }
                            },
                            onClear = { enteredPin = "" }
                        )

                        Button(
                            onClick = { onVerifyAndActivateCustomerMode(enteredPin) },
                            enabled = enteredPin.length in 4..8 && lockoutSecondsRemaining <= 0L,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = ColorSuccess,
                                contentColor = ColorWhite,
                                disabledContainerColor = ColorSurfaceBorder,
                                disabledContentColor = ColorTextMuted
                            ),
                            shape = RoundedCornerShape(BigiSizes.RadiusSm),
                            modifier = Modifier
                                .fillMaxWidth()
                                .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                        ) {
                            Text(
                                text = "Activate Customer Mode",
                                fontWeight = FontWeight.Black,
                                fontSize = 14.sp,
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
private fun InitialStaffPinSetupScreen(
    errorMessage: String?,
    onConfirmSetup: (String, String) -> Unit,
    onExitApplication: () -> Unit
) {
    var firstPin by remember { mutableStateOf("") }
    var confirmPin by remember { mutableStateOf("") }
    var isConfirmStage by remember { mutableStateOf(false) }

    val activeBuffer = if (isConfirmStage) confirmPin else firstPin

    Row(
        horizontalArrangement = Arrangement.spacedBy(BigiSpacing.lg),
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxSize()
            .background(ColorWhite)
            .safeCutoutPadding()
            .padding(BigiSpacing.lg)
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(BigiSpacing.md),
            modifier = Modifier.weight(1f)
        ) {
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                    .background(ColorOrangeAccessible)
                    .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
            ) {
                Text(
                    text = "FIRST-TIME TERMINAL SETUP",
                    color = ColorWhite,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Black
                )
            }
            Text(
                text = if (isConfirmStage) "Confirm Owner 4-Digit PIN" else "Create Owner Terminal PIN",
                fontWeight = FontWeight.Black,
                fontSize = 22.sp,
                color = ColorCharcoal
            )
            Text(
                text = "Set your 4-to-8 digit staff PIN on the keypad to protect Customer Kiosk Mode. This PIN is salted and hashed in hardware-backed storage — never embedded in source code.",
                fontSize = 13.sp,
                color = ColorTextMuted
            )

            PinDotRow(length = activeBuffer.length, totalSlots = 4)

            if (!errorMessage.isNullOrBlank()) {
                Text(
                    text = errorMessage,
                    color = ColorDestructive,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.Bold
                )
            }

            Row(horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm)) {
                if (isConfirmStage) {
                    OutlinedButton(
                        onClick = {
                            isConfirmStage = false
                            confirmPin = ""
                        },
                        modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                    ) {
                        Text("Back", fontWeight = FontWeight.Bold, color = ColorCharcoal)
                    }
                } else {
                    OutlinedButton(
                        onClick = onExitApplication,
                        border = BorderStroke(1.dp, ColorDestructive),
                        modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                    ) {
                        Text("Exit App", fontWeight = FontWeight.Bold, color = ColorDestructive)
                    }
                }
            }
        }

        Surface(
            color = ColorLightGray,
            shape = RoundedCornerShape(BigiSizes.RadiusMd),
            modifier = Modifier
                .weight(0.9f)
                .fillMaxHeight()
                .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(BigiSizes.RadiusMd))
        ) {
            Column(
                verticalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxSize().padding(BigiSpacing.md)
            ) {
                StaffPinKeypad(
                    enabled = true,
                    onDigit = { d ->
                        if (isConfirmStage) {
                            if (confirmPin.length < 8) confirmPin += d
                        } else {
                            if (firstPin.length < 8) firstPin += d
                        }
                    },
                    onBackspace = {
                        if (isConfirmStage) confirmPin = confirmPin.dropLast(1)
                        else firstPin = firstPin.dropLast(1)
                    },
                    onClear = {
                        if (isConfirmStage) confirmPin = "" else firstPin = ""
                    }
                )

                Button(
                    onClick = {
                        if (!isConfirmStage) {
                            isConfirmStage = true
                        } else {
                            onConfirmSetup(firstPin, confirmPin)
                        }
                    },
                    enabled = activeBuffer.length in 4..8,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = ColorOrangeAccessible,
                        contentColor = ColorWhite,
                        disabledContainerColor = ColorSurfaceBorder,
                        disabledContentColor = ColorTextMuted
                    ),
                    shape = RoundedCornerShape(BigiSizes.RadiusSm),
                    modifier = Modifier
                        .fillMaxWidth()
                        .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                ) {
                    Text(
                        text = if (isConfirmStage) "Save PIN & Continue" else "Next: Confirm PIN",
                        fontWeight = FontWeight.Black,
                        fontSize = 14.sp
                    )
                }
            }
        }
    }
}

@Composable
fun VerifyStaffExitDialog(
    lockoutSecondsRemaining: Long,
    errorMessage: String?,
    onSubmitPin: (String) -> Unit,
    onCancel: () -> Unit
) {
    var pin by remember { mutableStateOf("") }
    LaunchedEffect(errorMessage) {
        if (!errorMessage.isNullOrBlank()) pin = ""
    }

    Dialog(
        onDismissRequest = onCancel,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(
            color = ColorWhite,
            shape = RoundedCornerShape(BigiSizes.RadiusMd),
            modifier = Modifier
                .fillMaxWidth(0.72f)
                .widthIn(max = 460.dp)
                .heightIn(max = 396.dp)
                .border(2.dp, ColorCharcoal, RoundedCornerShape(BigiSizes.RadiusMd))
        ) {
            Column(
                verticalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                modifier = Modifier
                    .verticalScroll(rememberScrollState())
                    .padding(BigiSpacing.md)
            ) {
                Row(
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Default.Lock, contentDescription = null, tint = ColorCharcoal, modifier = Modifier.size(20.dp))
                        Spacer(modifier = Modifier.width(BigiSpacing.sm))
                        Text("Staff Passcode Required", fontWeight = FontWeight.Black, fontSize = 17.sp, color = ColorCharcoal)
                    }
                    IconButton(onClick = onCancel, modifier = Modifier.size(BigiSizes.TouchTargetMin)) {
                        Icon(Icons.Default.Close, contentDescription = "Close", tint = ColorCharcoal)
                    }
                }

                PinDotRow(length = pin.length, totalSlots = 4)

                if (lockoutSecondsRemaining > 0L) {
                    Text(
                        text = "Locked out for ${lockoutSecondsRemaining}s",
                        color = ColorDestructive,
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.Bold
                    )
                } else if (!errorMessage.isNullOrBlank()) {
                    Text(
                        text = errorMessage,
                        color = ColorDestructive,
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.Bold
                    )
                }

                StaffPinKeypad(
                    enabled = lockoutSecondsRemaining <= 0L,
                    onDigit = { d -> if (pin.length < 8) pin += d },
                    onBackspace = { if (pin.isNotEmpty()) pin = pin.dropLast(1) },
                    onClear = { pin = "" }
                )

                Button(
                    onClick = { onSubmitPin(pin) },
                    enabled = pin.length in 4..8 && lockoutSecondsRemaining <= 0L,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = ColorOrangeAccessible,
                        contentColor = ColorWhite,
                        disabledContainerColor = ColorSurfaceBorder,
                        disabledContentColor = ColorTextMuted
                    ),
                    shape = RoundedCornerShape(BigiSizes.RadiusSm),
                    modifier = Modifier
                        .fillMaxWidth()
                        .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                ) {
                    Text("Unlock & Exit Customer Mode", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                }
            }
        }
    }
}

@Composable
private fun StaffChangePinScreen(
    onSubmitChange: (oldPin: String, newPin: String, confirmPin: String) -> Unit,
    onBack: () -> Unit
) {
    var oldPin by remember { mutableStateOf("") }
    var newPin by remember { mutableStateOf("") }
    var confirmPin by remember { mutableStateOf("") }

    Column(
        verticalArrangement = Arrangement.spacedBy(BigiSpacing.md),
        modifier = Modifier
            .fillMaxSize()
            .background(ColorWhite)
            .safeCutoutPadding()
            .padding(BigiSpacing.lg)
            .verticalScroll(rememberScrollState())
    ) {
        Text("Change Staff PIN", fontWeight = FontWeight.Black, fontSize = 20.sp, color = ColorCharcoal)
        Row(horizontalArrangement = Arrangement.spacedBy(BigiSpacing.md), modifier = Modifier.fillMaxWidth()) {
            OutlinedTextField(
                value = oldPin,
                onValueChange = { oldPin = it.filter(Char::isDigit).take(8) },
                label = { Text("Current PIN") },
                singleLine = true,
                visualTransformation = androidx.compose.ui.text.input.PasswordVisualTransformation(),
                modifier = Modifier.weight(1f)
            )
            OutlinedTextField(
                value = newPin,
                onValueChange = { newPin = it.filter(Char::isDigit).take(8) },
                label = { Text("New PIN (4-8 digits)") },
                singleLine = true,
                visualTransformation = androidx.compose.ui.text.input.PasswordVisualTransformation(),
                modifier = Modifier.weight(1f)
            )
            OutlinedTextField(
                value = confirmPin,
                onValueChange = { confirmPin = it.filter(Char::isDigit).take(8) },
                label = { Text("Confirm New PIN") },
                singleLine = true,
                visualTransformation = androidx.compose.ui.text.input.PasswordVisualTransformation(),
                modifier = Modifier.weight(1f)
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm)) {
            Button(
                onClick = { onSubmitChange(oldPin, newPin, confirmPin) },
                colors = ButtonDefaults.buttonColors(containerColor = ColorOrangeAccessible),
                modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
            ) {
                Text("Update PIN", fontWeight = FontWeight.Bold, color = ColorWhite)
            }
            OutlinedButton(
                onClick = onBack,
                modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
            ) {
                Text("Cancel", fontWeight = FontWeight.Bold, color = ColorCharcoal)
            }
        }
    }
}

@Composable
private fun OwnerRecoveryScreen(
    onRecoverWithCode: (pairCode: String, newPin: String, confirmPin: String, callback: (Result<Unit>) -> Unit) -> Unit,
    onBack: () -> Unit
) {
    var pairingCode by remember { mutableStateOf("") }
    var newPin by remember { mutableStateOf("") }
    var confirmPin by remember { mutableStateOf("") }
    var statusMsg by remember { mutableStateOf<String?>(null) }
    var isBusy by remember { mutableStateOf(false) }

    Column(
        verticalArrangement = Arrangement.spacedBy(BigiSpacing.md),
        modifier = Modifier
            .fillMaxSize()
            .background(ColorWhite)
            .safeCutoutPadding()
            .padding(BigiSpacing.lg)
            .verticalScroll(rememberScrollState())
    ) {
        Text("Owner Terminal Recovery (No Bypass Codes)", fontWeight = FontWeight.Black, fontSize = 19.sp, color = ColorCharcoal)
        Text(
            text = "On the Cashier POS Pixel 8a -> Pixel 8a tab, generate a 6-digit pairing code and enter it below to authorize resetting a forgotten terminal PIN.",
            fontSize = 13.sp,
            color = ColorTextMuted
        )
        Row(horizontalArrangement = Arrangement.spacedBy(BigiSpacing.md), modifier = Modifier.fillMaxWidth()) {
            OutlinedTextField(
                value = pairingCode,
                onValueChange = { pairingCode = it.filter(Char::isDigit).take(6) },
                label = { Text("6-Digit Register Code") },
                singleLine = true,
                modifier = Modifier.weight(1f)
            )
            OutlinedTextField(
                value = newPin,
                onValueChange = { newPin = it.filter(Char::isDigit).take(8) },
                label = { Text("New PIN (4-8 digits)") },
                singleLine = true,
                visualTransformation = androidx.compose.ui.text.input.PasswordVisualTransformation(),
                modifier = Modifier.weight(1f)
            )
            OutlinedTextField(
                value = confirmPin,
                onValueChange = { confirmPin = it.filter(Char::isDigit).take(8) },
                label = { Text("Confirm New PIN") },
                singleLine = true,
                visualTransformation = androidx.compose.ui.text.input.PasswordVisualTransformation(),
                modifier = Modifier.weight(1f)
            )
        }
        statusMsg?.let { msg ->
            Text(text = msg, color = ColorDestructive, fontSize = 12.5.sp, fontWeight = FontWeight.Bold)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm)) {
            Button(
                onClick = {
                    isBusy = true
                    statusMsg = null
                    onRecoverWithCode(pairingCode, newPin, confirmPin) { res ->
                        isBusy = false
                        if (res.isSuccess) {
                            onBack()
                        } else {
                            statusMsg = res.exceptionOrNull()?.message ?: "Recovery failed"
                        }
                    }
                },
                enabled = !isBusy && pairingCode.length == 6 && newPin.length in 4..8,
                colors = ButtonDefaults.buttonColors(containerColor = ColorOrangeAccessible),
                modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
            ) {
                Text(if (isBusy) "Verifying..." else "Verify Code & Reset PIN", fontWeight = FontWeight.Bold, color = ColorWhite)
            }
            OutlinedButton(
                onClick = onBack,
                modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
            ) {
                Text("Back", fontWeight = FontWeight.Bold, color = ColorCharcoal)
            }
        }
    }
}

@Composable
private fun SecurityEventLogScreen(
    logs: List<String>,
    onBack: () -> Unit
) {
    Column(
        verticalArrangement = Arrangement.spacedBy(BigiSpacing.md),
        modifier = Modifier
            .fillMaxSize()
            .background(ColorWhite)
            .safeCutoutPadding()
            .padding(BigiSpacing.lg)
    ) {
        Row(
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.fillMaxWidth()
        ) {
            Text("Sanitized Security Audit Events", fontWeight = FontWeight.Black, fontSize = 18.sp, color = ColorCharcoal)
            Button(
                onClick = onBack,
                colors = ButtonDefaults.buttonColors(containerColor = ColorCharcoal),
                modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
            ) {
                Text("Close", color = ColorWhite, fontWeight = FontWeight.Bold)
            }
        }
        Surface(
            color = ColorCharcoal,
            shape = RoundedCornerShape(BigiSizes.RadiusMd),
            modifier = Modifier.weight(1f).fillMaxWidth()
        ) {
            LazyColumn(
                verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                modifier = Modifier.padding(BigiSpacing.md)
            ) {
                if (logs.isEmpty()) {
                    item { Text("No events recorded.", color = ColorWhite, fontFamily = FontFamily.Monospace, fontSize = 12.sp) }
                } else {
                    items(logs) { line ->
                        Text(text = line, color = ColorWhite, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                    }
                }
            }
        }
    }
}

@Composable
private fun PinDotRow(length: Int, totalSlots: Int) {
    val visibleSlots = maxOf(totalSlots, length)
    Row(
        horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier.padding(vertical = BigiSpacing.xs)
    ) {
        for (idx in 0 until visibleSlots) {
            val filled = idx < length
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .size(width = 32.dp, height = 36.dp)
                    .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                    .background(if (filled) ColorCharcoal else ColorWhite)
                    .border(1.5.dp, if (filled) ColorCharcoal else ColorSurfaceBorder, RoundedCornerShape(BigiSizes.RadiusSm))
            ) {
                if (filled) {
                    Text("*", color = ColorWhite, fontWeight = FontWeight.Black, fontSize = 18.sp)
                }
            }
        }
    }
}

@Composable
private fun StaffPinKeypad(
    enabled: Boolean,
    onDigit: (String) -> Unit,
    onBackspace: () -> Unit,
    onClear: () -> Unit
) {
    val rows = listOf(
        listOf("1", "2", "3"),
        listOf("4", "5", "6"),
        listOf("7", "8", "9"),
        listOf("CLR", "0", "DEL")
    )
    Column(verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs)) {
        rows.forEach { rowKeys ->
            Row(
                horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                modifier = Modifier.fillMaxWidth()
            ) {
                rowKeys.forEach { key ->
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .weight(1f)
                            .defaultMinSize(minHeight = 42.dp)
                            .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                            .background(ColorWhite)
                            .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                            .clickable(enabled = enabled) {
                                when (key) {
                                    "CLR" -> onClear()
                                    "DEL" -> onBackspace()
                                    else -> onDigit(key)
                                }
                            }
                    ) {
                        if (key == "DEL") {
                            Icon(
                                imageVector = Icons.AutoMirrored.Filled.Backspace,
                                contentDescription = "Backspace",
                                tint = ColorCharcoal,
                                modifier = Modifier.size(18.dp)
                            )
                        } else {
                            Text(
                                text = key,
                                fontWeight = FontWeight.Bold,
                                fontSize = if (key == "CLR") 12.sp else 16.sp,
                                color = if (key == "CLR") ColorDestructive else ColorCharcoal
                            )
                        }
                    }
                }
            }
        }
    }
}
