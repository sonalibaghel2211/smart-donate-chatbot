package com.galaxyweblinks.smartdonate.support.ui.settings

import androidx.annotation.DrawableRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.galaxyweblinks.smartdonate.support.BuildConfig
import com.galaxyweblinks.smartdonate.support.R
import com.galaxyweblinks.smartdonate.support.data.api.Agent
import com.galaxyweblinks.smartdonate.support.data.api.Project
import com.galaxyweblinks.smartdonate.support.ui.components.Avatar
import com.galaxyweblinks.smartdonate.support.ui.components.Glyph
import com.galaxyweblinks.smartdonate.support.ui.components.GlyphButton
import com.galaxyweblinks.smartdonate.support.ui.components.Notice
import com.galaxyweblinks.smartdonate.support.ui.components.ProjectTag

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(
    agent: Agent,
    projects: List<Project>,
    notificationsEnabled: Boolean,
    firebaseConfigured: Boolean,
    busy: Boolean,
    onBack: () -> Unit,
    onNotificationSettings: () -> Unit,
    onDebugLog: () -> Unit,
    onSignOut: () -> Unit,
) {
    Column(Modifier.fillMaxSize()) {
        TopAppBar(
            title = { Text("Settings") },
            navigationIcon = { GlyphButton(R.drawable.ic_back, "Back to inbox", onClick = onBack) },
        )
        Column(
            Modifier.verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Card {
                Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                        Avatar(agent.name, MaterialTheme.colorScheme.primary, 52.dp)
                        Column {
                            Text(agent.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            agent.email?.let {
                                Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                    OutlinedButton(onClick = onSignOut, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
                        Text(if (busy) "Signing out…" else "Sign out or switch account")
                    }
                }
            }
            Card {
                SettingRow(
                    R.drawable.ic_bell, "Notifications",
                    when {
                        !firebaseConfigured -> "Not set up in this build"
                        notificationsEnabled -> "On"
                        else -> "Off. Tap to turn on"
                    },
                    onNotificationSettings,
                )
                HorizontalDivider(Modifier.padding(start = 56.dp), color = MaterialTheme.colorScheme.outlineVariant)
                SettingRow(R.drawable.ic_log, "Debug log", "See what went wrong and share it", onDebugLog)
            }
            if (projects.isNotEmpty()) Card {
                Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Projects in this inbox", style = MaterialTheme.typography.titleSmall)
                    projects.forEach { ProjectTag(it) }
                }
            }
            Text(
                "Version ${BuildConfig.VERSION_NAME}", Modifier.padding(horizontal = 18.dp),
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun Card(content: @Composable () -> Unit) {
    Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainerLow) {
        Column { content() }
    }
}

@Composable
private fun SettingRow(@DrawableRes icon: Int, title: String, detail: String, onClick: () -> Unit) {
    Surface(onClick = onClick, color = Color.Transparent) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 16.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Glyph(icon, null, Modifier.size(24.dp), MaterialTheme.colorScheme.primary)
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleSmall)
                Text(detail, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Glyph(R.drawable.ic_next, null, Modifier.size(20.dp), MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
fun NotificationBanner(onSettings: () -> Unit, onDismiss: () -> Unit) {
    Column(Modifier.padding(vertical = 8.dp)) {
        Notice("Notifications are off", "You won't hear about new messages while the app is closed.") {
            TextButton(onClick = onSettings) { Text("Turn on") }
            TextButton(onClick = onDismiss) { Text("Not now") }
        }
    }
}
