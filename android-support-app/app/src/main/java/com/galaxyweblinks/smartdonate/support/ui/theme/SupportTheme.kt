package com.galaxyweblinks.smartdonate.support.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val Light = lightColorScheme(
    primary = Color(0xFF5D4192),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFECDDFF),
    onPrimaryContainer = Color(0xFF271448),
    secondary = Color(0xFF52684C),
    secondaryContainer = Color(0xFFD9EBD4),
    onSecondaryContainer = Color(0xFF1D3419),
    tertiaryContainer = Color(0xFFFFE5BC),
    onTertiaryContainer = Color(0xFF302000),
    surface = Color(0xFFFCF9FF),
)
private val Dark = darkColorScheme(
    primary = Color(0xFFD4BAFF),
    onPrimary = Color(0xFF342055),
    primaryContainer = Color(0xFF48316B),
    onPrimaryContainer = Color(0xFFECDDFF),
    secondaryContainer = Color(0xFF3D5036),
    onSecondaryContainer = Color(0xFFD9EBD4),
    tertiaryContainer = Color(0xFF554019),
    onTertiaryContainer = Color(0xFFFFE5BC),
)

@Composable
fun SupportTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = if (isSystemInDarkTheme()) Dark else Light, content = content)
}
