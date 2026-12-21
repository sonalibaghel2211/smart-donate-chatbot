package com.galaxyweblinks.smartdonate.support.ui.conversation

import android.text.format.DateFormat
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.galaxyweblinks.smartdonate.support.R
import com.galaxyweblinks.smartdonate.support.data.api.ChatMessage
import com.galaxyweblinks.smartdonate.support.data.api.Conversation
import com.galaxyweblinks.smartdonate.support.data.api.ReplySuggestion
import com.galaxyweblinks.smartdonate.support.data.api.Status
import com.galaxyweblinks.smartdonate.support.ui.components.EmptyState
import com.galaxyweblinks.smartdonate.support.ui.components.Glyph
import com.galaxyweblinks.smartdonate.support.ui.components.GlyphButton
import com.galaxyweblinks.smartdonate.support.ui.components.statusLabel
import com.galaxyweblinks.smartdonate.support.ui.components.storeName
import com.galaxyweblinks.smartdonate.support.ui.inbox.Priorities
import com.galaxyweblinks.smartdonate.support.ui.inbox.priorityLabel
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private fun ChatMessage.moment() = runCatching { Instant.parse(createdAt).atZone(ZoneId.systemDefault()) }.getOrNull()

private fun dayLabel(day: LocalDate): String = when (day) {
    LocalDate.now() -> "Today"
    LocalDate.now().minusDays(1) -> "Yesterday"
    else -> day.format(DateTimeFormatter.ofPattern(if (day.year == LocalDate.now().year) "EEEE, d MMMM" else "d MMMM yyyy", Locale.getDefault()))
}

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
    onReopen: () -> Unit,
    onSuggestions: () -> Unit,
    onCheckWriting: () -> Unit,
    onDismissCorrection: () -> Unit,
    onPriority: (String) -> Unit,
) {
    val conversation = state.conversation
    var confirmClose by remember { mutableStateOf(false) }
    var preview by remember(conversation?.id) { mutableStateOf<ReplySuggestion?>(null) }
    Column(Modifier.fillMaxSize().imePadding()) {
        ConversationHeader(conversation, state.updating, onBack, onPriority, onClose = { confirmClose = true })
        if (conversation == null) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                if (state.loading) CircularProgressIndicator()
                else EmptyState(R.drawable.ic_close, "This conversation didn't open", state.error ?: "Check your connection, then try again.") {
                    TextButton(onClick = onReload) { Text("Try again") }
                }
            }
            return
        }
        MessageList(state, conversation, onSuggestions, onOlder, onRetry, Modifier.weight(1f))
        state.error?.let {
            Text(
                it, Modifier.padding(horizontal = 20.dp, vertical = 6.dp),
                style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error,
            )
        }
        Surface(color = MaterialTheme.colorScheme.surfaceContainerLow) {
            Column {
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                when {
                    conversation.status == Status.CLOSED -> BottomAction("This conversation is resolved.", "Reopen", !state.updating, onReopen)
                    else -> {
                        if (conversation.assignedAgent == null) {
                            BottomAction("No one has picked this up yet.", "Join", !state.updating, onJoin)
                        }
                        Suggestions(state.suggestions) { preview = it }
                        state.correction?.let { Correction(it, onUse = { onDraft(it) }, onDismissCorrection) }
                        if (state.writingError) Text(
                            "The writing check isn't available. You can still send your reply.",
                            Modifier.padding(horizontal = 20.dp, vertical = 6.dp), style = MaterialTheme.typography.bodySmall,
                        )
                        ReplyComposer(
                            state.draft, state.canSend, onDraft, onSend,
                            checking = state.checkingWriting, onCheckWriting = onCheckWriting,
                        )
                    }
                }
            }
        }
    }
    preview?.let { suggestion ->
        val replaces = state.draft.isNotBlank() && state.draft.trim() != suggestion.text.trim()
        AlertDialog(
            onDismissRequest = { preview = null },
            title = { Text(suggestion.title) },
            text = { Text(suggestion.text, Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState())) },
            confirmButton = {
                TextButton(onClick = { onDraft(suggestion.text); preview = null }) {
                    Text(if (replaces) "Replace my draft" else "Use this reply")
                }
            },
            dismissButton = { TextButton(onClick = { preview = null }) { Text("Cancel") } },
        )
    }
    if (confirmClose) AlertDialog(
        onDismissRequest = { confirmClose = false },
        title = { Text("Mark as resolved?") },
        text = { Text("The merchant will see that this conversation is closed. You can reopen it later.") },
        confirmButton = { TextButton(onClick = { confirmClose = false; onClose() }) { Text("Mark as resolved") } },
        dismissButton = { TextButton(onClick = { confirmClose = false }) { Text("Cancel") } },
    )
}

@Composable
private fun ConversationHeader(
    conversation: Conversation?, updating: Boolean, onBack: () -> Unit, onPriority: (String) -> Unit, onClose: () -> Unit,
) {
    var menu by remember { mutableStateOf(false) }
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        GlyphButton(R.drawable.ic_back, "Back to inbox", onClick = onBack)
        if (conversation == null) return@Row
        val name = storeName(conversation.shop)
        Column(Modifier.weight(1f).padding(start = 4.dp, end = 12.dp), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleMedium)
            val urgent = conversation.priority == "URGENT" && conversation.status != Status.CLOSED
            Text(
                listOfNotNull(conversation.project.name, statusLabel(conversation.status), "Urgent".takeIf { urgent }).joinToString(" · "),
                maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall,
                color = if (urgent) scheme.error else scheme.onSurfaceVariant,
            )
        }
        Box {
            GlyphButton(R.drawable.ic_more, "Conversation options", enabled = !updating) { menu = true }
            DropdownMenu(menu, onDismissRequest = { menu = false }) {
                Text(
                    "Priority", Modifier.padding(horizontal = 14.dp, vertical = 6.dp),
                    style = MaterialTheme.typography.labelMedium, color = scheme.onSurfaceVariant,
                )
                Priorities.forEach { value ->
                    DropdownMenuItem(
                        text = { Text(priorityLabel(value)) },
                        trailingIcon = { if (value == conversation.priority) Glyph(R.drawable.ic_check, "Selected") },
                        onClick = { menu = false; if (value != conversation.priority) onPriority(value) },
                    )
                }
                if (conversation.status != Status.CLOSED) {
                    HorizontalDivider()
                    DropdownMenuItem(text = { Text("Mark as resolved") }, onClick = { menu = false; onClose() })
                }
            }
        }
    }
    HorizontalDivider(color = scheme.outlineVariant)
}

@Composable
private fun MessageList(
    state: ConversationState, conversation: Conversation, onSuggestions: () -> Unit,
    onOlder: () -> Unit, onRetry: (String) -> Unit, modifier: Modifier,
) {
    val list = rememberLazyListState()
    val messages = conversation.messages
    LaunchedEffect(conversation.id, messages.lastOrNull { it.role == "user" || it.role == "agent" }?.id) {
        if (conversation.status != Status.CLOSED) onSuggestions()
    }
    LaunchedEffect(messages.lastOrNull()?.id, state.pending.lastOrNull()?.id) {
        val count = messages.size + state.pending.size + if (conversation.hasMore) 1 else 0
        if (count > 0) list.scrollToItem(count - 1)
    }
    LazyColumn(modifier.fillMaxWidth(), list, contentPadding = PaddingValues(horizontal = 16.dp, vertical = 14.dp)) {
        if (conversation.hasMore) item(key = "older") {
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                TextButton(onClick = onOlder, enabled = !state.loadingOlder) {
                    Text(if (state.loadingOlder) "Loading…" else "Load older messages")
                }
            }
        }
        itemsIndexed(messages, key = { _, message -> message.id }) { index, message ->
            val previous = messages.getOrNull(index - 1)
            val moment = remember(message.createdAt) { message.moment() }
            val newDay = moment?.toLocalDate() != previous?.moment()?.toLocalDate()
            Column {
                if (newDay && moment != null) Text(
                    dayLabel(moment.toLocalDate()), Modifier.fillMaxWidth().padding(top = 14.dp, bottom = 10.dp),
                    style = MaterialTheme.typography.labelMedium, textAlign = TextAlign.Center,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (message.role == "system") Text(
                    message.text, Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 10.dp),
                    style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                ) else MessageBubble(
                    message.text,
                    sender = when (message.role) {
                        // The header already names the merchant, and the agent knows their own messages.
                        "agent" -> message.senderName?.takeIf { it != conversation.assignedAgent?.name }
                        "assistant" -> "AI assistant"
                        else -> null
                    }?.takeIf { newDay || previous?.role != message.role || previous.senderName != message.senderName },
                    startsGroup = newDay || previous?.role != message.role,
                    time = moment?.let { DateFormat.getTimeFormat(LocalContext.current).format(java.util.Date.from(it.toInstant())) },
                    ownSide = message.role == "agent",
                    faint = message.role == "assistant",
                )
            }
        }
        items(state.pending, key = PendingReply::id) { reply ->
            MessageBubble(reply.text, null, true, if (reply.sending) "Sending…" else "Not sent", ownSide = true, faint = false) {
                if (!reply.sending && conversation.status != Status.CLOSED) {
                    TextButton(onClick = { onRetry(reply.id) }) { Text("Retry") }
                }
            }
        }
    }
}

@Composable
private fun MessageBubble(
    text: String, sender: String?, startsGroup: Boolean, time: String?, ownSide: Boolean, faint: Boolean, trailing: @Composable () -> Unit = {},
) {
    val scheme = MaterialTheme.colorScheme
    val side = if (ownSide) Alignment.End else Alignment.Start
    Column(Modifier.fillMaxWidth().padding(top = if (startsGroup) 10.dp else 3.dp), horizontalAlignment = side) {
        sender?.let {
            Text(
                it, Modifier.padding(horizontal = 6.dp, vertical = 3.dp),
                style = MaterialTheme.typography.labelMedium, color = scheme.onSurfaceVariant,
            )
        }
        Surface(
            Modifier.padding(start = if (ownSide) 48.dp else 0.dp, end = if (ownSide) 0.dp else 48.dp).widthIn(max = 480.dp),
            shape = RoundedCornerShape(16.dp),
            color = if (ownSide) scheme.primaryContainer else if (faint) scheme.surface else scheme.surfaceContainerHigh,
            contentColor = if (ownSide) scheme.onPrimaryContainer else scheme.onSurface,
            border = if (faint) BorderStroke(1.dp, scheme.outlineVariant) else null,
        ) {
            Column(Modifier.padding(start = 14.dp, end = 14.dp, top = 10.dp, bottom = 7.dp)) {
                SelectionContainer { Text(text, style = MaterialTheme.typography.bodyMedium) }
                time?.let {
                    Text(
                        it, Modifier.align(Alignment.End).padding(top = 2.dp), style = MaterialTheme.typography.labelSmall,
                        color = if (ownSide) scheme.onPrimaryContainer.copy(alpha = 0.7f) else scheme.onSurfaceVariant,
                    )
                }
            }
        }
        trailing()
    }
}

@Composable
private fun BottomAction(text: String, action: String, enabled: Boolean, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 16.dp, top = 10.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(text, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
        Button(onClick = onClick, enabled = enabled) { Text(action) }
    }
}

@Composable
private fun Suggestions(suggestions: List<ReplySuggestion>, onOpen: (ReplySuggestion) -> Unit) {
    if (suggestions.isEmpty()) return
    Row(
        Modifier.horizontalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        suggestions.forEach { suggestion ->
            Surface(
                onClick = { onOpen(suggestion) }, shape = MaterialTheme.shapes.medium,
                color = MaterialTheme.colorScheme.secondaryContainer, contentColor = MaterialTheme.colorScheme.onSecondaryContainer,
            ) {
                Row(
                    Modifier.widthIn(max = 320.dp).padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Glyph(R.drawable.ic_sparkle, null, Modifier.size(16.dp))
                    Text("Suggested reply: ${suggestion.text}", maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelLarge)
                }
            }
        }
    }
}

@Composable
private fun Correction(text: String, onUse: () -> Unit, onDismiss: () -> Unit) {
    Surface(
        Modifier.padding(start = 16.dp, end = 16.dp, top = 10.dp).fillMaxWidth(), shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.secondaryContainer, contentColor = MaterialTheme.colorScheme.onSecondaryContainer,
    ) {
        Column(Modifier.padding(start = 14.dp, end = 14.dp, top = 12.dp)) {
            Text("Suggested correction", style = MaterialTheme.typography.labelMedium)
            Text(text, Modifier.padding(top = 4.dp).heightIn(max = 140.dp).verticalScroll(rememberScrollState()), style = MaterialTheme.typography.bodyMedium)
            Row {
                TextButton(onClick = onUse) { Text("Use this") }
                TextButton(onClick = onDismiss) { Text("Keep mine") }
            }
        }
    }
}

@Composable
fun ReplyComposer(
    draft: String, canSend: Boolean, onDraft: (String) -> Unit, onSend: () -> Unit,
    checking: Boolean = false, onCheckWriting: () -> Unit = {},
) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        TextField(
            draft, onDraft, Modifier.weight(1f), placeholder = { Text("Write a reply") }, maxLines = 6,
            shape = MaterialTheme.shapes.extraLarge,
            trailingIcon = if (draft.isBlank()) null else {
                {
                    if (checking) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                    else GlyphButton(R.drawable.ic_sparkle, "Check my writing", onClick = onCheckWriting)
                }
            },
            supportingText = if (draft.length < ReplyLimit - 150) null else {
                { Text("${ReplyLimit - draft.length} characters left") }
            },
            colors = TextFieldDefaults.colors(
                focusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
                unfocusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
                focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
            ),
        )
        FilledIconButton(
            onClick = onSend, enabled = canSend && canSendReply(draft), shape = CircleShape,
            modifier = Modifier.padding(bottom = 3.dp).size(50.dp).testTag("send-reply"),
        ) { Glyph(R.drawable.ic_send, "Send reply", Modifier.size(22.dp)) }
    }
}
