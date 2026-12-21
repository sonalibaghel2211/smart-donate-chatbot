package com.galaxyweblinks.smartdonate.support.ui.inbox

import android.text.format.DateUtils
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.galaxyweblinks.smartdonate.support.data.api.InboxItem
import com.galaxyweblinks.smartdonate.support.data.api.Status
import java.time.Instant

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun InboxScreen(
    state: InboxState,
    agentId: String,
    onFilter: (InboxFilter) -> Unit,
    onRefresh: () -> Unit,
    onOpen: (String) -> Unit,
    onAssignedElsewhere: () -> Unit,
    onSettings: () -> Unit,
    onQuery: (String) -> Unit,
    onPriority: (String) -> Unit,
    notifications: @Composable () -> Unit,
) {
    val visible = state.filter.apply(state.conversations, agentId)
    var priorityMenu by remember { mutableStateOf(false) }
    LaunchedEffect(state.query, state.priority, state.filter) {
        kotlinx.coroutines.delay(300)
        onRefresh()
    }
    Column(Modifier.fillMaxSize()) {
        TopAppBar(title = { Text("Support inbox") }, actions = {
            TextButton(onClick = onSettings) { Text("Settings") }
        })
        notifications()
        OutlinedTextField(state.query, onQuery, Modifier.fillMaxWidth().padding(horizontal = 16.dp),
            label = { Text("Search store or message") }, singleLine = true)
        Box {
            TextButton(onClick = { priorityMenu = true }) { Text("Priority: ${state.priority.ifEmpty { "All" }}") }
            DropdownMenu(expanded = priorityMenu, onDismissRequest = { priorityMenu = false }) {
                listOf("", "URGENT", "HIGH", "NORMAL", "LOW").forEach { priority ->
                    DropdownMenuItem(text = { Text(priority.ifEmpty { "All" }) }, onClick = {
                        onPriority(priority); priorityMenu = false
                    })
                }
            }
        }
        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            items(InboxFilter.entries) { filter ->
                FilterChip(selected = state.filter == filter, onClick = { onFilter(filter) }, label = { Text(filter.label) })
            }
        }
        PullToRefreshBox(isRefreshing = state.loading, onRefresh = onRefresh, modifier = Modifier.weight(1f)) {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                state.error?.let { error ->
                    item { InboxMessage(error, onRefresh) }
                }
                if (visible.isEmpty() && !state.loading && state.error == null) {
                    item { InboxMessage("No conversations in this view.") }
                }
                items(visible, key = InboxItem::id) { item ->
                    val assignedElsewhere = item.assignedAgent?.id?.let { it != agentId } == true
                    InboxRow(item, assignedElsewhere) {
                        if (assignedElsewhere) onAssignedElsewhere() else onOpen(item.id)
                    }
                }
            }
        }
    }
}

@Composable
fun InboxRow(item: InboxItem, assignedElsewhere: Boolean, onOpen: () -> Unit) {
    val time = remember(item.updatedAt) {
        runCatching {
            DateUtils.getRelativeTimeSpanString(
                Instant.parse(item.updatedAt).toEpochMilli(), System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS,
            ).toString()
        }.getOrDefault("")
    }
    Surface(
        onClick = onOpen,
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = if (item.unread) MaterialTheme.colorScheme.surfaceContainerHigh else MaterialTheme.colorScheme.surfaceContainerLow,
    ) {
        Column(Modifier.padding(15.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    item.shop, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = if (item.unread) FontWeight.Bold else FontWeight.Medium,
                )
                if (item.unread) {
                    val color = MaterialTheme.colorScheme.primary
                    Canvas(Modifier.size(9.dp).testTag("unread-${item.id}").semantics { contentDescription = "Unread" }) {
                        drawCircle(color)
                    }
                }
                if (time.isNotBlank()) Text(time, style = MaterialTheme.typography.labelSmall)
            }
            Text(
                item.lastMessage?.text ?: "No messages yet", maxLines = 2, overflow = TextOverflow.Ellipsis,
                color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium,
            )
            Text("${item.priority}${if (item.overdue) " · Reply overdue" else ""}", style = MaterialTheme.typography.labelSmall)
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                StatusBadge(item.status)
                Text(
                    when {
                        assignedElsewhere -> "Assigned to ${item.assignedAgent?.name}"
                        item.assignedAgent != null -> item.assignedAgent.name
                        else -> "Unassigned"
                    },
                    style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
fun StatusBadge(status: Status) {
    val scheme = MaterialTheme.colorScheme
    val (label, background, foreground) = when (status) {
        Status.WAITING_FOR_AGENT -> Triple("Waiting", scheme.tertiaryContainer, scheme.onTertiaryContainer)
        Status.ACTIVE_HUMAN_SUPPORT -> Triple("Active", scheme.secondaryContainer, scheme.onSecondaryContainer)
        Status.CLOSED -> Triple("Closed", scheme.surfaceVariant, scheme.onSurfaceVariant)
    }
    Surface(color = background, contentColor = foreground, shape = RoundedCornerShape(20.dp)) {
        Text(label, Modifier.padding(horizontal = 9.dp, vertical = 4.dp), style = MaterialTheme.typography.labelSmall)
    }
}

@Composable
private fun InboxMessage(text: String, retry: (() -> Unit)? = null) {
    Box(Modifier.fillMaxWidth().padding(vertical = 36.dp), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant)
            retry?.let { TextButton(onClick = it) { Text("Retry") } }
        }
    }
}
