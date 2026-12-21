package com.galaxyweblinks.smartdonate.support.ui.conversation

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import com.galaxyweblinks.smartdonate.support.data.api.WorkspaceAction

@Composable
fun WorkspaceDialog(
    state: ConversationState, id: String, onDismiss: () -> Unit,
    onAction: (WorkspaceAction?) -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Priority and alerts") },
        text = {
            Column {
                if (state.workspaceBusy) Text("Loading…")
                state.workspaceError?.let {
                    Text(it)
                    TextButton(onClick = { onAction(null) }) { Text("Refresh") }
                }
                Text("Current priority: ${state.workspace?.conversation?.priority ?: "Loading…"}")
                Text("High and Urgent notify eligible agents.")
                listOf("URGENT", "HIGH", "NORMAL", "LOW").forEach { priority ->
                    TextButton(enabled = !state.workspaceBusy && state.workspace?.conversation != null &&
                        priority != state.workspace.conversation.priority,
                        onClick = { onAction(WorkspaceAction("priority", id, priority = priority)) }) {
                        Text(priority.lowercase().replaceFirstChar { it.uppercase() })
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Done") } },
    )
}
