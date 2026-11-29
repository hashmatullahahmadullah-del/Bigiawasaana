package com.bigiawasaana.pos.customer.ui

import android.graphics.Bitmap
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.automirrored.filled.Backspace
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Contactless
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.LocalDrink
import androidx.compose.material.icons.filled.LocalOffer
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.bigiawasaana.pos.customer.R
import com.bigiawasaana.pos.customer.model.*
import com.bigiawasaana.pos.customer.theme.*
import com.bigiawasaana.pos.design.BigiSizes
import com.bigiawasaana.pos.design.BigiSpacing
import com.bigiawasaana.pos.design.safeCutoutPadding
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import java.util.EnumMap
import java.util.Locale

/**
 * BIGI AWASAANA CUSTOMER TERMINAL V2 — JETPACK COMPOSE UI
 * Pure Flat #FFFFFF Canvas, High-Contrast Solid Brand Colors, Zero Admin Clutter,
 * Landscape Pixel 8a Checkout: IDLE -> OPTIONAL PROMOTION -> ORDER + TIP + PAY -> SQUARE PAYMENT -> PAYMENT APPROVED -> IDLE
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
    autoReturnSecondsLeft: Int?,
    customTipWarning: String?,
    isOnline: Boolean,
    pairingError: String? = null,
    isPairingLoading: Boolean = false,
    eligibleDrinks: List<EligibleDrink> = emptyList(),
    onLongPressStaffLock: () -> Unit = {},
    onCancelPairing: () -> Unit = {},
    onSubmitPairingCode: (String) -> Unit = {},
    onSelectPromotionType: (PromotionRewardType) -> Unit = {},
    onSelectFreeDrink: (EligibleDrink) -> Unit = {},
    onSkipPromotion: () -> Unit = {},
    onBackToPromotion: () -> Unit = {},
    onSelectTip: (TipOption, String) -> Unit = { _, _ -> },
    onPay: () -> Unit = {},
    onEditOrder: () -> Unit = {},
    onRetryPayment: () -> Unit = {},
    onResetToIdle: () -> Unit = {}
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(ColorWhite)
            .safeCutoutPadding()
    ) {
        when {
            !isOnline -> DisconnectedScreen(onLongPressStaffLock = onLongPressStaffLock)
            screenState == ScreenState.PAIRING_CODE_ENTRY -> PairingCodeEntryScreen(
                errorMessage = pairingError,
                isLoading = isPairingLoading,
                onSubmit = onSubmitPairingCode,
                onCancel = onCancelPairing
            )
            screenState == ScreenState.WELCOME_IDLE -> WelcomeIdleScreen(
                onLongPressStaffLock = onLongPressStaffLock
            )
            screenState == ScreenState.WAITING_FOR_CASHIER -> WelcomeIdleScreen(
                onLongPressStaffLock = onLongPressStaffLock
            )
            screenState == ScreenState.SESSION_EXPIRED -> WelcomeIdleScreen(
                onLongPressStaffLock = onLongPressStaffLock
            )
            session != null -> {
                when (screenState) {
                    ScreenState.PROMOTION -> PromotionScreen(
                        session = session,
                        eligibleDrinks = eligibleDrinks,
                        onSelectType = onSelectPromotionType,
                        onSelectDrink = onSelectFreeDrink,
                        onSkip = onSkipPromotion
                    )
                    ScreenState.PAYMENT_PROCESSING -> {
                        val splitTap = session.paymentLedger?.activeSplitTender?.totalToTapCents
                        PaymentProcessingScreen(
                            grandTotal = if (splitTap != null) splitTap / 100.0 else session.calculatedGrandTotalCents / 100.0
                        )
                    }
                    ScreenState.PARTIAL_PAYMENT_APPROVED -> PartialPaymentApprovedScreen(
                        session = session
                    )
                    ScreenState.PAYMENT_SUCCESS -> PaymentSuccessScreen(
                        session = session,
                        autoReturnSecondsLeft = autoReturnSecondsLeft,
                        onDone = onResetToIdle
                    )
                    ScreenState.PAYMENT_FAILURE -> PaymentFailureScreen(
                        session = session,
                        onRetry = onRetryPayment,
                        onCancel = onResetToIdle
                    )
                    else -> UnifiedCheckoutScreen(
                        session = session,
                        customTipWarning = customTipWarning,
                        onSelectTip = onSelectTip,
                        onPay = onPay,
                        onEditOrder = onEditOrder,
                        onBackToPromotion = onBackToPromotion
                    )
                }
            }
            else -> WelcomeIdleScreen(onLongPressStaffLock = onLongPressStaffLock)
        }
    }
}

// ─── SCREEN: MINIMAL WELCOME IDLE ───────────────────────────────────────────

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun WelcomeIdleScreen(
    onLongPressStaffLock: () -> Unit = {}
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(ColorWhite)
            .padding(BigiSpacing.lg)
    ) {
        // Discreet Staff Lock Icon (Top-End, 48dp target, deliberate long press only — quick tap does nothing)
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .align(Alignment.TopEnd)
                .size(BigiSizes.TouchTargetMin)
                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                .combinedClickable(
                    onClick = { /* Deliberately ignored for customers; requires long press */ },
                    onLongClick = onLongPressStaffLock
                )
        ) {
            Icon(
                imageVector = Icons.Default.Lock,
                contentDescription = "Staff Lock Hold",
                tint = ColorTextMuted,
                modifier = Modifier.size(18.dp)
            )
        }

        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
            modifier = Modifier.align(Alignment.Center)
        ) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .size(84.dp)
                    .clip(CircleShape)
                    .background(ColorEmberOrange)
            ) {
                Icon(
                    imageVector = Icons.Default.Contactless,
                    contentDescription = "Ready for Order",
                    tint = ColorWhite,
                    modifier = Modifier.size(46.dp)
                )
            }

            Spacer(modifier = Modifier.height(BigiSpacing.lg))

            Text(
                text = "Welcome",
                color = ColorCharcoal,
                fontSize = 30.sp,
                fontWeight = FontWeight.Black
            )

            Spacer(modifier = Modifier.height(BigiSpacing.xs))

            Text(
                text = "Your order will appear here automatically",
                color = ColorTextMuted,
                fontSize = 15.sp,
                fontWeight = FontWeight.Medium,
                textAlign = TextAlign.Center
            )
        }
    }
}

// ─── SCREEN: PAIRING CODE ENTRY (STAFF ACCESSIBLE) ──────────────────────────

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
            .background(ColorWhite)
            .padding(BigiSpacing.lg)
            .verticalScroll(rememberScrollState()),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Text(
            text = "Register Pairing",
            color = ColorCharcoal,
            fontSize = 22.sp,
            fontWeight = FontWeight.Black
        )

        Spacer(modifier = Modifier.height(BigiSpacing.xs))

        Text(
            text = "Enter the 6-digit code shown on the Cashier POS Pixel 8a screen.",
            color = ColorTextMuted,
            fontSize = 13.sp,
            textAlign = TextAlign.Center
        )

        Spacer(modifier = Modifier.height(BigiSpacing.md))

        OutlinedTextField(
            value = codeText,
            onValueChange = { input ->
                val digitsOnly = input.filter { it.isDigit() }
                if (digitsOnly.length <= 6) codeText = digitsOnly
            },
            modifier = Modifier
                .fillMaxWidth()
                .widthIn(max = 360.dp),
            textStyle = androidx.compose.ui.text.TextStyle(
                color = ColorCharcoal,
                fontSize = 28.sp,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
                letterSpacing = 8.sp
            ),
            placeholder = {
                Text(
                    text = "000000",
                    modifier = Modifier.fillMaxWidth(),
                    textAlign = TextAlign.Center,
                    color = ColorTextMuted,
                    fontSize = 28.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 8.sp
                )
            },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            singleLine = true,
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = ColorEmberOrangeDark,
                unfocusedBorderColor = ColorSurfaceBorder,
                focusedContainerColor = ColorWhite,
                unfocusedContainerColor = ColorWhite,
                focusedTextColor = ColorCharcoal,
                unfocusedTextColor = ColorCharcoal
            ),
            shape = RoundedCornerShape(BigiSizes.RadiusSm)
        )

        if (errorMessage != null) {
            Spacer(modifier = Modifier.height(BigiSpacing.sm))
            Box(
                modifier = Modifier
                    .widthIn(max = 420.dp)
                    .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                    .background(ColorDestructive)
                    .padding(BigiSpacing.sm)
            ) {
                Text(
                    text = errorMessage,
                    color = ColorWhite,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.Bold,
                    textAlign = TextAlign.Center
                )
            }
        }

        Spacer(modifier = Modifier.height(BigiSpacing.md))

        Row(
            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
            modifier = Modifier.widthIn(max = 420.dp)
        ) {
            OutlinedButton(
                onClick = onCancel,
                border = BorderStroke(1.dp, ColorCharcoal),
                shape = RoundedCornerShape(BigiSizes.RadiusSm),
                modifier = Modifier
                    .weight(1f)
                    .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
            ) {
                Text(text = "Cancel", color = ColorCharcoal, fontWeight = FontWeight.Bold)
            }

            Button(
                onClick = { onSubmit(codeText) },
                enabled = codeText.length == 6 && !isLoading,
                colors = ButtonDefaults.buttonColors(
                    containerColor = ColorOrangeAccessible,
                    contentColor = ColorWhite,
                    disabledContainerColor = ColorSurfaceBorder,
                    disabledContentColor = ColorTextMuted
                ),
                shape = RoundedCornerShape(BigiSizes.RadiusSm),
                modifier = Modifier
                    .weight(1f)
                    .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
            ) {
                Text(
                    text = if (isLoading) "Pairing..." else "Confirm Pairing",
                    fontWeight = FontWeight.Bold
                )
            }
        }
    }
}

// ─── SCREEN: OPTIONAL PROMOTION ──────────────────────────────────────────────

@Composable
fun PromotionScreen(
    session: CheckoutSession,
    eligibleDrinks: List<EligibleDrink>,
    onSelectType: (PromotionRewardType) -> Unit,
    onSelectDrink: (EligibleDrink) -> Unit,
    onSkip: () -> Unit
) {
    val context = LocalContext.current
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
    var showDrinkPicker by remember { mutableStateOf(promoState.selectedType == PromotionRewardType.FREE_DRINK) }

    Row(
        modifier = Modifier
            .fillMaxSize()
            .background(ColorWhite)
            .padding(BigiSpacing.lg),
        horizontalArrangement = Arrangement.spacedBy(BigiSpacing.lg)
    ) {
        // LEFT COLUMN: Clear Large Choices ($2 OFF, FREE DRINK, SKIP)
        Column(
            modifier = Modifier
                .weight(1.15f)
                .fillMaxHeight(),
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(BigiSpacing.md)) {
                Text(
                    text = "Choose an Offer",
                    color = ColorCharcoal,
                    fontSize = 24.sp,
                    fontWeight = FontWeight.Black
                )

                // Large Solid Offer Cards Row
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm)
                ) {
                    val is2Off = promoState.selectedType == PromotionRewardType.DISCOUNT_2
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .weight(1f)
                            .defaultMinSize(minHeight = 84.dp)
                            .clip(RoundedCornerShape(BigiSizes.RadiusMd))
                            .background(if (is2Off) ColorOrangeAccessible else ColorWhite)
                            .border(
                                width = 2.dp,
                                color = if (is2Off) ColorOrangeAccessible else ColorCharcoal,
                                shape = RoundedCornerShape(BigiSizes.RadiusMd)
                            )
                            .clickable { onSelectType(PromotionRewardType.DISCOUNT_2) }
                            .padding(BigiSpacing.sm)
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Icon(
                                imageVector = if (is2Off) Icons.Default.Check else Icons.Default.LocalOffer,
                                contentDescription = null,
                                tint = if (is2Off) ColorWhite else ColorOrangeAccessible,
                                modifier = Modifier.size(24.dp)
                            )
                            Spacer(modifier = Modifier.height(BigiSpacing.xs))
                            Text(
                                text = "\$2 OFF",
                                color = if (is2Off) ColorWhite else ColorCharcoal,
                                fontSize = 18.sp,
                                fontWeight = FontWeight.Black,
                                maxLines = 1
                            )
                        }
                    }

                    val isFreeDrink = showDrinkPicker || promoState.selectedType == PromotionRewardType.FREE_DRINK
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .weight(1f)
                            .defaultMinSize(minHeight = 84.dp)
                            .clip(RoundedCornerShape(BigiSizes.RadiusMd))
                            .background(if (isFreeDrink) ColorOrangeAccessible else ColorWhite)
                            .border(
                                width = 2.dp,
                                color = if (isFreeDrink) ColorOrangeAccessible else ColorCharcoal,
                                shape = RoundedCornerShape(BigiSizes.RadiusMd)
                            )
                            .clickable {
                                if (drinks.size == 1) {
                                    onSelectDrink(drinks.first())
                                } else {
                                    showDrinkPicker = true
                                }
                            }
                            .padding(BigiSpacing.sm)
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Icon(
                                imageVector = if (isFreeDrink) Icons.Default.Check else Icons.Default.LocalDrink,
                                contentDescription = null,
                                tint = if (isFreeDrink) ColorWhite else ColorOrangeAccessible,
                                modifier = Modifier.size(24.dp)
                            )
                            Spacer(modifier = Modifier.height(BigiSpacing.xs))
                            Text(
                                text = "FREE DRINK",
                                color = if (isFreeDrink) ColorWhite else ColorCharcoal,
                                fontSize = 16.sp,
                                fontWeight = FontWeight.Black,
                                maxLines = 1
                            )
                        }
                    }
                }

                // Multi-drink selector with real drink photographs
                if (showDrinkPicker && drinks.size > 1) {
                    Text(
                        text = "Pick 1 Free Drink",
                        color = ColorCharcoal,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold
                    )

                    LazyVerticalGrid(
                        columns = GridCells.Fixed(2),
                        horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                        verticalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                        modifier = Modifier.weight(1f, fill = false).heightIn(max = 180.dp)
                    ) {
                        items(drinks, key = { it.id }) { drink ->
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .defaultMinSize(minHeight = 60.dp)
                                    .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                    .background(ColorLightGray)
                                    .border(1.dp, ColorCharcoal, RoundedCornerShape(BigiSizes.RadiusSm))
                                    .clickable { onSelectDrink(drink) }
                                    .padding(BigiSpacing.sm)
                            ) {
                                Box(
                                    contentAlignment = Alignment.Center,
                                    modifier = Modifier
                                        .size(44.dp)
                                        .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                        .background(ColorWhite)
                                        .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                                ) {
                                    Icon(
                                        imageVector = Icons.Default.LocalDrink,
                                        contentDescription = null,
                                        tint = ColorOrangeAccessible,
                                        modifier = Modifier.size(20.dp)
                                    )
                                    if (drink.imageUrl.isNotBlank()) {
                                        AsyncImage(
                                            model = ImageRequest.Builder(context)
                                                .data(drink.imageUrl)
                                                .crossfade(false)
                                                .build(),
                                            contentDescription = drink.name,
                                            contentScale = ContentScale.Crop,
                                            modifier = Modifier.fillMaxSize()
                                        )
                                    }
                                }
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = drink.name,
                                        color = ColorCharcoal,
                                        fontSize = 12.5.sp,
                                        fontWeight = FontWeight.Bold,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    Text(
                                        text = "FREE",
                                        color = ColorSuccess,
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.Black
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // Large Accessible SKIP Button (Single tap immediately goes to Order + Tip + Pay)
            Button(
                onClick = onSkip,
                colors = ButtonDefaults.buttonColors(
                    containerColor = ColorCharcoal,
                    contentColor = ColorWhite
                ),
                shape = RoundedCornerShape(BigiSizes.RadiusSm),
                modifier = Modifier
                    .fillMaxWidth()
                    .defaultMinSize(minHeight = BigiSizes.ActionButtonHeight)
            ) {
                Text(
                    text = "SKIP",
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Black,
                    letterSpacing = 1.sp
                )
                Spacer(modifier = Modifier.width(BigiSpacing.sm))
                Icon(
                    imageVector = Icons.AutoMirrored.Filled.ArrowForward,
                    contentDescription = null,
                    modifier = Modifier.size(18.dp)
                )
            }
        }

        // RIGHT COLUMN: Voluntary Google Maps QR (Customer's Own Phone Only — Non-Clickable on Terminal)
        Column(
            modifier = Modifier
                .weight(0.85f)
                .fillMaxHeight()
                .clip(RoundedCornerShape(BigiSizes.RadiusMd))
                .background(ColorLightGray)
                .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(BigiSizes.RadiusMd))
                .padding(BigiSpacing.md),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                text = "Google Review",
                color = ColorCharcoal,
                fontSize = 15.sp,
                fontWeight = FontWeight.Black,
                textAlign = TextAlign.Center
            )

            Box(
                modifier = Modifier
                    .size(186.dp)
                    .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                    .background(ColorWhite)
                    .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                    .padding(BigiSpacing.sm),
                contentAlignment = Alignment.Center
            ) {
                if (qrBitmap != null) {
                    Image(
                        bitmap = qrBitmap,
                        contentDescription = "Google Maps Review QR",
                        modifier = Modifier.fillMaxSize()
                    )
                } else {
                    Image(
                        painter = painterResource(id = R.drawable.google_review_qr),
                        contentDescription = "Google Maps Review QR",
                        modifier = Modifier.fillMaxSize()
                    )
                }
            }

            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text(
                    text = "Scan with your phone",
                    color = ColorCharcoal,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.Bold,
                    textAlign = TextAlign.Center
                )
                Text(
                    text = "Optional • Offer not tied to review",
                    color = ColorTextMuted,
                    fontSize = 11.sp,
                    textAlign = TextAlign.Center
                )
            }
        }
    }
}

// ─── SCREEN: UNIFIED ORDER + TIP + PAY (AND IN-APP CUSTOM TIP KEYPAD) ───────

@Composable
fun UnifiedCheckoutScreen(
    session: CheckoutSession,
    customTipWarning: String? = null,
    onSelectTip: (TipOption, String) -> Unit,
    onPay: () -> Unit,
    onEditOrder: () -> Unit,
    onBackToPromotion: () -> Unit = {}
) {
    var showCustomKeypad by remember(session.sessionId) {
        mutableStateOf(session.selectedTipOption == TipOption.CUSTOM)
    }
    var customTipText by remember(session.sessionId) { mutableStateOf(session.customTipInput) }
    var editRequestedLocal by remember(session.sessionId) { mutableStateOf(session.editRequested) }
    val focusManager = LocalFocusManager.current

    LaunchedEffect(session.customTipInput) {
        if (session.selectedTipOption == TipOption.CUSTOM) {
            customTipText = session.customTipInput
        }
    }
    LaunchedEffect(session.editRequested) {
        editRequestedLocal = session.editRequested
    }

    val splitActive = session.paymentLedger?.activeSplitTender
    val ledger = session.paymentLedger
    val isSplitFrozenTip = splitActive != null && !splitActive.allowCustomerTip
    val tipBasisDollars = if (splitActive != null) {
        splitActive.allocatedPreTaxBasisCents / 100.0
    } else {
        session.financials.discountedSubtotal
    }
    val hasPriorTenders = ledger?.tenders?.any { it.status == "AUTHORIZED" || it.status == "CAPTURED" } == true
    val tax = session.financials.salesTax
    val tip = (splitActive?.tipCents ?: session.calculatedTipCents) / 100.0
    val grandTotal = if (splitActive != null) {
        splitActive.totalToTapCents / 100.0
    } else {
        session.calculatedGrandTotalCents / 100.0
    }

    Row(
        modifier = Modifier
            .fillMaxSize()
            .background(ColorWhite)
            .padding(BigiSpacing.md),
        horizontalArrangement = Arrangement.spacedBy(BigiSpacing.md)
    ) {
        // LEFT COLUMN: Order Items, Discount Status, Edit Order & Back to Offer
        Column(
            modifier = Modifier
                .weight(1.05f)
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
                        fontSize = 20.sp,
                        fontWeight = FontWeight.Black
                    )
                    Text(
                        text = "${session.lines.sumOf { it.quantity }} items",
                        color = ColorTextMuted,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Bold
                    )
                }

                // Clear Opaque Promotion Status Pill
                when (session.promotionState.approvalStatus) {
                    PromotionApprovalStatus.APPROVED -> {
                        Spacer(modifier = Modifier.height(BigiSpacing.xs))
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                .background(ColorSuccess)
                                .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
                        ) {
                            Text(
                                text = session.appliedRewardLabel.ifBlank { "Offer Applied" },
                                color = ColorWhite,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                    PromotionApprovalStatus.PENDING_APPROVAL -> {
                        Spacer(modifier = Modifier.height(BigiSpacing.xs))
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                .background(ColorWarning)
                                .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
                        ) {
                            Text(
                                text = "Offer waiting for cashier approval",
                                color = ColorWhite,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                    else -> Unit
                }

                Spacer(modifier = Modifier.height(BigiSpacing.sm))

                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(1f)
                        .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                        .background(ColorLightGray)
                        .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                        .padding(BigiSpacing.sm),
                    verticalArrangement = Arrangement.spacedBy(BigiSpacing.sm)
                ) {
                    items(session.lines, key = { it.lineId }) { line ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.Top
                        ) {
                            Column(
                                modifier = Modifier
                                    .weight(1f)
                                    .padding(end = BigiSpacing.sm)
                            ) {
                                Text(
                                    text = "${line.quantity}x ${line.name}",
                                    color = ColorCharcoal,
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.Bold,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis
                                )
                                if (line.isCustomItem || !line.taxable) {
                                    Text(
                                        text = if (!line.taxable) "Custom Item • Tax-Exempt" else "Custom Item",
                                        color = ColorTextMuted,
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold
                                    )
                                }
                                if (line.modifiers.isNotEmpty()) {
                                    Text(
                                        text = line.modifiers.joinToString(", ") { it.name },
                                        color = ColorTextMuted,
                                        fontSize = 12.sp,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                                if (line.notes.isNotBlank()) {
                                    Text(
                                        text = line.notes,
                                        color = ColorOrangeAccessible,
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                            }
                            val priceText = if (line.isPromotionalReward || line.lineTotal == 0.0) {
                                "FREE"
                            } else {
                                "\$${String.format(Locale.US, "%.2f", line.lineTotal)}"
                            }
                            Text(
                                text = priceText,
                                color = if (line.isPromotionalReward || line.lineTotal == 0.0) ColorSuccess else ColorCharcoal,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.Black,
                                maxLines = 1,
                                softWrap = false
                            )
                        }
                        HorizontalDivider(color = ColorSurfaceBorder, modifier = Modifier.padding(top = BigiSpacing.xs))
                    }
                }
            }

            Spacer(modifier = Modifier.height(BigiSpacing.sm))

            // Subtotal / Discount / Tax summary line right under order list
            Surface(
                color = ColorWhite,
                shape = RoundedCornerShape(BigiSizes.RadiusSm),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(BigiSizes.RadiusSm))
            ) {
                Row(
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
                ) {
                    Text(
                        text = buildString {
                            append("Sub \$${String.format(Locale.US, "%.2f", session.financials.baseSubtotal)}")
                            if (session.financials.discountCents > 0) {
                                append(" • Disc -\$${String.format(Locale.US, "%.2f", session.financials.discountTotal)}")
                            }
                            append(" • Tax \$${String.format(Locale.US, "%.2f", tax)}")
                        },
                        color = ColorTextMuted,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            if (ledger != null && (hasPriorTenders || splitActive != null)) {
                Spacer(modifier = Modifier.height(BigiSpacing.xs))
                val paidSoFarCents = ledger.collectedCashCents + ledger.authorizedCardPrincipalCents + ledger.capturedCardPrincipalCents
                val remOrderCents = ledger.remainingBalanceCents.coerceAtLeast(0L)
                Surface(
                    color = ColorLightGray,
                    shape = RoundedCornerShape(BigiSizes.RadiusSm),
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(1.dp, ColorCharcoal, RoundedCornerShape(BigiSizes.RadiusSm))
                ) {
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
                    ) {
                        Text(
                            text = "Paid So Far: \$${String.format(Locale.US, "%.2f", paidSoFarCents / 100.0)}",
                            color = ColorSuccess,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            text = "Remaining: \$${String.format(Locale.US, "%.2f", remOrderCents / 100.0)}",
                            color = ColorCharcoal,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Black
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(BigiSpacing.sm))

            // Left Bottom: Offer & Edit Order Buttons (48dp touch target, locked after partial tender)
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm)
            ) {
                OutlinedButton(
                    onClick = {
                        focusManager.clearFocus()
                        onBackToPromotion()
                    },
                    enabled = !hasPriorTenders && splitActive == null,
                    border = BorderStroke(1.dp, if (!hasPriorTenders && splitActive == null) ColorCharcoal else ColorSurfaceBorder),
                    shape = RoundedCornerShape(BigiSizes.RadiusSm),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = ColorCharcoal),
                    modifier = Modifier
                        .weight(0.9f)
                        .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                ) {
                    Text("Offers", fontSize = 13.sp, fontWeight = FontWeight.Bold, maxLines = 1)
                }

                Button(
                    onClick = {
                        editRequestedLocal = true
                        focusManager.clearFocus()
                        onEditOrder()
                    },
                    enabled = !hasPriorTenders && splitActive == null,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (editRequestedLocal) ColorCharcoal else ColorWhite,
                        contentColor = if (editRequestedLocal) ColorWhite else ColorCharcoal
                    ),
                    border = BorderStroke(1.5.dp, if (!hasPriorTenders && splitActive == null) ColorCharcoal else ColorSurfaceBorder),
                    shape = RoundedCornerShape(BigiSizes.RadiusSm),
                    modifier = Modifier
                        .weight(1.3f)
                        .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                ) {
                    Icon(Icons.Default.Edit, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(BigiSpacing.xs))
                    Text(
                        text = if (editRequestedLocal) "Cashier Alerted" else "Edit Order",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                        softWrap = false
                    )
                }
            }
        }

        // RIGHT COLUMN: Tip Presets / In-App Custom Tip Keypad + Current Tip + Final Total + Pay Button
        Column(
            modifier = Modifier
                .weight(0.95f)
                .fillMaxHeight(),
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            if (showCustomKeypad && !isSplitFrozenTip) {
                // ── IN-APP CUSTOM TIP KEYPAD (NEVER OPENS BROKEN SOFT IME OR AUTO-PAYS) ──
                CustomTipKeypadPanel(
                    tipInputText = customTipText,
                    tipAmount = tip,
                    grandTotal = grandTotal,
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
                    onBackToNoTip = {
                        showCustomKeypad = false
                        customTipText = ""
                        onSelectTip(TipOption.NO_TIP, "")
                    },
                    onCloseKeypad = {
                        showCustomKeypad = false
                        if (customTipText.isBlank()) {
                            onSelectTip(TipOption.NO_TIP, "")
                        }
                    }
                )
            } else {
                // ── PRESET TIP SELECTOR (NO TIP, 10%, 15%, 20%, CUSTOM) ──
                Column(
                    verticalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                    modifier = Modifier.weight(1f)
                ) {
                    if (splitActive != null) {
                        Row(
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                .background(ColorOrangeAccessible)
                                .padding(horizontal = BigiSpacing.sm, vertical = 6.dp)
                        ) {
                            Text(
                                text = "SPLIT CARD #${splitActive.sequence}",
                                color = ColorWhite,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Black
                            )
                            Text(
                                text = "Portion: \$${String.format(Locale.US, "%.2f", splitActive.amountCents / 100.0)}",
                                color = ColorWhite,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }

                    if (isSplitFrozenTip && splitActive != null) {
                        Column(
                            verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                .background(ColorLightGray)
                                .border(1.5.dp, ColorCharcoal, RoundedCornerShape(BigiSizes.RadiusSm))
                                .padding(BigiSpacing.md)
                        ) {
                            Text(
                                text = "Tip Already Applied on Order",
                                color = ColorCharcoal,
                                fontSize = 15.sp,
                                fontWeight = FontWeight.Black
                            )
                            Text(
                                text = "Order Tip: \$${String.format(Locale.US, "%.2f", (ledger?.frozenTipCents ?: 0L) / 100.0)} • Allocated to this card: \$${String.format(Locale.US, "%.2f", splitActive.frozenTipShareCents / 100.0)}",
                                color = ColorTextMuted,
                                fontSize = 12.5.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    } else {
                        Text(
                            text = if (splitActive != null) "Add Tip for This Card" else "Tip",
                            color = ColorCharcoal,
                            fontSize = 18.sp,
                            fontWeight = FontWeight.Black
                        )

                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm)
                        ) {
                            TipChoiceButton(
                                label = "No Tip",
                                subLabel = "\$0.00",
                                isSelected = session.selectedTipOption == TipOption.NO_TIP,
                                onClick = { onSelectTip(TipOption.NO_TIP, "") },
                                modifier = Modifier.weight(1f)
                            )
                            TipChoiceButton(
                                label = "10%",
                                subLabel = "\$${String.format(Locale.US, "%.2f", tipBasisDollars * 0.10)}",
                                isSelected = session.selectedTipOption == TipOption.TIP_10,
                                onClick = { onSelectTip(TipOption.TIP_10, "") },
                                modifier = Modifier.weight(1f)
                            )
                            TipChoiceButton(
                                label = "15%",
                                subLabel = "\$${String.format(Locale.US, "%.2f", tipBasisDollars * 0.15)}",
                                isSelected = session.selectedTipOption == TipOption.TIP_15,
                                onClick = { onSelectTip(TipOption.TIP_15, "") },
                                modifier = Modifier.weight(1f)
                            )
                        }

                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm)
                        ) {
                            TipChoiceButton(
                                label = "20%",
                                subLabel = "\$${String.format(Locale.US, "%.2f", tipBasisDollars * 0.20)}",
                                isSelected = session.selectedTipOption == TipOption.TIP_20,
                                onClick = { onSelectTip(TipOption.TIP_20, "") },
                                modifier = Modifier.weight(1f)
                            )
                            TipChoiceButton(
                                label = "Custom",
                                subLabel = if (session.selectedTipOption == TipOption.CUSTOM && tip > 0.0) {
                                    "\$${String.format(Locale.US, "%.2f", tip)}"
                                } else "Enter \$",
                                isSelected = session.selectedTipOption == TipOption.CUSTOM,
                                onClick = { showCustomKeypad = true },
                                modifier = Modifier.weight(1f)
                            )
                        }
                    }

                    Spacer(modifier = Modifier.weight(1f, fill = true))

                    // Current Tip & Grand Total Card (Permanent, Never Truncated)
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
                            Row(
                                horizontalArrangement = Arrangement.SpaceBetween,
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text("Card Portion", color = ColorTextMuted, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                                Text(
                                    text = "\$${String.format(Locale.US, "%.2f", splitActive.principalAmountCents / 100.0)}",
                                    color = ColorCharcoal,
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                        }
                        Row(
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                text = if (isSplitFrozenTip) "Allocated Tip" else "Tip",
                                color = ColorTextMuted,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Bold
                            )
                            Text(
                                text = "\$${String.format(Locale.US, "%.2f", tip)}",
                                color = if (tip > 0.0) ColorSuccess else ColorCharcoal,
                                fontSize = 14.sp,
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
                                text = if (splitActive != null) "PAY NOW" else "Total",
                                color = ColorCharcoal,
                                fontSize = 16.sp,
                                fontWeight = FontWeight.Black
                            )
                            Text(
                                text = "\$${String.format(Locale.US, "%.2f", grandTotal)}",
                                color = ColorCharcoal,
                                fontSize = 24.sp,
                                fontWeight = FontWeight.Black,
                                maxLines = 1,
                                softWrap = false
                            )
                        }
                        if (splitActive != null && ledger != null) {
                            val remainingAfter = maxOf(0L, ledger.remainingBalanceCents - splitActive.amountCents)
                            Text(
                                text = "Remaining Order Balance After Card: \$${String.format(Locale.US, "%.2f", remainingAfter / 100.0)}",
                                color = ColorTextMuted,
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(BigiSpacing.sm))

            // PERMANENT PAY BUTTON (Alone initiates Square payment)
            Button(
                onClick = {
                    focusManager.clearFocus()
                    onPay()
                },
                shape = RoundedCornerShape(BigiSizes.RadiusSm),
                colors = ButtonDefaults.buttonColors(
                    containerColor = ColorOrangeAccessible,
                    contentColor = ColorWhite
                ),
                modifier = Modifier
                    .fillMaxWidth()
                    .defaultMinSize(minHeight = BigiSizes.ActionButtonHeight)
            ) {
                Icon(Icons.Default.Contactless, contentDescription = null, modifier = Modifier.size(22.dp))
                Spacer(modifier = Modifier.width(BigiSpacing.sm))
                Text(
                    text = if (splitActive != null) {
                        "Pay Now \$${String.format(Locale.US, "%.2f", grandTotal)}"
                    } else {
                        "Pay \$${String.format(Locale.US, "%.2f", grandTotal)}"
                    },
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Black,
                    maxLines = 1,
                    softWrap = false
                )
            }
        }
    }
}

@Composable
private fun TipChoiceButton(
    label: String,
    subLabel: String,
    isSelected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .defaultMinSize(minHeight = 56.dp)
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
                        modifier = Modifier.size(14.dp)
                    )
                    Spacer(modifier = Modifier.width(2.dp))
                }
                Text(
                    text = label,
                    color = if (isSelected) ColorWhite else ColorCharcoal,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Black,
                    maxLines = 1,
                    softWrap = false
                )
            }
            Text(
                text = subLabel,
                color = if (isSelected) ColorWhite else ColorTextMuted,
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
                softWrap = false
            )
        }
    }
}

@Composable
private fun ColumnScope.CustomTipKeypadPanel(
    tipInputText: String,
    tipAmount: Double,
    grandTotal: Double,
    warningMessage: String?,
    onDigitOrDot: (String) -> Unit,
    onBackspace: () -> Unit,
    onClear: () -> Unit,
    onBackToNoTip: () -> Unit,
    onCloseKeypad: () -> Unit
) {
    Column(
        verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
        modifier = Modifier.weight(1f).fillMaxWidth()
    ) {
        // Header + Quick Return to No Tip + Close
        Row(
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.fillMaxWidth()
        ) {
            Text("Custom Tip", fontWeight = FontWeight.Black, fontSize = 15.sp, color = ColorCharcoal)
            Row(horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs)) {
                OutlinedButton(
                    onClick = onBackToNoTip,
                    contentPadding = PaddingValues(horizontal = BigiSpacing.sm, vertical = 0.dp),
                    modifier = Modifier.defaultMinSize(minHeight = 36.dp)
                ) {
                    Text("No Tip", fontSize = 11.5.sp, fontWeight = FontWeight.Bold, color = ColorCharcoal)
                }
                OutlinedButton(
                    onClick = onCloseKeypad,
                    border = BorderStroke(1.dp, ColorCharcoal),
                    contentPadding = PaddingValues(horizontal = BigiSpacing.sm, vertical = 0.dp),
                    modifier = Modifier.defaultMinSize(minHeight = 36.dp)
                ) {
                    Text("Close", fontSize = 11.5.sp, fontWeight = FontWeight.Bold, color = ColorCharcoal)
                }
            }
        }

        // Amount Display + Live Total
        Row(
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                .background(ColorLightGray)
                .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                .padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.xs)
        ) {
            Text(
                text = if (tipInputText.isBlank()) "\$0.00" else "\$$tipInputText",
                color = ColorOrangeAccessible,
                fontSize = 20.sp,
                fontWeight = FontWeight.Black,
                maxLines = 1,
                softWrap = false
            )
            Column(horizontalAlignment = Alignment.End) {
                Text(
                    text = "Tip: \$${String.format(Locale.US, "%.2f", tipAmount)}",
                    color = ColorTextMuted,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = "Total: \$${String.format(Locale.US, "%.2f", grandTotal)}",
                    color = ColorCharcoal,
                    fontSize = 13.5.sp,
                    fontWeight = FontWeight.Black,
                    maxLines = 1,
                    softWrap = false
                )
            }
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

        // Compact 4x4 Touch Keypad fitting inside 412dp Pixel 8a Landscape cleanly
        val keypadRows = listOf(
            listOf("1", "2", "3", "DEL"),
            listOf("4", "5", "6", "CLR"),
            listOf("7", "8", "9", "."),
            listOf("0", "00", "CLOSE")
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
                        val weight = if (key == "CLOSE") 2f else 1f
                        val isAction = key in listOf("DEL", "CLR", "CLOSE")
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier
                                .weight(weight)
                                .fillMaxHeight()
                                .defaultMinSize(minHeight = 38.dp)
                                .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                                .background(if (key == "CLOSE") ColorCharcoal else ColorWhite)
                                .border(1.dp, if (key == "CLOSE") ColorCharcoal else ColorSurfaceBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                                .clickable {
                                    when (key) {
                                        "DEL" -> onBackspace()
                                        "CLR" -> onClear()
                                        "CLOSE" -> onCloseKeypad()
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
                                "CLOSE" -> Text(
                                    text = "Done",
                                    color = ColorWhite,
                                    fontSize = 13.sp,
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
                                    color = if (isAction) ColorCharcoal else ColorCharcoal,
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

// ─── SCREEN: PAYMENT PROCESSING ─────────────────────────────────────────────

@Composable
fun PaymentProcessingScreen(grandTotal: Double = 0.0) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(ColorWhite)
            .padding(BigiSpacing.xl),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        CircularProgressIndicator(
            color = ColorEmberOrange,
            strokeWidth = 4.dp,
            modifier = Modifier.size(56.dp)
        )

        Spacer(modifier = Modifier.height(BigiSpacing.lg))

        Text(
            text = "Authorizing Payment...",
            color = ColorCharcoal,
            fontSize = 22.sp,
            fontWeight = FontWeight.Black
        )

        if (grandTotal > 0.0) {
            Spacer(modifier = Modifier.height(BigiSpacing.xs))
            Text(
                text = "\$${String.format(Locale.US, "%.2f", grandTotal)}",
                color = ColorOrangeAccessible,
                fontSize = 24.sp,
                fontWeight = FontWeight.Black
            )
        }

        Spacer(modifier = Modifier.height(BigiSpacing.xs))

        Text(
            text = "Follow prompt on the card screen",
            color = ColorTextMuted,
            fontSize = 14.sp
        )
    }
}

// ─── SCREEN: PARTIAL PAYMENT APPROVED (AWAITING REMAINING BALANCE) ─────────

@Composable
fun PartialPaymentApprovedScreen(session: CheckoutSession) {
    val ledger = session.paymentLedger
    val lastTender = session.lastPartialTenderApproved ?: ledger?.tenders?.lastOrNull {
        it.status == "AUTHORIZED" || it.status == "CAPTURED"
    }
    val remainingCents = ledger?.remainingBalanceCents ?: 0L
    val approvedTenders = ledger?.tenders?.filter {
        it.status == "AUTHORIZED" || it.status == "CAPTURED"
    }.orEmpty()

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(ColorWhite)
            .padding(BigiSpacing.xl),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Box(
            modifier = Modifier
                .size(64.dp)
                .clip(CircleShape)
                .background(ColorSuccess),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                imageVector = Icons.Default.Check,
                contentDescription = "Partial Payment Approved",
                tint = ColorWhite,
                modifier = Modifier.size(36.dp)
            )
        }

        Spacer(modifier = Modifier.height(BigiSpacing.md))

        Text(
            text = "Partial Payment Approved",
            color = ColorCharcoal,
            fontSize = 24.sp,
            fontWeight = FontWeight.Black
        )

        if (lastTender != null) {
            Spacer(modifier = Modifier.height(BigiSpacing.xs))
            Text(
                text = "Approved: \$${String.format(Locale.US, "%.2f", lastTender.totalChargedCents / 100.0)}",
                color = ColorSuccess,
                fontSize = 28.sp,
                fontWeight = FontWeight.Black
            )
        }

        Spacer(modifier = Modifier.height(BigiSpacing.md))

        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
            modifier = Modifier
                .widthIn(max = 460.dp)
                .fillMaxWidth()
                .clip(RoundedCornerShape(BigiSizes.RadiusMd))
                .background(ColorLightGray)
                .border(1.5.dp, ColorCharcoal, RoundedCornerShape(BigiSizes.RadiusMd))
                .padding(BigiSpacing.md)
        ) {
            Text(
                text = "REMAINING ORDER BALANCE",
                color = ColorTextMuted,
                fontSize = 11.5.sp,
                fontWeight = FontWeight.Black
            )
            Text(
                text = "\$${String.format(Locale.US, "%.2f", remainingCents / 100.0)}",
                color = ColorOrangeAccessible,
                fontSize = 32.sp,
                fontWeight = FontWeight.Black
            )
            if (approvedTenders.isNotEmpty()) {
                HorizontalDivider(color = ColorSurfaceBorder, modifier = Modifier.padding(vertical = 4.dp))
                approvedTenders.forEach { t ->
                    val label = when {
                        t.method == "CASH" -> "Cash"
                        t.cardBrand.isNotBlank() && t.last4.isNotBlank() -> "${t.cardBrand} •• ${t.last4}"
                        else -> "Card"
                    }
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("#${t.sequence} $label", color = ColorCharcoal, fontSize = 12.5.sp, fontWeight = FontWeight.Bold)
                        Text("\$${String.format(Locale.US, "%.2f", t.appliedAmountCents / 100.0)}", color = ColorCharcoal, fontSize = 12.5.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(BigiSpacing.md))

        Text(
            text = "Cashier can now take Cash or tap next Card for remaining balance",
            color = ColorTextMuted,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center
        )
    }
}

// ─── SCREEN: PAYMENT APPROVED (VERIFIED BACKEND CONFIRMATION ONLY) ──────────

@Composable
fun PaymentSuccessScreen(
    session: CheckoutSession,
    autoReturnSecondsLeft: Int? = null,
    onDone: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(ColorWhite)
            .padding(BigiSpacing.xl),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Box(
            modifier = Modifier
                .size(72.dp)
                .clip(CircleShape)
                .background(ColorSuccess),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                imageVector = Icons.Default.Check,
                contentDescription = "Approved",
                tint = ColorWhite,
                modifier = Modifier.size(42.dp)
            )
        }

        Spacer(modifier = Modifier.height(BigiSpacing.md))

        Text(
            text = "Payment Approved",
            color = ColorCharcoal,
            fontSize = 26.sp,
            fontWeight = FontWeight.Black
        )

        Spacer(modifier = Modifier.height(BigiSpacing.xs))

        Text(
            text = "\$${String.format(Locale.US, "%.2f", session.calculatedGrandTotalCents / 100.0)}",
            color = ColorSuccess,
            fontSize = 36.sp,
            fontWeight = FontWeight.Black
        )

        if (session.calculatedTipCents > 0L) {
            Text(
                text = "Includes \$${String.format(Locale.US, "%.2f", session.calculatedTipCents / 100.0)} tip",
                color = ColorTextMuted,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold
            )
        }

        val approvedTenders = session.paymentLedger?.tenders?.filter {
            it.status == "AUTHORIZED" || it.status == "CAPTURED"
        }.orEmpty()
        if (approvedTenders.size > 1) {
            Spacer(modifier = Modifier.height(BigiSpacing.sm))
            Column(
                verticalArrangement = Arrangement.spacedBy(4.dp),
                modifier = Modifier
                    .widthIn(max = 420.dp)
                    .fillMaxWidth()
                    .background(ColorLightGray, RoundedCornerShape(BigiSizes.RadiusSm))
                    .border(1.dp, ColorSurfaceBorder, RoundedCornerShape(BigiSizes.RadiusSm))
                    .padding(BigiSpacing.sm)
            ) {
                Text(
                    text = "MIXED PAYMENT BREAKDOWN",
                    color = ColorTextMuted,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Black
                )
                approvedTenders.forEach { t ->
                    val name = when {
                        t.method == "CASH" -> "Cash"
                        t.cardBrand.isNotBlank() && t.last4.isNotBlank() -> "${t.cardBrand} •• ${t.last4}"
                        else -> "Card"
                    }
                    Row(
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(name, color = ColorCharcoal, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                        Text(
                            text = "\$${String.format(Locale.US, "%.2f", t.totalChargedCents / 100.0)}",
                            color = ColorCharcoal,
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.Bold
                        )
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(BigiSpacing.sm))

        Text(
            text = "Thank you",
            color = ColorCharcoal,
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold
        )

        Spacer(modifier = Modifier.height(BigiSpacing.lg))

        Row(
            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.md),
            verticalAlignment = Alignment.CenterVertically
        ) {
            if (autoReturnSecondsLeft != null && autoReturnSecondsLeft > 0) {
                Text(
                    text = "Returning in ${autoReturnSecondsLeft}s",
                    color = ColorTextMuted,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium
                )
            }

            Button(
                onClick = onDone,
                colors = ButtonDefaults.buttonColors(containerColor = ColorOrangeAccessible),
                shape = RoundedCornerShape(BigiSizes.RadiusSm),
                modifier = Modifier.defaultMinSize(minWidth = 140.dp, minHeight = BigiSizes.TouchTargetMin)
            ) {
                Text(
                    text = "Done",
                    color = ColorWhite,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Black
                )
            }
        }
    }
}

// ─── SCREEN: PAYMENT FAILURE / VERIFICATION RETRY ───────────────────────────

@Composable
fun PaymentFailureScreen(
    session: CheckoutSession,
    onRetry: () -> Unit,
    onCancel: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(ColorWhite)
            .padding(BigiSpacing.xl),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Box(
            modifier = Modifier
                .size(72.dp)
                .clip(CircleShape)
                .background(ColorDestructive),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                imageVector = Icons.Default.Close,
                contentDescription = "Failed",
                tint = ColorWhite,
                modifier = Modifier.size(40.dp)
            )
        }

        Spacer(modifier = Modifier.height(BigiSpacing.md))

        Text(
            text = if (session.paymentVerificationPending) "Verifying Payment" else "Payment Not Completed",
            color = ColorCharcoal,
            fontSize = 22.sp,
            fontWeight = FontWeight.Black
        )

        Spacer(modifier = Modifier.height(BigiSpacing.xs))

        Text(
            text = session.paymentErrorReason.ifEmpty { "Please try your card again or ask the cashier." },
            color = ColorTextMuted,
            fontSize = 13.5.sp,
            textAlign = TextAlign.Center,
            modifier = Modifier.widthIn(max = 480.dp)
        )

        Spacer(modifier = Modifier.height(BigiSpacing.lg))

        Row(
            horizontalArrangement = Arrangement.spacedBy(BigiSpacing.md),
            modifier = Modifier.widthIn(max = 460.dp)
        ) {
            OutlinedButton(
                onClick = onCancel,
                border = BorderStroke(1.dp, ColorCharcoal),
                shape = RoundedCornerShape(BigiSizes.RadiusSm),
                modifier = Modifier
                    .weight(1f)
                    .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
            ) {
                Text(text = "Cancel", color = ColorCharcoal, fontWeight = FontWeight.Bold)
            }

            Button(
                onClick = onRetry,
                colors = ButtonDefaults.buttonColors(containerColor = ColorOrangeAccessible),
                shape = RoundedCornerShape(BigiSizes.RadiusSm),
                modifier = Modifier
                    .weight(1.3f)
                    .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
            ) {
                Text(
                    text = if (session.paymentVerificationPending) "Verify Payment" else "Try Again",
                    color = ColorWhite,
                    fontWeight = FontWeight.Black
                )
            }
        }
    }
}

// ─── SCREEN: DISCONNECTED ───────────────────────────────────────────────────

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun DisconnectedScreen(onLongPressStaffLock: () -> Unit = {}) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(ColorWhite)
            .padding(BigiSpacing.xl)
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .align(Alignment.TopEnd)
                .size(BigiSizes.TouchTargetMin)
                .combinedClickable(
                    onClick = {},
                    onLongClick = onLongPressStaffLock
                )
        ) {
            Icon(
                imageVector = Icons.Default.Lock,
                contentDescription = "Staff Lock Hold",
                tint = ColorTextMuted,
                modifier = Modifier.size(18.dp)
            )
        }

        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
            modifier = Modifier.align(Alignment.Center)
        ) {
            Icon(
                imageVector = Icons.Default.Warning,
                contentDescription = "Offline",
                tint = ColorDestructive,
                modifier = Modifier.size(56.dp)
            )
            Spacer(modifier = Modifier.height(BigiSpacing.md))
            Text("Connection Offline", color = ColorCharcoal, fontSize = 20.sp, fontWeight = FontWeight.Black)
            Spacer(modifier = Modifier.height(BigiSpacing.xs))
            Text("Reconnecting...", color = ColorTextMuted, fontSize = 14.sp)
        }
    }
}
