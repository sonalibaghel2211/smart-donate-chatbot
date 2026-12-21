package com.galaxyweblinks.smartdonate.support.ui.conversation

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.galaxyweblinks.smartdonate.support.data.api.WorkspaceAction

@Composable
fun WorkspaceDialog(
    state: ConversationState, id: String, onDismiss: () -> Unit,
    onAction: (WorkspaceAction?) -> Unit, onReply: (String) -> Unit, onHistory: (String) -> Unit,
) {
    var note by remember(id) { mutableStateOf("") }
    var title by remember(id) { mutableStateOf("") }
    var reply by remember(id) { mutableStateOf("") }
    var pendingNote by remember(id) { mutableStateOf(false) }
    var pendingTemplate by remember(id) { mutableStateOf(false) }
    val data = state.workspace
    LaunchedEffect(data, state.workspaceBusy) {
        if (pendingNote && data?.notes?.lastOrNull()?.text == note.trim() && !state.workspaceBusy) {
            note = ""
            pendingNote = false
        }
        if (pendingTemplate && data?.replies?.any { it.title == title.trim() && it.text == reply.trim() } == true && !state.workspaceBusy) {
            title = ""; reply = ""; pendingTemplate = false
        }
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Agent tools") },
        text = {
            Column(Modifier.heightIn(max = 480.dp).verticalScroll(rememberScrollState())) {
                if (state.workspaceBusy) Text("Loading…")
                state.workspaceError?.let { Text(it); TextButton(onClick = { onAction(null) }) { Text("Refresh") } }
                data?.conversation?.let { conversation ->
                    Text("Customer store: ${conversation.shop}")
                    Text("Priority: ${conversation.priority}")
                    listOf("URGENT", "HIGH", "NORMAL", "LOW").forEach { priority ->
                        TextButton(enabled = !state.workspaceBusy && priority != conversation.priority,
                            onClick = { onAction(WorkspaceAction("priority", id, priority = priority)) }) { Text(priority) }
                    }
                }
                Text("Previous conversations")
                if (data?.history?.isEmpty() == true) Text("No previous conversations.")
                data?.history?.forEach {
                    TextButton(onClick = { onHistory(it.id) }) {
                        Text("${it.status}: ${it.messages.firstOrNull()?.content ?: "No customer message"}")
                    }
                }
                Text("Saved replies")
                data?.replies?.forEach {
                    TextButton(onClick = { onReply(it.text) }) { Text("Use: ${it.title}") }
                    TextButton(enabled = !state.workspaceBusy, onClick = { onAction(WorkspaceAction("deleteReply", id, id = it.id)) }) { Text("Delete") }
                }
                OutlinedTextField(title, { title = it.take(100) }, label = { Text("Template title") })
                OutlinedTextField(reply, { reply = it.take(1000) }, label = { Text("Reusable reply") })
                TextButton(enabled = !state.workspaceBusy && title.isNotBlank() && reply.isNotBlank(), onClick = {
                    pendingTemplate = true
                    onAction(WorkspaceAction("saveReply", id, text = reply, title = title))
                }) { Text("Save template") }
                Text("Private agent notes")
                Text("Only authorized agents can see these notes.")
                data?.notes?.forEach { Text("${it.agent.name}: ${it.text}") }
                OutlinedTextField(note, { note = it.take(2000) }, label = { Text("Private note") })
                TextButton(enabled = !state.workspaceBusy && note.isNotBlank(), onClick = {
                    pendingNote = true
                    onAction(WorkspaceAction("note", id, text = note))
                }) { Text("Add note") }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Done") } },
    )
}
