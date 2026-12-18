package com.galaxyweblinks.smartdonate.support.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.galaxyweblinks.smartdonate.support.data.api.Agent

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(
    agent: Agent,
    notificationsEnabled: Boolean,
    firebaseConfigured: Boolean,
    busy: Boolean,
    onBack: () -> Unit,
    onNotificationSettings: () -> Unit,
    onSignOut: () -> Unit,
    banner: @Composable () -> Unit,
) {
    Column(Modifier.fillMaxSize()) {
        TopAppBar(title = { Text("Settings") }, navigationIcon = {
            TextButton(onClick = onBack) { Text("Inbox") }
        })
        banner()
        Column(
            Modifier.verticalScroll(rememberScrollState()).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            SettingCard("Signed-in account") {
                Text(agent.name, style = MaterialTheme.typography.titleMedium)
                agent.email?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
            }
            SettingCard("Notifications") {
                Text(
                    when {
                        !firebaseConfigured -> "Firebase is not configured for this build."
                        notificationsEnabled -> "Support notifications are enabled."
                        else -> "Support notifications are off."
                    },
                    style = MaterialTheme.typography.bodyMedium,
                )
                TextButton(onClick = onNotificationSettings) { Text("System notification settings") }
            }
            OutlinedButton(onClick = onSignOut, enabled = !busy) { Text(if (busy) "Signing out…" else "Sign out") }
        }
    }
}

@Composable
private fun SettingCard(title: String, content: @Composable () -> Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth(), color = MaterialTheme.colorScheme.surfaceContainer,
        shape = RoundedCornerShape(16.dp),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
            content()
        }
    }
}

@Composable
fun NotificationBanner(onSettings: () -> Unit, onDismiss: () -> Unit) {
    Surface(
        Modifier.padding(horizontal = 16.dp, vertical = 8.dp).fillMaxWidth(),
        color = MaterialTheme.colorScheme.tertiaryContainer, shape = RoundedCornerShape(12.dp),
    ) {
        Column(Modifier.padding(start = 12.dp, end = 12.dp, top = 10.dp)) {
            Text("Notifications are off. Open Settings to receive new support alerts.")
            Row {
                TextButton(onClick = onSettings) { Text("Open settings") }
                TextButton(onClick = onDismiss) { Text("Dismiss") }
            }
        }
    }
}
