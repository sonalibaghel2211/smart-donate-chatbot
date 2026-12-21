package com.galaxyweblinks.smartdonate.support.ui.diagnostics

import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.galaxyweblinks.smartdonate.support.R
import com.galaxyweblinks.smartdonate.support.ui.components.EmptyState
import com.galaxyweblinks.smartdonate.support.ui.components.GlyphButton

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DebugLogScreen(lines: List<String>, export: () -> String, onClear: () -> Unit, onBack: () -> Unit) {
    val context = LocalContext.current
    BackHandler(onBack = onBack)
    Column(Modifier.fillMaxSize()) {
        TopAppBar(
            title = { Text("Debug log") },
            navigationIcon = { GlyphButton(R.drawable.ic_back, "Back", onClick = onBack) },
            actions = {
                TextButton(onClick = onClear, enabled = lines.isNotEmpty()) { Text("Clear") }
                GlyphButton(R.drawable.ic_share, "Share debug log", enabled = lines.isNotEmpty()) {
                    val send = Intent(Intent.ACTION_SEND).setType("text/plain")
                        .putExtra(Intent.EXTRA_SUBJECT, "Support Inbox debug log")
                        .putExtra(Intent.EXTRA_TEXT, export())
                    context.startActivity(Intent.createChooser(send, "Share debug log"))
                }
            },
        )
        Text(
            "Saved only on this phone. Emails, messages and sign-in keys are left out, so it is safe to share with your developer.",
            Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
            style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (lines.isEmpty()) {
            EmptyState(R.drawable.ic_log, "Nothing recorded yet", "Sign-in steps, server calls and alerts appear here.")
        } else SelectionContainer {
            LazyColumn(
                Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                items(lines.asReversed()) { line ->
                    val problem = "ailed" in line || "refused" in line || "CRASH" in line || Regex("→ [45]\\d\\d").containsMatchIn(line)
                    Text(
                        line, fontFamily = FontFamily.Monospace, fontSize = 12.sp, lineHeight = 17.sp,
                        color = if (problem) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                    )
                }
            }
        }
    }
}
