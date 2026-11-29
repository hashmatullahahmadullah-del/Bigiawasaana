package com.bigiawasaana.pos.cashier.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Calculate
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.bigiawasaana.pos.cashier.ui.theme.*
import com.bigiawasaana.pos.design.BigiSizes
import com.bigiawasaana.pos.design.BigiSpacing

@Composable
fun CategoryFilterBar(
    categories: List<String>,
    selectedCategory: String,
    onCategorySelected: (String) -> Unit,
    searchQuery: String,
    onSearchQueryChanged: (String) -> Unit,
    onOpenCustomItem: () -> Unit = {},
    customItemEnabled: Boolean = true,
    modifier: Modifier = Modifier
) {
    Surface(
        color = BigiSurface,
        modifier = modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = BigiSizes.TouchTargetMin)
            .border(width = 1.dp, color = BigiBorder)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = BigiSpacing.sm, vertical = BigiSpacing.xs)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(BigiSpacing.xs),
                modifier = Modifier
                    .weight(1f)
                    .horizontalScroll(rememberScrollState())
            ) {
                categories.forEach { cat ->
                    val isSelected = (cat == selectedCategory)
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .defaultMinSize(minHeight = 40.dp)
                            .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                            .background(if (isSelected) BigiAccessibleOrange else BigiSurface)
                            .border(
                                width = if (isSelected) 1.5.dp else 1.dp,
                                color = if (isSelected) BigiAccessibleOrange else BigiBorder,
                                shape = RoundedCornerShape(BigiSizes.RadiusSm)
                            )
                            .clickable { onCategorySelected(cat) }
                            .padding(horizontal = BigiSpacing.md, vertical = BigiSpacing.xs)
                    ) {
                        Text(
                            text = cat,
                            color = if (isSelected) Color.White else BigiTextPrimary,
                            fontWeight = if (isSelected) FontWeight.Bold else FontWeight.SemiBold,
                            fontSize = 12.sp,
                            maxLines = 1,
                            softWrap = false
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.width(BigiSpacing.sm))

            Box(
                contentAlignment = Alignment.CenterStart,
                modifier = Modifier
                    .widthIn(min = 104.dp, max = 160.dp)
                    .defaultMinSize(minHeight = 40.dp)
                    .clip(RoundedCornerShape(BigiSizes.RadiusSm))
                    .background(BigiLightGray)
                    .border(width = 1.dp, color = BigiBorder, shape = RoundedCornerShape(BigiSizes.RadiusSm))
                    .padding(start = BigiSpacing.sm, end = BigiSpacing.xs)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(
                        imageVector = Icons.Default.Search,
                        contentDescription = "Search",
                        tint = BigiTextSecondary,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(modifier = Modifier.width(BigiSpacing.xs))
                    BasicTextField(
                        value = searchQuery,
                        onValueChange = onSearchQueryChanged,
                        singleLine = true,
                        textStyle = TextStyle(
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.Medium,
                            color = BigiTextPrimary
                        ),
                        cursorBrush = SolidColor(BigiOrange),
                        modifier = Modifier.weight(1f),
                        decorationBox = { innerTextField ->
                            if (searchQuery.isEmpty()) {
                                Text(
                                    text = "Search...",
                                    fontSize = 12.sp,
                                    color = BigiTextSecondary,
                                    maxLines = 1
                                )
                            }
                            innerTextField()
                        }
                    )
                    if (searchQuery.isNotEmpty()) {
                        IconButton(
                            onClick = { onSearchQueryChanged("") },
                            modifier = Modifier.size(40.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Default.Close,
                                contentDescription = "Clear search",
                                tint = BigiTextSecondary,
                                modifier = Modifier.size(16.dp)
                            )
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.width(BigiSpacing.xs))

            OutlinedButton(
                onClick = onOpenCustomItem,
                enabled = customItemEnabled,
                shape = RoundedCornerShape(BigiSizes.RadiusSm),
                border = androidx.compose.foundation.BorderStroke(
                    1.dp,
                    if (customItemEnabled) BigiAccessibleOrange else BigiBorder
                ),
                colors = ButtonDefaults.outlinedButtonColors(
                    containerColor = BigiSurface,
                    contentColor = BigiAccessibleOrange,
                    disabledContentColor = BigiTextSecondary
                ),
                contentPadding = PaddingValues(horizontal = BigiSpacing.sm, vertical = 6.dp),
                modifier = Modifier.defaultMinSize(minHeight = 40.dp)
            ) {
                Icon(
                    imageVector = Icons.Default.Calculate,
                    contentDescription = null,
                    modifier = Modifier.size(16.dp)
                )
                Spacer(modifier = Modifier.width(4.dp))
                Text(
                    text = "+ Custom Item",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Black,
                    maxLines = 1,
                    softWrap = false
                )
            }
        }
    }
}
