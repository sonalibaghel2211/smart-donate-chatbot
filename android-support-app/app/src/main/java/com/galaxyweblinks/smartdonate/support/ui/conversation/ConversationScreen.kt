package com.galaxyweblinks.smartdonate.support.ui.conversation

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.galaxyweblinks.smartdonate.support.data.api.ChatMessage
import com.galaxyweblinks.smartdonate.support.data.api.Status
import com.galaxyweblinks.smartdonate.support.data.api.WorkspaceAction
import com.galaxyweblinks.smartdonate.support.ui.inbox.StatusBadge

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ConversationScreen(
    state: ConversationState,
    onBack: () -> Unit,
    onDraft: (String) -> Unit,
    onSend: () -> Unit,
    onRetry: (String) -> Unit,
    onReload: () -> Unit,
    onOlder: () -> Unit,
    onJoin: () -> Unit,
    onClose: () -> Unit,
    onSuggestions: () -> Unit,
    onCheckWriting: () -> Unit,
    onDismissCorrection: () -> Unit,
    onWorkspace: (WorkspaceAction?) -> Unit,
    onHistory: (String) -> Unit,
) {
    val conversation = state.conversation
    var confirmClose by remember { mutableStateOf(false) }
    var expandedSuggestion by remember(conversation?.id, state.suggestions) { mutableStateOf<Int?>(null) }
    var replacement by remember(conversation?.id) { mutableStateOf<String?>(null) }
    var toolsOpen by remember(conversation?.id) { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().imePadding()) {
        TopAppBar(
            title = {
                Text(conversation?.shop ?: "Conversation", maxLines = 1, overflow = TextOverflow.Ellipsis)
            },
            navigationIcon = { TextButton(onClick = onBack) { Text("Inbox") } },
        )
        if (conversation == null) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                if (state.loading) CircularProgressIndicator()
                else Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(state.error ?: "Could not open the conversation.")
                    TextButton(onClick = onReload) { Text("Retry") }
                }
            }
            return
        }
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            StatusBadge(conversation.status)
            TextButton(onClick = { toolsOpen = true; onWorkspace(null) }) { Text("Agent tools") }
            if (conversation.status != Status.CLOSED) {
                Row {
                    if (conversation.assignedAgent == null) {
                        TextButton(onClick = onJoin, enabled = !state.updating) { Text("Join") }
                    }
                    TextButton(onClick = { confirmClose = true }, enabled = !state.updating) { Text("Close chat") }
                }
            }
        }

        val list = rememberLazyListState()
        val messages = conversation.messages
        LaunchedEffect(conversation.id, messages.lastOrNull { it.role == "user" || it.role == "agent" }?.id) {
            if (conversation.status != Status.CLOSED) onSuggestions()
        }
        LaunchedEffect(messages.lastOrNull()?.id, state.pending.lastOrNull()?.id) {
            val count = messages.size + state.pending.size + if (conversation.hasMore) 1 else 0
            if (count > 0) list.scrollToItem(count - 1)
        }
        LazyColumn(
            state = list,
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (conversation.hasMore) item(key = "older") {
                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    TextButton(onClick = onOlder, enabled = !state.loadingOlder) {
                        Text(if (state.loadingOlder) "Loading…" else "Load older messages")
                    }
                }
            }
            items(messages, key = ChatMessage::id) { message ->
                when (message.role) {
                    "system" -> Text(
                        message.text, Modifier.fillMaxWidth().padding(vertical = 4.dp),
                        style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    else -> MessageBubble(
                        message.text, when (message.role) {
                            "agent" -> message.senderName ?: "Support"
                            "assistant" -> "AI assistant"
                            else -> "Merchant"
                        }, ownSide = message.role == "agent",
                    )
                }
            }
            items(state.pending, key = PendingReply::id) { reply ->
                MessageBubble(reply.text, if (reply.sending) "Sending…" else "Message not sent", ownSide = true) {
                    if (!reply.sending && conversation.status != Status.CLOSED) {
                        TextButton(onClick = { onRetry(reply.id) }) { Text("Retry") }
                    }
                }
            }
        }
        state.error?.let {
            Text(it, Modifier.padding(horizontal = 16.dp, vertical = 4.dp), color = MaterialTheme.colorScheme.error)
        }
        if (conversation.status != Status.CLOSED) {
            if (state.suggestions.isNotEmpty()) {
                Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
                    Text("Suggested support replies", style = MaterialTheme.typography.labelMedium)
                    state.suggestions.forEachIndexed { index, suggestion ->
                        TextButton(onClick = { expandedSuggestion = if (expandedSuggestion == index) null else index }) {
                            Text(suggestion.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        if (expandedSuggestion == index) {
                            Text(suggestion.text, Modifier.heightIn(max = 120.dp).verticalScroll(rememberScrollState()))
                            TextButton(onClick = {
                                if (state.draft.isNotBlank() && state.draft.trim() != suggestion.text.trim()) replacement = suggestion.text
                                else onDraft(suggestion.text)
                                expandedSuggestion = null
                            }) { Text("Use reply") }
                        }
                    }
                }
            }
            state.correction?.let { corrected ->
                Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
                    Text("Suggested correction", style = MaterialTheme.typography.labelMedium)
                    Text(corrected, style = MaterialTheme.typography.bodyMedium, maxLines = 4, overflow = TextOverflow.Ellipsis)
                    Row {
                        TextButton(onClick = { onDraft(corrected) }) { Text("Use this") }
                        TextButton(onClick = onDismissCorrection) { Text("Keep mine") }
                    }
                }
            }
            if (state.draft.isNotBlank()) {
                TextButton(onClick = onCheckWriting, enabled = !state.checkingWriting) {
                    Text(if (state.checkingWriting) "Checking…" else "Check writing")
                }
            }
            if (state.writingError) Text("Writing check unavailable. You can still send your reply.", Modifier.padding(horizontal = 16.dp))
            ReplyComposer(state.draft, state.canSend, onDraft, onSend)
        } else {
            Text("This conversation is closed.", Modifier.padding(16.dp), style = MaterialTheme.typography.bodyMedium)
        }
    }
    if (toolsOpen && conversation != null) {
        WorkspaceDialog(state, conversation.id, onDismiss = { toolsOpen = false }, onAction = onWorkspace,
            onHistory = { toolsOpen = false; onHistory(it) },
            onReply = { text ->
                toolsOpen = false
                if (state.draft.isNotBlank() && state.draft.trim() != text.trim()) replacement = text
                else onDraft(text)
            })
    }
    replacement?.let { suggested ->
        AlertDialog(
            onDismissRequest = { replacement = null },
            title = { Text("Replace your current draft?") },
            confirmButton = { TextButton(onClick = { onDraft(suggested); replacement = null }) { Text("Replace draft") } },
            dismissButton = { TextButton(onClick = { replacement = null }) { Text("Cancel") } },
        )
    }
    if (confirmClose) {
        AlertDialog(
            onDismissRequest = { confirmClose = false },
            title = { Text("Close this conversation?") },
            text = { Text("The merchant will see that this conversation is closed.") },
            confirmButton = {
                TextButton(onClick = { confirmClose = false; onClose() }) { Text("Close conversation") }
            },
            dismissButton = { TextButton(onClick = { confirmClose = false }) { Text("Cancel") } },
        )
    }
}

@Composable
fun ReplyComposer(draft: String, canSend: Boolean, onDraft: (String) -> Unit, onSend: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        OutlinedTextField(
            value = draft, onValueChange = onDraft,
            modifier = Modifier.weight(1f), label = { Text("Reply") },
            minLines = 2, maxLines = 5, supportingText = { Text("${draft.length}/$ReplyLimit") },
        )
        Button(onClick = onSend, enabled = canSend && canSendReply(draft), modifier = Modifier.testTag("send-reply")) {
            Text("Send")
        }
    }
}

@Composable
private fun MessageBubble(text: String, label: String, ownSide: Boolean, trailing: @Composable () -> Unit = {}) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = if (ownSide) Arrangement.End else Arrangement.Start) {
        Surface(
            modifier = Modifier.widthIn(max = 360.dp),
            shape = RoundedCornerShape(16.dp),
            color = if (ownSide) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainerHigh,
            contentColor = if (ownSide) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurface,
        ) {
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(label, style = MaterialTheme.typography.labelMedium)
                Text(text, style = MaterialTheme.typography.bodyMedium)
                trailing()
            }
        }
    }
}
