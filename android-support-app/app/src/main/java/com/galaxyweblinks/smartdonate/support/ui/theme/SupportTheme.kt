package com.galaxyweblinks.smartdonate.support.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp

// Neutral surfaces with one green accent, so each project's own color is easy to spot.
private val Light = lightColorScheme(
    primary = Color(0xFF0B6B59), onPrimary = Color.White,
    primaryContainer = Color(0xFFD8F1E6), onPrimaryContainer = Color(0xFF12332A),
    secondary = Color(0xFF4A635C), onSecondary = Color.White,
    secondaryContainer = Color(0xFFDDEBE6), onSecondaryContainer = Color(0xFF15312A),
    tertiary = Color(0xFF8A5300), onTertiary = Color.White,
    tertiaryContainer = Color(0xFFFFE6C2), onTertiaryContainer = Color(0xFF5B3600),
    error = Color(0xFFB3261E), onError = Color.White,
    errorContainer = Color(0xFFFCE4E1), onErrorContainer = Color(0xFF7A1710),
    background = Color.White, onBackground = Color(0xFF151C1A),
    surface = Color.White, onSurface = Color(0xFF151C1A),
    surfaceVariant = Color(0xFFE4EAE7), onSurfaceVariant = Color(0xFF55625E),
    surfaceContainerLowest = Color.White, surfaceContainerLow = Color(0xFFF6F8F7),
    surfaceContainer = Color(0xFFF2F4F3), surfaceContainerHigh = Color(0xFFEFF2F1),
    surfaceContainerHighest = Color(0xFFE1E8E5),
    outline = Color(0xFF7B8984), outlineVariant = Color(0xFFD8E0DC),
)
private val Dark = darkColorScheme(
    primary = Color(0xFF3CC79B), onPrimary = Color(0xFF00291D),
    primaryContainer = Color(0xFF17483A), onPrimaryContainer = Color(0xFFE4F3EC),
    secondary = Color(0xFFB4BABD), onSecondary = Color(0xFF1C2123),
    secondaryContainer = Color(0xFF262C2F), onSecondaryContainer = Color(0xFFE6E9EA),
    tertiary = Color(0xFFF0B45F), onTertiary = Color(0xFF3F2600),
    tertiaryContainer = Color(0xFF3A2F1D), onTertiaryContainer = Color(0xFFF5DDB8),
    error = Color(0xFFFF7B72), onError = Color(0xFF45070A),
    errorContainer = Color(0xFF3F2220), onErrorContainer = Color(0xFFFFD9D5),
    background = Color(0xFF101314), onBackground = Color(0xFFE6E9EA),
    surface = Color(0xFF101314), onSurface = Color(0xFFE6E9EA),
    surfaceVariant = Color(0xFF2A3033), onSurfaceVariant = Color(0xFF98A1A5),
    surfaceContainerLowest = Color(0xFF0B0D0E), surfaceContainerLow = Color(0xFF171B1D),
    surfaceContainer = Color(0xFF1D2224), surfaceContainerHigh = Color(0xFF22282A),
    surfaceContainerHighest = Color(0xFF2A3133),
    outline = Color(0xFF6F797D), outlineVariant = Color(0xFF252B2E),
)

private val base = Typography()
private fun TextStyle.strong(spacing: Float = 0f) = copy(fontWeight = FontWeight.SemiBold, letterSpacing = spacing.em)
private val Type = base.copy(
    headlineLarge = base.headlineLarge.copy(fontSize = 34.sp, lineHeight = 40.sp).strong(-0.02f),
    headlineMedium = base.headlineMedium.strong(-0.015f),
    titleLarge = base.titleLarge.strong(-0.01f),
    titleMedium = base.titleMedium.strong(),
    titleSmall = base.titleSmall.copy(fontSize = 15.sp).strong(),
    bodyMedium = base.bodyMedium.copy(fontSize = 15.sp, lineHeight = 21.sp, letterSpacing = 0.em),
    labelLarge = base.labelLarge.strong(),
)
private val Corners = Shapes(
    small = RoundedCornerShape(10.dp), medium = RoundedCornerShape(16.dp),
    large = RoundedCornerShape(22.dp), extraLarge = RoundedCornerShape(28.dp),
)

@Composable
fun SupportTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = if (dark) Dark else Light, typography = Type, shapes = Corners, content = content)
}

/** Reads a "#RRGGBB" project color and keeps it readable on the current background. */
@Composable
fun projectColor(hex: String): Color {
    val color = hex.removePrefix("#").takeIf { it.length == 6 }?.toLongOrNull(16)
        ?.let { Color(0xFF000000 or it) } ?: Color(0xFF5B6470)
    val darkSurface = MaterialTheme.colorScheme.surface.red < 0.5f
    return if (darkSurface) lerp(color, Color.White, 0.45f) else color
}
