package com.galaxyweblinks.smartdonate.support.ui.components

import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.galaxyweblinks.smartdonate.support.data.api.Agent
import com.galaxyweblinks.smartdonate.support.data.api.Project
import com.galaxyweblinks.smartdonate.support.data.api.Status
import com.galaxyweblinks.smartdonate.support.ui.theme.projectColor

/** "happy-paws.myshopify.com" is easier to scan as "Happy Paws". */
fun storeName(shop: String): String = shop.removeSuffix(".myshopify.com")
    .split('-', '_').filter(String::isNotBlank)
    .joinToString(" ") { it.replaceFirstChar(Char::uppercase) }
    .ifBlank { shop }

@Composable
fun Glyph(@DrawableRes icon: Int, description: String?, modifier: Modifier = Modifier.size(24.dp), tint: Color? = null) {
    Icon(painterResource(icon), description, modifier, tint ?: androidx.compose.material3.LocalContentColor.current)
}

@Composable
fun GlyphButton(@DrawableRes icon: Int, description: String, enabled: Boolean = true, onClick: () -> Unit) {
    IconButton(onClick = onClick, enabled = enabled) { Glyph(icon, description) }
}

@Composable
fun Avatar(name: String, color: Color, size: Dp = 46.dp) {
    val initials = name.split(' ').filter(String::isNotBlank).take(2).joinToString("") { it.take(1).uppercase() }
    Box(
        Modifier.size(size).background(color.copy(alpha = if (MaterialTheme.colorScheme.surface.red < 0.5f) 0.3f else 0.16f), CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Text(initials.ifEmpty { "?" }, color = color, fontWeight = FontWeight.SemiBold, fontSize = (size.value * 0.34f).sp)
    }
}

@Composable
fun ProjectTag(project: Project, modifier: Modifier = Modifier) {
    val color = projectColor(project.color)
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        Box(Modifier.size(8.dp).background(color, CircleShape))
        Text(
            project.name, color = color, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold,
            maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
    }
}

/** Agents without a name at the sign-in provider are stored under their email. */
fun agentLabel(agent: Agent?) = agent?.name?.substringBefore('@')?.ifBlank { null } ?: "another agent"

fun statusLabel(status: Status) = when (status) {
    Status.WAITING_FOR_AGENT -> "Waiting"
    Status.ACTIVE_HUMAN_SUPPORT -> "Open"
    Status.CLOSED -> "Resolved"
}

/** A card that explains something and offers the next step. */
@Composable
fun Notice(
    title: String,
    detail: String?,
    isError: Boolean = false,
    actions: (@Composable RowScope.() -> Unit)? = null,
) {
    val scheme = MaterialTheme.colorScheme
    Surface(
        Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.medium,
        color = if (isError) scheme.errorContainer else scheme.tertiaryContainer,
        contentColor = if (isError) scheme.onErrorContainer else scheme.onTertiaryContainer,
    ) {
        Column(Modifier.padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = if (actions == null) 14.dp else 4.dp)) {
            Text(title, style = MaterialTheme.typography.titleSmall)
            detail?.let { Text(it, Modifier.padding(top = 3.dp), style = MaterialTheme.typography.bodyMedium) }
            actions?.let { Row(content = it) }
        }
    }
}

@Composable
fun EmptyState(@DrawableRes icon: Int, title: String, detail: String, action: (@Composable () -> Unit)? = null) {
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 32.dp, vertical = 56.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(
            Modifier.size(64.dp).background(MaterialTheme.colorScheme.surfaceContainerHigh, CircleShape),
            contentAlignment = Alignment.Center,
        ) { Glyph(icon, null, Modifier.size(28.dp), MaterialTheme.colorScheme.onSurfaceVariant) }
        Text(title, Modifier.padding(top = 8.dp), style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
        Text(
            detail, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        action?.invoke()
    }
}
