package com.bigiawasaana.pos.cashier.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.LocalOffer
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.bigiawasaana.pos.cashier.data.model.PromotionRequest
import com.bigiawasaana.pos.cashier.ui.theme.*
import com.bigiawasaana.pos.design.BigiSizes
import com.bigiawasaana.pos.design.BigiSpacing

@Composable
fun PromotionApprovalBanner(
    promotion: PromotionRequest,
    onApprove: () -> Unit,
    onReject: () -> Unit,
    modifier: Modifier = Modifier
) {
    Surface(
        color = BigiSurface,
        shape = RoundedCornerShape(BigiSizes.RadiusMd),
        modifier = modifier
            .fillMaxWidth()
            .border(width = 2.dp, color = BigiAccessibleOrange, shape = RoundedCornerShape(BigiSizes.RadiusMd))
            .padding(BigiSpacing.sm)
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(BigiSpacing.sm)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(
                    imageVector = Icons.Default.LocalOffer,
                    contentDescription = null,
                    tint = BigiAccessibleOrange,
                    modifier = Modifier.size(16.dp)
                )
                Spacer(modifier = Modifier.width(BigiSpacing.xs))
                Text(
                    text = if (promotion.type == "discount_2") {
                        "CUSTOMER OFFER: $2.00 ONE-TIME DISCOUNT"
                    } else {
                        "CUSTOMER OFFER: FREE DRINK (${promotion.drinkName.ifBlank { "Eligible Drink" }})"
                    },
                    fontWeight = FontWeight.Black,
                    fontSize = 11.5.sp,
                    color = BigiTextPrimary,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }

            Row(
                horizontalArrangement = Arrangement.spacedBy(BigiSpacing.sm),
                modifier = Modifier.fillMaxWidth()
            ) {
                Button(
                    onClick = onApprove,
                    colors = ButtonDefaults.buttonColors(containerColor = BigiGreen),
                    shape = RoundedCornerShape(BigiSizes.RadiusSm),
                    contentPadding = PaddingValues(horizontal = BigiSpacing.md, vertical = 0.dp),
                    modifier = Modifier
                        .weight(1f)
                        .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                ) {
                    Icon(Icons.Default.Check, contentDescription = null, modifier = Modifier.size(15.dp))
                    Spacer(modifier = Modifier.width(BigiSpacing.xs))
                    Text(
                        text = "Approve Reward",
                        fontWeight = FontWeight.Bold,
                        fontSize = 12.sp,
                        color = Color.White,
                        maxLines = 1,
                        softWrap = false
                    )
                }

                OutlinedButton(
                    onClick = onReject,
                    border = BorderStroke(1.dp, BigiRed),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = BigiRed),
                    shape = RoundedCornerShape(BigiSizes.RadiusSm),
                    contentPadding = PaddingValues(horizontal = BigiSpacing.md, vertical = 0.dp),
                    modifier = Modifier.defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
                ) {
                    Icon(Icons.Default.Close, contentDescription = null, modifier = Modifier.size(15.dp))
                    Spacer(modifier = Modifier.width(BigiSpacing.xs))
                    Text(
                        text = "Reject",
                        fontWeight = FontWeight.Bold,
                        fontSize = 12.sp,
                        maxLines = 1,
                        softWrap = false
                    )
                }
            }
        }
    }
}
