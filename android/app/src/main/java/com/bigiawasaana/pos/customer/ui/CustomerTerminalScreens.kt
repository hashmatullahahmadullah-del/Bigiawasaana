package com.bigiawasaana.pos.customer.ui

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Contactless
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.bigiawasaana.pos.customer.R
import com.bigiawasaana.pos.customer.model.*
import com.bigiawasaana.pos.customer.theme.*
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import java.util.EnumMap
import java.util.Locale

/**
 * BIGI AWASAANA CUSTOMER TERMINAL — JETPACK COMPOSE UI
 *
 * Dedicated landscape customer terminal for Google Pixel 8a.
 * Modern Flat UI: White & Ember Orange brand palette.
 * Zero box shadows, zero dark backgrounds, zero emojis.
 */

object QrCodeGenerator {
    fun generate(content: String, sizePx: Int = 512): ImageBitmap? {
        return try {
            val hints = EnumMap<EncodeHintType, Any>(EncodeHintType::class.java).apply {
                put(EncodeHintType.MARGIN, 1)
            }
            val bitMatrix = QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, sizePx, sizePx, hints)
            val bitmap = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888)
            for (x in 0 until sizePx) {
                for (y in 0 until sizePx) {
                    val color = if (bitMatrix[x, y]) android.graphics.Color.BLACK else android.graphics.Color.WHITE
                    bitmap.setPixel(x, y, color)
                }
            }
            bitmap.asImageBitmap()
        } catch (_: Exception) {
            null
        }
    }
}

@Composable
fun CustomerTerminalRoot(
    screenState: ScreenState,
    session: CheckoutSession?,
    remainingSeconds: Int,
    isOnline: Boolean,
    isPaired: Boolean = true,
    pairedRegisterId: String = "reg_front_01",
    pairingError: String? = null,
    isPairingLoading: Boolean = false,
    eligibleDrinks: List<EligibleDrink> = emptyList(),
    onOpenPairing: () -> Unit = {},
    onCancelPairing: () -> Unit = {},
    onSubmitPairingCode: (String) -> Unit = {},
    onSelectPromotionType: (PromotionRewardType) -> Unit = {},
    onSelectFreeDrink: (EligibleDrink) -> Unit = {},
    onSkipPromotion: () -> Unit = {},
    onCancelPromotion: () -> Unit = {},
    onProceedToOrder: () -> Unit = {},
    onBackToPromotion: () -> Unit = {},
    onSelectTip: (TipOption, String) -> Unit = { _, _ -> },
    onPay: () -> Unit = {},
    onEditOrder: () -> Unit = {},
    onProceedToTip: () -> Unit = {},
    onProceedToConfirmation: () -> Unit = {},
    onProceedToTap: () -> Unit = {},
    onSimulateNfcTap: (Boolean) -> Unit = {},
    onRetryPayment: () -> Unit = {},
    onProceedToReceipt: () -> Unit = {},
    onSelectReceipt: (ReceiptChoice, String) -> Unit = { _, _ -> },
    onResetToIdle: () -> Unit = {}
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(ColorWhite)
    ) {
        when {
            !isOnline -> DisconnectedScreen()
            screenState == ScreenState.PAIRING_CODE_ENTRY -> PairingCodeEntryScreen(
                errorMessage = pairingError,
                isLoading = isPairingLoading,
                onSubmit = onSubmitPairingCode,
                onCancel = onCancelPairing
            )
            screenState == ScreenState.WELCOME_IDLE -> WelcomeIdleScreen(
                isPaired = isPaired,
                pairedRegisterId = pairedRegisterId,
                onOpenPairing = onOpenPairing
            )
            screenState == ScreenState.WAITING_FOR_CASHIER -> WaitingForCashierScreen()
            screenState == ScreenState.SESSION_EXPIRED -> SessionExpiredScreen(onReset = onResetToIdle)
            session != null -> {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(ColorWhite)
                ) {
                    when (screenState) {
                        ScreenState.PROMOTION -> PromotionScreen(
                            session = session,
                            eligibleDrinks = eligibleDrinks,
                            onSelectType = onSelectPromotionType,
                            onSelectDrink = onSelectFreeDrink,
                            onSkip = onSkipPromotion,
                            onCancelPending = onCancelPromotion,
                            onContinue = onProceedToOrder
                        )
                        ScreenState.PAYMENT_PROCESSING -> PaymentProcessingScreen()
                        ScreenState.PAYMENT_SUCCESS -> PaymentSuccessScreen(
                            session = session,
                            onDone = onResetToIdle
                        )
                        ScreenState.PAYMENT_FAILURE -> PaymentFailureScreen(
                            session = session,
                            onRetry = onRetryPayment,
                            onCancel = onResetToIdle
                        )
                        ScreenState.RECEIPT_SELECTION -> ReceiptSelectionScreen(
                            onSelectReceipt = onSelectReceipt
                        )
                        else -> UnifiedCheckoutScreen(
                            session = session,
                            remainingSeconds = remainingSeconds,
                            onSelectTip = onSelectTip,
                            onPay = onPay,
                            onEditOrder = onEditOrder,
                            onBackToPromotion = onBackToPromotion
                        )
                    }
                }
            }
            else -> WelcomeIdleScreen(
                isPaired = isPaired,
                pairedRegisterId = pairedRegisterId,
                onOpenPairing = onOpenPairing
            )
        }
    }
}

// ─── TOP BAR COMPONENT ───────────────────────────────────────────────────────

@Composable
fun TerminalTopBar(
    orderType: String,
    remainingSeconds: Int
) {
    val mins = remainingSeconds / 60
    val secs = remainingSeconds % 60
    val timeFormatted = String.format(Locale.US, "%02d:%02d", mins, secs)

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(48.dp)
            .background(ColorWhite)
            .border(width = 1.dp, color = ColorSurfaceBorder)
            .padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Image(
                painter = painterResource(id = R.drawable.logo),
                contentDescription = "Logo",
                modifier = Modifier
                    .size(28.dp)
                    .clip(CircleShape)
            )
            Spacer(modifier = Modifier.width(8.dp))
            Text(
                text = "BIGI AWASAANA",
                color = ColorCharcoal,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 1.2.sp
            )
        }

        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(4.dp))
                    .background(ColorLightGray)
                    .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(4.dp))
                    .padding(horizontal = 8.dp, vertical = 3.dp)
            ) {
                Text(
                    text = orderType.replace("_", " ").uppercase(Locale.US),
                    color = ColorCharcoal,
                    fontSize = 10.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }

            Spacer(modifier = Modifier.width(10.dp))

            Text(
                text = timeFormatted,
                color = if (remainingSeconds < 60) ColorDestructive else ColorTextMuted,
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold
            )
        }
    }
}

// ─── SCREEN: WELCOME IDLE ───────────────────────────────────────────────────

@Composable
fun WelcomeIdleScreen(
    isPaired: Boolean = true,
    pairedRegisterId: String = "reg_front_01",
    onOpenPairing: () -> Unit = {}
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(ColorWhite)
            .padding(horizontal = 24.dp, vertical = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        // Official Bigi Awasaana Logo
        Image(
            painter = painterResource(id = R.drawable.logo),
            contentDescription = "Bigi Awasaana Official Logo",
            modifier = Modifier.size(110.dp)
        )

        Spacer(modifier = Modifier.height(14.dp))

        Text(
            text = "BIGI AWASAANA",
            color = ColorCharcoal,
            fontSize = 24.sp,
            fontWeight = FontWeight.ExtraBold,
            letterSpacing = 2.sp
        )

        Spacer(modifier = Modifier.height(4.dp))

        Text(
            text = "From the Silk Road, Only",
            color = ColorEmberOrange,
            fontSize = 14.sp,
            fontWeight = FontWeight.Bold
        )

        Spacer(modifier = Modifier.height(14.dp))

        // Ready & Connected Indicator
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .clip(RoundedCornerShape(4.dp))
                .background(Color(0xFFECFDF5))
                .border(1.dp, Color(0xFFA7F3D0), RoundedCornerShape(4.dp))
                .padding(horizontal = 12.dp, vertical = 5.dp)
                .clickable { onOpenPairing() }
        ) {
            Box(
                modifier = Modifier
                    .size(8.dp)
                    .clip(CircleShape)
                    .background(if (isPaired) ColorSuccess else ColorEmberOrange)
            )
            Spacer(modifier = Modifier.width(8.dp))
            Text(
                text = if (isPaired) "Ready • Connected to Register" else "Terminal Unpaired • Tap to Pair",
                color = if (isPaired) ColorSuccess else ColorEmberOrange,
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold
            )
        }

        Spacer(modifier = Modifier.height(10.dp))

        // Small staging badge
        Box(
            modifier = Modifier
                .clip(RoundedCornerShape(2.dp))
                .background(Color(0x11FF6A00))
                .border(1.dp, Color(0x33FF6A00), RoundedCornerShape(2.dp))
                .padding(horizontal = 8.dp, vertical = 2.dp)
        ) {
            Text(
                text = "STAGING • SQUARE SANDBOX",
                color = ColorEmberOrange,
                fontSize = 9.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 0.5.sp
            )
        }
    }
}

// ─── SCREEN: PAIRING CODE ENTRY ─────────────────────────────────────────────

@Composable
fun PairingCodeEntryScreen(
    errorMessage: String?,
    isLoading: Boolean,
    onSubmit: (String) -> Unit,
    onCancel: () -> Unit
) {
    var codeText by remember { mutableStateOf("") }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        // Environment Badge
        Box(
            modifier = Modifier
                .clip(RoundedCornerShape(2.dp))
                .background(Color(0x22FF6A00))
                .border(1.dp, ColorEmberOrange, RoundedCornerShape(2.dp))
                .padding(horizontal = 10.dp, vertical = 4.dp)
        ) {
            Text(
                text = "STAGING MODE • REGISTER PAIRING",
                color = ColorEmberOrange,
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 1.sp
            )
        }

        Spacer(modifier = Modifier.height(24.dp))

        Text(
            text = "Enter Pairing Code",
            color = ColorWhite,
            fontSize = 22.sp,
            fontWeight = FontWeight.Bold
        )

        Spacer(modifier = Modifier.height(8.dp))

        Text(
            text = "Click \"Pair Device\" on your Chromebook POS (http://localhost:5173/admin) and enter the 6-digit code shown on screen.",
            color = ColorTextMuted,
            fontSize = 12.sp,
            textAlign = TextAlign.Center,
            lineHeight = 18.sp
        )

        Spacer(modifier = Modifier.height(28.dp))

        // 6-digit numeric input
        OutlinedTextField(
            value = codeText,
            onValueChange = { input ->
                val digitsOnly = input.filter { it.isDigit() }
                if (digitsOnly.length <= 6) {
                    codeText = digitsOnly
                }
            },
            modifier = Modifier.fillMaxWidth(),
            textStyle = androidx.compose.ui.text.TextStyle(
                color = ColorWhite,
                fontSize = 32.sp,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
                letterSpacing = 8.sp
            ),
            placeholder = {
                Text(
                    text = "000000",
                    modifier = Modifier.fillMaxWidth(),
                    textAlign = TextAlign.Center,
                    color = Color(0xFF404040),
                    fontSize = 32.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 8.sp
                )
            },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            singleLine = true,
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = ColorEmberOrange,
                unfocusedBorderColor = ColorSurfaceBorder,
                focusedContainerColor = ColorSurface,
                unfocusedContainerColor = ColorSurface
            ),
            shape = RoundedCornerShape(4.dp)
        )

        if (errorMessage != null) {
            Spacer(modifier = Modifier.height(14.dp))
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(4.dp))
                    .background(Color(0x22EF4444))
                    .border(1.dp, ColorDestructive, RoundedCornerShape(4.dp))
                    .padding(10.dp)
            ) {
                Text(
                    text = errorMessage,
                    color = Color(0xFFFCA5A5),
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth()
                )
            }
        }

        Spacer(modifier = Modifier.height(24.dp))

        // Confirm button
        Button(
            onClick = { onSubmit(codeText) },
            enabled = codeText.length == 6 && !isLoading,
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = ColorEmberOrange,
                contentColor = ColorBlack,
                disabledContainerColor = Color(0xFF333333),
                disabledContentColor = Color(0xFF666666)
            ),
            shape = RoundedCornerShape(4.dp)
        ) {
            if (isLoading) {
                CircularProgressIndicator(
                    color = ColorBlack,
                    strokeWidth = 2.dp,
                    modifier = Modifier.size(20.dp)
                )
            } else {
                Text(
                    text = "CONFIRM PAIRING",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 1.sp
                )
            }
        }

        Spacer(modifier = Modifier.height(10.dp))

        OutlinedButton(
            onClick = onCancel,
            modifier = Modifier
                .fillMaxWidth()
                .height(44.dp),
            colors = ButtonDefaults.outlinedButtonColors(
                contentColor = ColorTextMuted
            ),
            border = androidx.compose.foundation.BorderStroke(1.dp, ColorSurfaceBorder),
            shape = RoundedCornerShape(4.dp)
        ) {
            Text(
                text = "CANCEL",
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold
            )
        }
    }
}

// ─── SCREEN: WAITING FOR CASHIER ────────────────────────────────────────────

@Composable
fun WaitingForCashierScreen() {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        CircularProgressIndicator(
            color = ColorEmberOrange,
            strokeWidth = 3.dp,
            modifier = Modifier.size(44.dp)
        )

        Spacer(modifier = Modifier.height(24.dp))

        Text(
            text = "Terminal Connected",
            color = ColorWhite,
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold
        )

        Spacer(modifier = Modifier.height(8.dp))

        Text(
            text = "Paired with Cashier Register. Ready to display order.",
            color = ColorTextMuted,
            fontSize = 13.sp,
            textAlign = TextAlign.Center
        )
    }
}

// ─── SCREEN: DEDICATED PROMOTION (SPECIAL OFFER & GOOGLE MAPS QR) ───────────

@Composable
fun PromotionScreen(
    session: CheckoutSession,
    eligibleDrinks: List<EligibleDrink>,
    onSelectType: (PromotionRewardType) -> Unit,
    onSelectDrink: (EligibleDrink) -> Unit,
    onSkip: () -> Unit,
    onCancelPending: () -> Unit,
    onContinue: () -> Unit
) {
    val promoState = session.promotionState
    val qrBitmap = remember {
        QrCodeGenerator.generate("https://g.page/r/CXEcJzTgaJCvEBE/review", 512)
    }
    val drinks = if (eligibleDrinks.isNotEmpty()) eligibleDrinks else listOf(
        EligibleDrink("kXWoq1hkNx4azjZcuuf0", "Bigi's Doogh", 4.99),
        EligibleDrink("dK5c0LLrWSIspnaykCGo", "Milk Tea - Chai", 2.49),
        EligibleDrink("umtvEZ6d98Rb4K0conY1", "Soft Drinks", 2.45),
        EligibleDrink("9LXen2r7xbZMFFk9MVxG", "Bottled Water", 0.99)
    )

    Row(
        modifier = Modifier
            .fillMaxSize()
            .background(ColorWhite)
            .padding(14.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        // LEFT COLUMN: Promotional Choices & Cashier Approval Status (weight 1.15f)
        Column(
            modifier = Modifier
                .weight(1.15f)
                .fillMaxHeight(),
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            Column {
                Text(
                    text = "A SPECIAL OFFER FOR YOU",
                    color = ColorCharcoal,
                    fontSize = 20.sp,
                    fontWeight = FontWeight.Black,
                    letterSpacing = 0.3.sp
                )

                Text(
                    text = "Choose an exclusive one-time promotional reward for your order:",
                    color = ColorTextMuted,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(top = 2.dp, bottom = 10.dp)
                )

                // 3 Choice Cards Row: $2 OFF, FREE DRINK, NO THANKS
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    // Option 1: $2 OFF
                    val is2OffSelected = promoState.selectedType == PromotionRewardType.DISCOUNT_2
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(64.dp)
                            .clip(RoundedCornerShape(6.dp))
                            .background(if (is2OffSelected) Color(0xFFFFF7ED) else ColorLightGray)
                            .border(
                                width = if (is2OffSelected) 2.dp else 1.dp,
                                color = if (is2OffSelected) ColorEmberOrange else ColorSurfaceBorder,
                                shape = RoundedCornerShape(6.dp)
                            )
                            .clickable { onSelectType(PromotionRewardType.DISCOUNT_2) }
                            .padding(horizontal = 8.dp, vertical = 6.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(
                                text = "\$2 OFF",
                                color = if (is2OffSelected) ColorEmberOrange else ColorCharcoal,
                                fontSize = 16.sp,
                                fontWeight = FontWeight.Black
                            )
                            Text(
                                text = "Order Discount",
                                color = if (is2OffSelected) ColorEmberOrange else ColorTextMuted,
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Medium
                            )
                        }
                    }

                    // Option 2: FREE DRINK
                    val isFreeDrinkSelected = promoState.selectedType == PromotionRewardType.FREE_DRINK
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(64.dp)
                            .clip(RoundedCornerShape(6.dp))
                            .background(if (isFreeDrinkSelected) Color(0xFFFFF7ED) else ColorLightGray)
                            .border(
                                width = if (isFreeDrinkSelected) 2.dp else 1.dp,
                                color = if (isFreeDrinkSelected) ColorEmberOrange else ColorSurfaceBorder,
                                shape = RoundedCornerShape(6.dp)
                            )
                            .clickable {
                                if (drinks.size == 1) {
                                    onSelectDrink(drinks.first())
                                } else {
                                    onSelectType(PromotionRewardType.FREE_DRINK)
                                }
                            }
                            .padding(horizontal = 8.dp, vertical = 6.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(
                                text = "FREE DRINK",
                                color = if (isFreeDrinkSelected) ColorEmberOrange else ColorCharcoal,
                                fontSize = 15.sp,
                                fontWeight = FontWeight.Black
                            )
                            Text(
                                text = if (promoState.selectedDrinkName.isNotBlank()) promoState.selectedDrinkName else "Pick 1 Beverage",
                                color = if (isFreeDrinkSelected) ColorEmberOrange else ColorTextMuted,
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Medium,
                                maxLines = 1
                            )
                        }
                    }

                    // Option 3: NO THANKS
                    Box(
                        modifier = Modifier
                            .weight(0.9f)
                            .height(64.dp)
                            .clip(RoundedCornerShape(6.dp))
                            .background(ColorWhite)
                            .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(6.dp))
                            .clickable { onSkip() }
                            .padding(horizontal = 8.dp, vertical = 6.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(
                                text = "NO THANKS",
                                color = ColorTextMuted,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Bold
                            )
                            Text(
                                text = "Skip to Order",
                                color = ColorTextMuted,
                                fontSize = 10.sp
                            )
                        }
                    }
                }

                // If FREE DRINK is selected, show drink choices
                if (promoState.selectedType == PromotionRewardType.FREE_DRINK) {
                    Spacer(modifier = Modifier.height(8.dp))
                    Text(
                        text = "Select your complimentary beverage:",
                        color = ColorCharcoal,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        drinks.forEach { drink ->
                            val isChosen = promoState.selectedDrinkId == drink.id
                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .height(48.dp)
                                    .clip(RoundedCornerShape(4.dp))
                                    .background(if (isChosen) ColorEmberOrange else ColorLightGray)
                                    .border(
                                        1.dp,
                                        if (isChosen) ColorEmberOrange else ColorSurfaceBorder,
                                        RoundedCornerShape(4.dp)
                                    )
                                    .clickable { onSelectDrink(drink) }
                                    .padding(4.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                    Text(
                                        text = drink.name,
                                        color = if (isChosen) ColorWhite else ColorCharcoal,
                                        fontSize = 10.sp,
                                        fontWeight = FontWeight.Bold,
                                        maxLines = 1
                                    )
                                    Text(
                                        text = "\$0.00",
                                        color = if (isChosen) ColorWhite else Color(0xFF16A34A),
                                        fontSize = 10.sp,
                                        fontWeight = FontWeight.Black
                                    )
                                }
                            }
                        }
                    }
                }

                Spacer(modifier = Modifier.height(10.dp))

                // APPROVAL STATUS CARD
                when (promoState.approvalStatus) {
                    PromotionApprovalStatus.PENDING_APPROVAL -> {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(6.dp))
                                .background(Color(0xFFFFFBEB))
                                .border(1.dp, Color(0xFFF59E0B), RoundedCornerShape(6.dp))
                                .padding(10.dp)
                        ) {
                            Column {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        CircularProgressIndicator(
                                            modifier = Modifier.size(16.dp),
                                            color = Color(0xFFD97706),
                                            strokeWidth = 2.dp
                                        )
                                        Spacer(modifier = Modifier.width(8.dp))
                                        Text(
                                            text = "Waiting for Cashier Approval...",
                                            color = Color(0xFFB45309),
                                            fontSize = 13.sp,
                                            fontWeight = FontWeight.Bold
                                        )
                                    }

                                    OutlinedButton(
                                        onClick = onCancelPending,
                                        modifier = Modifier.height(30.dp),
                                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 0.dp),
                                        border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFFD97706)),
                                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFB45309))
                                    ) {
                                        Text(text = "Cancel & Skip", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                    }
                                }

                                Text(
                                    text = if (promoState.selectedType == PromotionRewardType.FREE_DRINK)
                                        "Requested: Free ${promoState.selectedDrinkName}. Cashier is confirming on register."
                                    else
                                        "Requested: \$2.00 Off. Cashier is confirming on register.",
                                    color = Color(0xFF92400E),
                                    fontSize = 11.sp,
                                    modifier = Modifier.padding(top = 4.dp)
                                )
                            }
                        }
                    }

                    PromotionApprovalStatus.APPROVED -> {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(6.dp))
                                .background(Color(0xFFF0FDF4))
                                .border(1.dp, Color(0xFF16A34A), RoundedCornerShape(6.dp))
                                .padding(10.dp)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Icon(
                                            imageVector = Icons.Default.Check,
                                            contentDescription = "Approved",
                                            tint = Color(0xFF16A34A),
                                            modifier = Modifier.size(18.dp)
                                        )
                                        Spacer(modifier = Modifier.width(6.dp))
                                        Text(
                                            text = "Reward Approved by Cashier!",
                                            color = Color(0xFF15803D),
                                            fontSize = 13.sp,
                                            fontWeight = FontWeight.Bold
                                        )
                                    }
                                    Text(
                                        text = if (promoState.selectedType == PromotionRewardType.FREE_DRINK)
                                            "+ Free ${promoState.selectedDrinkName} added to your order"
                                        else
                                            "+ \$2.00 promotional discount applied to your order",
                                        color = Color(0xFF166534),
                                        fontSize = 11.sp,
                                        modifier = Modifier.padding(top = 2.dp)
                                    )
                                }

                                Button(
                                    onClick = onContinue,
                                    modifier = Modifier.height(38.dp),
                                    colors = ButtonDefaults.buttonColors(containerColor = ColorEmberOrange),
                                    shape = RoundedCornerShape(4.dp)
                                ) {
                                    Text(text = "Continue to Order ➔", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                }
                            }
                        }
                    }

                    PromotionApprovalStatus.REJECTED -> {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(6.dp))
                                .background(Color(0xFFFEF2F2))
                                .border(1.dp, Color(0xFFDC2626), RoundedCornerShape(6.dp))
                                .padding(10.dp)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Icon(
                                            imageVector = Icons.Default.Close,
                                            contentDescription = "Declined",
                                            tint = Color(0xFFDC2626),
                                            modifier = Modifier.size(18.dp)
                                        )
                                        Spacer(modifier = Modifier.width(6.dp))
                                        Text(
                                            text = "Promotion Declined by Cashier",
                                            color = Color(0xFFB91C1C),
                                            fontSize = 13.sp,
                                            fontWeight = FontWeight.Bold
                                        )
                                    }
                                    Text(
                                        text = promoState.rejectionMessage.ifEmpty { "You can choose another option or continue without reward." },
                                        color = Color(0xFF991B1B),
                                        fontSize = 11.sp,
                                        modifier = Modifier.padding(top = 2.dp)
                                    )
                                }

                                OutlinedButton(
                                    onClick = onSkip,
                                    modifier = Modifier.height(34.dp),
                                    border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFFDC2626)),
                                    colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFB91C1C))
                                ) {
                                    Text(text = "Continue ➔", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                }
                            }
                        }
                    }

                    else -> {
                        // IDLE state before selection
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(6.dp))
                                .background(ColorLightGray)
                                .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(6.dp))
                                .padding(10.dp)
                        ) {
                            Text(
                                text = "Select an offer above, or tap 'No Thanks' to review your order directly.",
                                color = ColorTextMuted,
                                fontSize = 11.sp,
                                textAlign = TextAlign.Center,
                                modifier = Modifier.fillMaxWidth()
                            )
                        }
                    }
                }
            }

            // Bottom skip bar
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "One reward per order • In-store promotion",
                    color = ColorTextMuted,
                    fontSize = 10.sp
                )

                Button(
                    onClick = {
                        if (promoState.approvalStatus == PromotionApprovalStatus.APPROVED) {
                            onContinue()
                        } else {
                            onSkip()
                        }
                    },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (promoState.approvalStatus == PromotionApprovalStatus.APPROVED) ColorEmberOrange else ColorCharcoal
                    ),
                    shape = RoundedCornerShape(4.dp),
                    modifier = Modifier.height(36.dp)
                ) {
                    Text(
                        text = if (promoState.approvalStatus == PromotionApprovalStatus.APPROVED) "View Order & Pay ➔" else "Skip to Order ➔",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold
                    )
                }
            }
        }

        // RIGHT COLUMN: Google Review QR Code Card (weight 0.85f)
        Column(
            modifier = Modifier
                .weight(0.85f)
                .fillMaxHeight()
                .clip(RoundedCornerShape(8.dp))
                .background(ColorLightGray)
                .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(8.dp))
                .padding(12.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text(
                    text = "Share Your Experience on Google",
                    color = ColorCharcoal,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                    textAlign = TextAlign.Center
                )

                Spacer(modifier = Modifier.height(8.dp))

                Box(
                    modifier = Modifier
                        .size(175.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .background(ColorWhite)
                        .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(6.dp))
                        .padding(6.dp),
                    contentAlignment = Alignment.Center
                ) {
                    if (qrBitmap != null) {
                        Image(
                            bitmap = qrBitmap,
                            contentDescription = "Official Google Review QR Code",
                            modifier = Modifier.fillMaxSize()
                        )
                    } else {
                        // Fallback drawable if zxing generation fails
                        Image(
                            painter = painterResource(id = R.drawable.google_review_qr),
                            contentDescription = "Official Google Review QR Code",
                            modifier = Modifier.fillMaxSize()
                        )
                    }
                }

                Spacer(modifier = Modifier.height(8.dp))

                Text(
                    text = "Scan with your phone camera to view Bigi Awasaana on Google Maps.",
                    color = ColorTextMuted,
                    fontSize = 10.sp,
                    textAlign = TextAlign.Center,
                    lineHeight = 13.sp
                )
            }

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(4.dp))
                    .background(ColorWhite)
                    .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(4.dp))
                    .padding(vertical = 4.dp, horizontal = 6.dp),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = "Optional • No review required for reward",
                    color = ColorTextMuted,
                    fontSize = 9.sp,
                    fontWeight = FontWeight.SemiBold,
                    textAlign = TextAlign.Center
                )
            }
        }
    }
}

// ─── SCREEN: UNIFIED CHECKOUT (ORDER + TIP ON ONE SCREEN) ─────────────────

@Composable
fun UnifiedCheckoutScreen(
    session: CheckoutSession,
    remainingSeconds: Int = 480,
    onSelectTip: (TipOption, String) -> Unit,
    onPay: () -> Unit,
    onEditOrder: () -> Unit,
    onBackToPromotion: () -> Unit = {}
) {
    var customTipText by remember { mutableStateOf(session.customTipInput) }
    var isEditingCustom by remember { mutableStateOf(session.selectedTipOption == TipOption.CUSTOM) }
    var editRequested by remember { mutableStateOf(false) }
    val focusManager = LocalFocusManager.current

    val subtotal = session.financials.discountedSubtotal
    val tax = session.financials.salesTax
    val tip = session.financials.tipAmount
    val grandTotal = session.financials.grandTotal

    // Detect on-screen keyboard in landscape mode
    val isKeyboardOpen = WindowInsets.ime.asPaddingValues().calculateBottomPadding() > 0.dp

    Row(
        modifier = Modifier
            .fillMaxSize()
            .background(ColorWhite)
            .padding(horizontal = 14.dp, vertical = if (isKeyboardOpen) 6.dp else 12.dp)
            .imePadding(),
        horizontalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        // LEFT COLUMN: "Your Order", Scrollable Line Items, "Edit Order" & "Back"
        Column(
            modifier = Modifier
                .weight(1.15f)
                .fillMaxHeight(),
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = "Your Order",
                        color = ColorCharcoal,
                        fontSize = if (isKeyboardOpen) 15.sp else 18.sp,
                        fontWeight = FontWeight.Bold
                    )
                    val mins = remainingSeconds / 60
                    val secs = remainingSeconds % 60
                    Text(
                        text = "${session.lines.sumOf { it.quantity }} items • ${String.format(Locale.US, "%02d:%02d", mins, secs)}",
                        color = ColorTextMuted,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }

                // If promotional reward is applied or pending, display badge
                if (session.promotionState.approvalStatus == PromotionApprovalStatus.APPROVED || session.appliedRewardLabel.isNotBlank()) {
                    Spacer(modifier = Modifier.height(4.dp))
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(4.dp))
                            .background(Color(0xFFF0FDF4))
                            .border(1.dp, Color(0xFF16A34A), RoundedCornerShape(4.dp))
                            .padding(horizontal = 8.dp, vertical = 4.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(
                                    imageVector = Icons.Default.Check,
                                    contentDescription = "Reward",
                                    tint = Color(0xFF16A34A),
                                    modifier = Modifier.size(14.dp)
                                )
                                Spacer(modifier = Modifier.width(4.dp))
                                Text(
                                    text = "REWARD APPLIED",
                                    color = Color(0xFF15803D),
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                            Text(
                                text = session.appliedRewardLabel.ifEmpty { "\$2.00 OFF" },
                                color = Color(0xFF15803D),
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }
                } else if (session.promotionState.approvalStatus == PromotionApprovalStatus.PENDING_APPROVAL) {
                    Spacer(modifier = Modifier.height(4.dp))
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(4.dp))
                            .background(Color(0xFFFFFBEB))
                            .border(1.dp, Color(0xFFF59E0B), RoundedCornerShape(4.dp))
                            .padding(horizontal = 8.dp, vertical = 4.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(
                                text = "⏳ Reward Pending Cashier Approval",
                                color = Color(0xFFB45309),
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Bold
                            )
                            Text(
                                text = if (session.promotionState.selectedType == PromotionRewardType.FREE_DRINK) "Free Drink" else "\$2.00 OFF",
                                color = Color(0xFFB45309),
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }
                }

                Spacer(modifier = Modifier.height(6.dp))

                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(1f)
                        .clip(RoundedCornerShape(4.dp))
                        .background(ColorLightGray)
                        .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(4.dp))
                        .padding(if (isKeyboardOpen) 6.dp else 10.dp),
                    verticalArrangement = Arrangement.spacedBy(if (isKeyboardOpen) 4.dp else 8.dp)
                ) {
                    items(session.lines) { line ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.Top
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = "${line.quantity}x ${line.name}",
                                    color = ColorCharcoal,
                                    fontSize = if (isKeyboardOpen) 11.sp else 13.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                                if (line.modifiers.isNotEmpty()) {
                                    Text(
                                        text = line.modifiers.joinToString(", ") { it.name },
                                        color = ColorTextMuted,
                                        fontSize = if (isKeyboardOpen) 9.sp else 11.sp
                                    )
                                }
                                if (line.notes.isNotBlank()) {
                                    Text(
                                        text = line.notes,
                                        color = ColorEmberOrange,
                                        fontSize = 9.sp
                                    )
                                }
                            }
                            Text(
                                text = "\$${String.format(Locale.US, "%.2f", line.lineTotal)}",
                                color = if (line.lineTotal == 0.0) Color(0xFF16A34A) else ColorCharcoal,
                                fontSize = if (isKeyboardOpen) 11.sp else 13.sp,
                                fontWeight = FontWeight.Bold
                            )
                        }
                        HorizontalDivider(color = ColorSurfaceBorder, modifier = Modifier.padding(top = 4.dp))
                    }
                }
            }

            Spacer(modifier = Modifier.height(6.dp))

            // Action Buttons at bottom of left column: Back to Offer & Edit Order
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedButton(
                    onClick = {
                        focusManager.clearFocus()
                        onBackToPromotion()
                    },
                    modifier = Modifier
                        .weight(1f)
                        .height(if (isKeyboardOpen) 32.dp else 38.dp),
                    border = androidx.compose.foundation.BorderStroke(1.dp, ColorSurfaceBorder),
                    shape = RoundedCornerShape(4.dp),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = ColorCharcoal)
                ) {
                    Text(
                        text = "⮜ Reward Offer",
                        fontSize = if (isKeyboardOpen) 10.sp else 12.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }

                OutlinedButton(
                    onClick = {
                        editRequested = true
                        focusManager.clearFocus()
                        onEditOrder()
                    },
                    modifier = Modifier
                        .weight(1.2f)
                        .height(if (isKeyboardOpen) 32.dp else 38.dp),
                    border = androidx.compose.foundation.BorderStroke(
                        1.dp,
                        if (editRequested) ColorEmberOrange else ColorSurfaceBorder
                    ),
                    shape = RoundedCornerShape(4.dp),
                    colors = ButtonDefaults.outlinedButtonColors(
                        contentColor = if (editRequested) ColorEmberOrange else ColorCharcoal
                    )
                ) {
                    Text(
                        text = if (editRequested) "Cashier Will Help" else "Edit Order",
                        fontSize = if (isKeyboardOpen) 10.sp else 12.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }
        }

        // RIGHT COLUMN: Tip, Totals Breakdown, "Pay $XX.XX" Button (Always reachable in landscape)
        Column(
            modifier = Modifier
                .weight(0.95f)
                .fillMaxHeight()
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            Column {
                Text(
                    text = "Tip",
                    color = ColorCharcoal,
                    fontSize = if (isKeyboardOpen) 13.sp else 15.sp,
                    fontWeight = FontWeight.Bold
                )

                Spacer(modifier = Modifier.height(4.dp))

                // Tip Presets Grid (Row 1: No Tip, 10%, 15% | Row 2: 20%, Custom)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    listOf(
                        TipOption.NO_TIP to 0.0,
                        TipOption.TIP_10 to (subtotal * 0.10),
                        TipOption.TIP_15 to (subtotal * 0.15)
                    ).forEach { (opt, amount) ->
                        val isSelected = session.selectedTipOption == opt && !isEditingCustom
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .height(if (isKeyboardOpen) 38.dp else 46.dp)
                                .clip(RoundedCornerShape(4.dp))
                                .background(if (isSelected) ColorEmberOrange else ColorLightGray)
                                .border(1.dp, if (isSelected) ColorEmberOrange else ColorSurfaceBorder, RoundedCornerShape(4.dp))
                                .clickable {
                                    isEditingCustom = false
                                    focusManager.clearFocus()
                                    onSelectTip(opt, "")
                                }
                                .padding(2.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                Text(
                                    text = opt.label,
                                    color = if (isSelected) ColorWhite else ColorCharcoal,
                                    fontSize = if (isKeyboardOpen) 10.sp else 12.sp,
                                    fontWeight = FontWeight.Bold
                                )
                                if (opt != TipOption.NO_TIP && !isKeyboardOpen) {
                                    Text(
                                        text = "\$${String.format(Locale.US, "%.2f", amount)}",
                                        color = if (isSelected) ColorWhite else ColorTextMuted,
                                        fontSize = 9.sp,
                                        fontWeight = FontWeight.Medium
                                    )
                                }
                            }
                        }
                    }
                }

                Spacer(modifier = Modifier.height(4.dp))

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    val is20Selected = session.selectedTipOption == TipOption.TIP_20 && !isEditingCustom
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(if (isKeyboardOpen) 38.dp else 46.dp)
                            .clip(RoundedCornerShape(4.dp))
                            .background(if (is20Selected) ColorEmberOrange else ColorLightGray)
                            .border(1.dp, if (is20Selected) ColorEmberOrange else ColorSurfaceBorder, RoundedCornerShape(4.dp))
                            .clickable {
                                isEditingCustom = false
                                focusManager.clearFocus()
                                onSelectTip(TipOption.TIP_20, "")
                            }
                            .padding(2.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(
                                text = "20%",
                                color = if (is20Selected) ColorWhite else ColorCharcoal,
                                fontSize = if (isKeyboardOpen) 10.sp else 12.sp,
                                fontWeight = FontWeight.Bold
                            )
                            if (!isKeyboardOpen) {
                                Text(
                                    text = "\$${String.format(Locale.US, "%.2f", subtotal * 0.20)}",
                                    color = if (is20Selected) ColorWhite else ColorTextMuted,
                                    fontSize = 9.sp,
                                    fontWeight = FontWeight.Medium
                                )
                            }
                        }
                    }

                    val isCustomSelected = isEditingCustom || session.selectedTipOption == TipOption.CUSTOM
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(if (isKeyboardOpen) 38.dp else 46.dp)
                            .clip(RoundedCornerShape(4.dp))
                            .background(if (isCustomSelected) ColorEmberOrange else ColorLightGray)
                            .border(1.dp, if (isCustomSelected) ColorEmberOrange else ColorSurfaceBorder, RoundedCornerShape(4.dp))
                            .clickable {
                                isEditingCustom = true
                            }
                            .padding(2.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = if (session.selectedTipOption == TipOption.CUSTOM && session.customTipInput.isNotBlank())
                                "Custom (\$${session.customTipInput})"
                            else
                                "Custom",
                            color = if (isCustomSelected) ColorWhite else ColorCharcoal,
                            fontSize = if (isKeyboardOpen) 10.sp else 12.sp,
                            fontWeight = FontWeight.Bold
                        )
                    }
                }

                // Inline Custom Tip Input Row
                if (isEditingCustom) {
                    Spacer(modifier = Modifier.height(4.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        OutlinedTextField(
                            value = customTipText,
                            onValueChange = { input ->
                                val clean = input.filter { it.isDigit() || it == '.' }
                                customTipText = clean
                                if (clean.isNotBlank()) {
                                    onSelectTip(TipOption.CUSTOM, clean)
                                }
                            },
                            placeholder = { Text("0.00", fontSize = 11.sp) },
                            prefix = { Text("$", fontSize = 11.sp, color = ColorCharcoal) },
                            keyboardOptions = KeyboardOptions(
                                keyboardType = KeyboardType.Decimal,
                                imeAction = ImeAction.Done
                            ),
                            keyboardActions = KeyboardActions(
                                onDone = {
                                    focusManager.clearFocus()
                                }
                            ),
                            singleLine = true,
                            modifier = Modifier
                                .weight(1f)
                                .height(40.dp),
                            colors = OutlinedTextFieldDefaults.colors(
                                focusedBorderColor = ColorEmberOrange,
                                unfocusedBorderColor = ColorSurfaceBorder,
                                focusedContainerColor = ColorWhite,
                                unfocusedContainerColor = ColorWhite
                            ),
                            shape = RoundedCornerShape(4.dp)
                        )

                        TextButton(
                            onClick = {
                                isEditingCustom = false
                                customTipText = ""
                                focusManager.clearFocus()
                                onSelectTip(TipOption.NO_TIP, "")
                            },
                            modifier = Modifier.height(40.dp)
                        ) {
                            Text("Clear", color = ColorTextMuted, fontSize = 11.sp)
                        }
                    }
                }

                Spacer(modifier = Modifier.height(6.dp))

                // Breakdown Card: full when keyboard closed, compact when keyboard open
                if (isKeyboardOpen) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(4.dp))
                            .background(ColorLightGray)
                            .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(4.dp))
                            .padding(horizontal = 8.dp, vertical = 6.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(text = "Total (incl. tax & tip)", color = ColorTextMuted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                        Text(
                            text = "\$${String.format(Locale.US, "%.2f", grandTotal)}",
                            color = ColorCharcoal,
                            fontSize = 16.sp,
                            fontWeight = FontWeight.ExtraBold
                        )
                    }
                } else {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(4.dp))
                            .background(ColorLightGray)
                            .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(4.dp))
                            .padding(8.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(text = "Subtotal", color = ColorTextMuted, fontSize = 11.sp)
                            Text(text = "\$${String.format(Locale.US, "%.2f", session.financials.baseSubtotal)}", color = ColorCharcoal, fontSize = 11.sp)
                        }
                        if (session.financials.discountCents > 0) {
                            Spacer(modifier = Modifier.height(2.dp))
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Text(text = "Discount (\$2.00 OFF)", color = Color(0xFF16A34A), fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                                Text(text = "-\$${String.format(Locale.US, "%.2f", session.financials.discountTotal)}", color = Color(0xFF16A34A), fontSize = 11.sp, fontWeight = FontWeight.Bold)
                            }
                        }
                        Spacer(modifier = Modifier.height(2.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(text = "Tax (10.25%)", color = ColorTextMuted, fontSize = 11.sp)
                            Text(text = "\$${String.format(Locale.US, "%.2f", tax)}", color = ColorCharcoal, fontSize = 11.sp)
                        }
                        if (tip > 0) {
                            Spacer(modifier = Modifier.height(2.dp))
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Text(text = "Tip", color = ColorTextMuted, fontSize = 11.sp)
                                Text(text = "\$${String.format(Locale.US, "%.2f", tip)}", color = ColorSuccess, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                            }
                        }
                        HorizontalDivider(color = ColorSurfaceBorder, modifier = Modifier.padding(vertical = 4.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(text = "Total", color = ColorCharcoal, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                            Text(
                                text = "\$${String.format(Locale.US, "%.2f", grandTotal)}",
                                color = ColorCharcoal,
                                fontSize = 18.sp,
                                fontWeight = FontWeight.ExtraBold
                            )
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(6.dp))

            // Prominent "Pay $XX.XX" Button (ALWAYS reachable and visible)
            Button(
                onClick = {
                    focusManager.clearFocus()
                    onPay()
                },
                modifier = Modifier
                    .fillMaxWidth()
                    .height(if (isKeyboardOpen) 46.dp else 50.dp),
                shape = RoundedCornerShape(4.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = ColorEmberOrange,
                    contentColor = ColorWhite
                )
            ) {
                Text(
                    text = "Pay \$${String.format(Locale.US, "%.2f", grandTotal)}",
                    fontSize = if (isKeyboardOpen) 15.sp else 17.sp,
                    fontWeight = FontWeight.ExtraBold,
                    letterSpacing = 0.5.sp
                )
            }
        }
    }
}

// ─── SCREEN: PAYMENT PROCESSING ─────────────────────────────────────────────

@Composable
fun PaymentProcessingScreen() {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        CircularProgressIndicator(
            color = ColorEmberOrange,
            strokeWidth = 3.dp,
            modifier = Modifier.size(56.dp)
        )

        Spacer(modifier = Modifier.height(24.dp))

        Text(
            text = "Authorizing Payment...",
            color = ColorCharcoal,
            fontSize = 20.sp,
            fontWeight = FontWeight.Bold
        )

        Spacer(modifier = Modifier.height(8.dp))

        Text(
            text = "Please hold card steady against the device.",
            color = ColorTextMuted,
            fontSize = 13.sp
        )
    }
}

// ─── SCREEN: PAYMENT SUCCESS ────────────────────────────────────────────────

@Composable
fun PaymentSuccessScreen(
    session: CheckoutSession,
    onDone: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 48.dp, vertical = 24.dp),
        horizontalArrangement = Arrangement.spacedBy(32.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        // Left Column: Official Logo, Checkmark, Status
        Column(
            modifier = Modifier
                .weight(1f)
                .fillMaxHeight(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                Image(
                    painter = painterResource(id = R.drawable.logo),
                    contentDescription = "Bigi Awasaana Logo",
                    modifier = Modifier
                        .size(64.dp)
                        .clip(CircleShape)
                )
                Box(
                    modifier = Modifier
                        .size(56.dp)
                        .clip(CircleShape)
                        .background(Color(0xFFECFDF5))
                        .border(2.dp, ColorSuccess, CircleShape),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Default.Check,
                        contentDescription = "Success",
                        tint = ColorSuccess,
                        modifier = Modifier.size(32.dp)
                    )
                }
            }

            Spacer(modifier = Modifier.height(16.dp))

            Text(
                text = "Payment Approved",
                color = ColorCharcoal,
                fontSize = 24.sp,
                fontWeight = FontWeight.ExtraBold
            )

            Spacer(modifier = Modifier.height(6.dp))

            Text(
                text = "Visa ending in 4242 • Contactless",
                color = ColorTextMuted,
                fontSize = 13.sp
            )
        }

        // Right Column: Final Amount & Functional DONE Button
        Column(
            modifier = Modifier
                .weight(1f)
                .fillMaxHeight(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(6.dp))
                    .background(ColorLightGray)
                    .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(6.dp))
                    .padding(vertical = 16.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Text(
                    text = "AMOUNT PAID",
                    color = ColorTextMuted,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 1.sp
                )
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = "\$${String.format(Locale.US, "%.2f", session.calculatedGrandTotalCents / 100.0)}",
                    color = ColorSuccess,
                    fontSize = 32.sp,
                    fontWeight = FontWeight.Black
                )
            }

            Spacer(modifier = Modifier.height(20.dp))

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(52.dp)
                    .clip(RoundedCornerShape(6.dp))
                    .background(ColorEmberOrange)
                    .clickable { onDone() },
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = "DONE",
                    color = ColorWhite,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.ExtraBold,
                    letterSpacing = 1.sp
                )
            }
        }
    }
}

// ─── SCREEN: PAYMENT FAILURE ────────────────────────────────────────────────

@Composable
fun PaymentFailureScreen(
    session: CheckoutSession,
    onRetry: () -> Unit,
    onCancel: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Box(
            modifier = Modifier
                .size(72.dp)
                .clip(RoundedCornerShape(36.dp))
                .background(Color(0xFFFEF2F2))
                .border(2.dp, ColorDestructive, RoundedCornerShape(36.dp)),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                imageVector = Icons.Default.Close,
                contentDescription = "Declined",
                tint = ColorDestructive,
                modifier = Modifier.size(40.dp)
            )
        }

        Spacer(modifier = Modifier.height(20.dp))

        Text(
            text = "Payment Declined",
            color = ColorCharcoal,
            fontSize = 22.sp,
            fontWeight = FontWeight.Bold
        )

        Spacer(modifier = Modifier.height(8.dp))

        Text(
            text = session.paymentErrorReason.ifEmpty { "Transaction was declined by card issuer." },
            color = ColorTextMuted,
            fontSize = 13.sp,
            textAlign = TextAlign.Center
        )

        Spacer(modifier = Modifier.height(36.dp))

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp)
                .clip(RoundedCornerShape(6.dp))
                .background(ColorEmberOrange)
                .clickable { onRetry() },
            contentAlignment = Alignment.Center
        ) {
            Text(
                text = "TRY AGAIN",
                color = ColorWhite,
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold
            )
        }

        Spacer(modifier = Modifier.height(10.dp))

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp)
                .clip(RoundedCornerShape(6.dp))
                .background(ColorLightGray)
                .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(6.dp))
                .clickable { onCancel() },
            contentAlignment = Alignment.Center
        ) {
            Text(
                text = "CANCEL",
                color = ColorCharcoal,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold
            )
        }
    }
}

// ─── SCREEN: RECEIPT SELECTION ──────────────────────────────────────────────

@Composable
fun ReceiptSelectionScreen(
    onSelectReceipt: (ReceiptChoice, String) -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Text(
            text = "How would you like your receipt?",
            color = ColorCharcoal,
            fontSize = 20.sp,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center
        )

        Spacer(modifier = Modifier.height(28.dp))

        listOf(
            ReceiptChoice.SMS to "SMS Text Message",
            ReceiptChoice.EMAIL to "Email Receipt",
            ReceiptChoice.PRINT to "Print Paper Receipt",
            ReceiptChoice.NONE to "No Receipt"
        ).forEach { (choice, label) ->
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(54.dp)
                    .clip(RoundedCornerShape(6.dp))
                    .background(ColorLightGray)
                    .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(6.dp))
                    .clickable { onSelectReceipt(choice, "") },
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = label,
                    color = if (choice == ReceiptChoice.NONE) ColorTextMuted else ColorCharcoal,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }
            Spacer(modifier = Modifier.height(10.dp))
        }
    }
}

// ─── SCREEN: DISCONNECTED ───────────────────────────────────────────────────

@Composable
fun DisconnectedScreen() {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Icon(
            imageVector = Icons.Default.Warning,
            contentDescription = "Warning",
            tint = ColorDestructive,
            modifier = Modifier.size(56.dp)
        )

        Spacer(modifier = Modifier.height(20.dp))

        Text(
            text = "Connection Offline",
            color = ColorCharcoal,
            fontSize = 20.sp,
            fontWeight = FontWeight.Bold
        )

        Spacer(modifier = Modifier.height(8.dp))

        Text(
            text = "Reconnecting to cashier register network...",
            color = ColorTextMuted,
            fontSize = 13.sp,
            textAlign = TextAlign.Center
        )
    }
}

// ─── SCREEN: SESSION EXPIRED ────────────────────────────────────────────────

@Composable
fun SessionExpiredScreen(onReset: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Icon(
            imageVector = Icons.Default.Warning,
            contentDescription = "Expired",
            tint = ColorEmberOrange,
            modifier = Modifier.size(56.dp)
        )

        Spacer(modifier = Modifier.height(20.dp))

        Text(
            text = "Session Timed Out",
            color = ColorCharcoal,
            fontSize = 22.sp,
            fontWeight = FontWeight.Bold
        )

        Spacer(modifier = Modifier.height(8.dp))

        Text(
            text = "Checkout session expired after 8 minutes of inactivity to protect your order.",
            color = ColorTextMuted,
            fontSize = 13.sp,
            textAlign = TextAlign.Center
        )

        Spacer(modifier = Modifier.height(32.dp))

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp)
                .clip(RoundedCornerShape(6.dp))
                .background(ColorEmberOrange)
                .clickable { onReset() },
            contentAlignment = Alignment.Center
        ) {
            Text(
                text = "RETURN TO WELCOME SCREEN",
                color = ColorWhite,
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold
            )
        }
    }
}
