package com.galaxyweblinks.smartdonate.support.ui.inbox

import android.content.Context
import android.text.format.DateFormat
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.galaxyweblinks.smartdonate.support.R
import com.galaxyweblinks.smartdonate.support.data.api.Agent
import com.galaxyweblinks.smartdonate.support.data.api.InboxItem
import com.galaxyweblinks.smartdonate.support.data.api.Project
import com.galaxyweblinks.smartdonate.support.data.api.Status
import com.galaxyweblinks.smartdonate.support.ui.components.Avatar
import com.galaxyweblinks.smartdonate.support.ui.components.EmptyState
import com.galaxyweblinks.smartdonate.support.ui.components.Glyph
import com.galaxyweblinks.smartdonate.support.ui.components.GlyphButton
import com.galaxyweblinks.smartdonate.support.ui.components.Notice
import com.galaxyweblinks.smartdonate.support.ui.components.storeName
import com.galaxyweblinks.smartdonate.support.ui.theme.projectColor
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Date

internal val Priorities = listOf("URGENT", "HIGH", "NORMAL", "LOW")
internal fun priorityLabel(value: String) = value.lowercase().replaceFirstChar(Char::uppercase)

@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable
fun InboxScreen(
    state: InboxState,
    agent: Agent,
    onFilter: (InboxFilter) -> Unit,
    onProject: (String) -> Unit,
    onRefresh: () -> Unit,
    onOpen: (String) -> Unit,
    onAssignedElsewhere: (InboxItem) -> Unit,
    onSettings: () -> Unit,
    onQuery: (String) -> Unit,
    notifications: @Composable () -> Unit,
) {
    val visible = state.filter.apply(state.conversations, agent.id)
    LaunchedEffect(state.query, state.filter, state.project) {
        kotlinx.coroutines.delay(300)
        onRefresh()
    }
    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, top = 14.dp, bottom = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Inbox", Modifier.weight(1f), style = MaterialTheme.typography.headlineMedium)
            Surface(
                onClick = onSettings, shape = CircleShape, color = Color.Transparent,
                modifier = Modifier.semantics { contentDescription = "Account and settings" },
            ) { Box(Modifier.padding(5.dp)) { Avatar(agent.name, MaterialTheme.colorScheme.primary, 36.dp) } }
        }
        SearchField(state.query, onQuery)
        if (state.projects.size > 1) ProjectSwitcher(state.projects, state.project, onProject)
        Row(
            Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 2.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            InboxFilter.entries.forEach { filter ->
                FilterChip(
                    selected = state.filter == filter, onClick = { onFilter(filter) }, label = { Text(filter.label) },
                    shape = CircleShape, border = null,
                    colors = FilterChipDefaults.filterChipColors(
                        containerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
                        selectedContainerColor = MaterialTheme.colorScheme.primaryContainer,
                        labelColor = MaterialTheme.colorScheme.onSurfaceVariant,
                        selectedLabelColor = MaterialTheme.colorScheme.onPrimaryContainer,
                    ),
                )
            }
        }
        Box(Modifier.padding(horizontal = 16.dp)) { notifications() }
        PullToRefreshBox(
            isRefreshing = state.loading && state.conversations.isNotEmpty(), onRefresh = onRefresh, modifier = Modifier.weight(1f),
        ) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = 6.dp, bottom = 24.dp)) {
                state.error?.let { error ->
                    item {
                        Box(Modifier.padding(16.dp)) {
                            Notice(error, "Check your connection. Conversations below may be out of date.", isError = true) {
                                TextButton(onClick = onRefresh) { Text("Try again") }
                            }
                        }
                    }
                }
                if (state.loading && state.conversations.isEmpty()) items(6) { LoadingRow() }
                else if (visible.isEmpty() && state.error == null) item { EmptyInbox(state, onQuery, onFilter, onProject) }
                items(visible, key = InboxItem::id) { item ->
                    val assignedElsewhere = item.assignedAgent?.id?.let { it != agent.id } == true
                    InboxRow(item, assignedElsewhere, showProject = state.projects.size > 1 && state.project.isEmpty()) {
                        if (assignedElsewhere) onAssignedElsewhere(item) else onOpen(item.id)
                    }
                }
            }
        }
    }
}

@Composable
private fun SearchField(query: String, onQuery: (String) -> Unit) {
    TextField(
        query, onQuery, Modifier.fillMaxWidth().padding(horizontal = 16.dp),
        placeholder = { Text("Search") }, singleLine = true, shape = CircleShape,
        leadingIcon = { Glyph(R.drawable.ic_search, null, Modifier.size(22.dp)) },
        trailingIcon = if (query.isEmpty()) null else { { GlyphButton(R.drawable.ic_close, "Clear search") { onQuery("") } } },
        colors = TextFieldDefaults.colors(
            focusedContainerColor = MaterialTheme.colorScheme.surfaceContainer,
            unfocusedContainerColor = MaterialTheme.colorScheme.surfaceContainer,
            focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
        ),
    )
}

/** Quiet tabs with an underline, so they don't compete with the filters below them. */
@Composable
private fun ProjectSwitcher(projects: List<Project>, selected: String, onProject: (String) -> Unit) {
    Row(
        Modifier.horizontalScroll(rememberScrollState()).padding(start = 8.dp, end = 8.dp, top = 6.dp, bottom = 6.dp),
    ) {
        (listOf(Project("", "All apps", "")) + projects).forEach { project ->
            val color = if (project.id.isEmpty()) MaterialTheme.colorScheme.onSurface else projectColor(project.color)
            val isSelected = project.id == selected
            Surface(selected = isSelected, onClick = { onProject(project.id) }, shape = MaterialTheme.shapes.small, color = Color.Transparent) {
                Text(
                    project.name,
                    Modifier.padding(horizontal = 12.dp).drawBehind {
                        if (isSelected) drawLine(color, Offset(0f, size.height), Offset(size.width, size.height), 2.5.dp.toPx(), StrokeCap.Round)
                    }.padding(vertical = 10.dp),
                    style = MaterialTheme.typography.labelLarge,
                    color = if (isSelected) color else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

@Composable
private fun EmptyInbox(
    state: InboxState, onQuery: (String) -> Unit,
    onFilter: (InboxFilter) -> Unit, onProject: (String) -> Unit,
) {
    val filtered = state.query.isNotBlank() || state.filter != InboxFilter.All || state.project.isNotEmpty()
    if (!filtered) EmptyState(
        R.drawable.ic_check, "You're all caught up", "New requests from merchants will appear here.",
    ) else EmptyState(R.drawable.ic_search, "Nothing matches", "No conversations fit your search and filters.") {
        TextButton(onClick = { onQuery(""); onFilter(InboxFilter.All); onProject("") }) { Text("Show everything") }
    }
}

@Composable
private fun LoadingRow() {
    val color = MaterialTheme.colorScheme.surfaceContainerHigh
    Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 16.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
            Box(Modifier.fillMaxWidth(0.5f).height(14.dp).background(color, CircleShape))
            Box(Modifier.fillMaxWidth(0.9f).height(12.dp).background(color, CircleShape))
        }
    }
}

/** Marks chats that wait for this agent. Answered, resolved and other agents' chats stay quiet. */
internal fun needsAttention(item: InboxItem, assignedElsewhere: Boolean) =
    item.unread && !assignedElsewhere && item.status != Status.CLOSED && item.lastMessage?.role != "agent"

@Composable
fun InboxRow(item: InboxItem, assignedElsewhere: Boolean, showProject: Boolean = false, onOpen: () -> Unit) {
    val context = LocalContext.current
    val time = remember(item.updatedAt) { shortTime(context, item.updatedAt) }
    val scheme = MaterialTheme.colorScheme
    val name = storeName(item.shop)
    val attention = needsAttention(item, assignedElsewhere)
    val urgent = item.status != Status.CLOSED && !assignedElsewhere && (item.overdue || item.priority == "URGENT")
    val project = projectColor(item.project.color)
    Surface(onClick = onOpen, modifier = Modifier.fillMaxWidth(), color = Color.Transparent) {
        Column {
            Column(Modifier.padding(horizontal = 20.dp, vertical = 14.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        name, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.titleSmall.copy(fontSize = 16.sp),
                        fontWeight = if (attention) FontWeight.SemiBold else FontWeight.Medium,
                    )
                    Text(
                        time, Modifier.padding(start = 8.dp), style = MaterialTheme.typography.bodySmall,
                        color = when {
                            urgent -> scheme.error
                            attention -> scheme.primary
                            else -> scheme.onSurfaceVariant
                        },
                    )
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        buildAnnotatedString {
                            if (showProject) withStyle(SpanStyle(color = project, fontWeight = FontWeight.Medium)) { append("${item.project.name}  ") }
                            append(item.lastMessage?.text ?: "No messages yet")
                        },
                        Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant,
                    )
                    if (attention) Box(
                        Modifier.padding(start = 10.dp).size(10.dp).background(if (urgent) scheme.error else scheme.primary, CircleShape)
                            .testTag("unread-${item.id}")
                            .semantics { contentDescription = if (urgent) "Unread, needs a quick reply" else "Unread" },
                    )
                }
            }
            HorizontalDivider(Modifier.padding(horizontal = 20.dp), color = scheme.outlineVariant)
        }
    }
}

/** A clock time today, then a day, then a date, as in most chat apps. */
private fun shortTime(context: Context, value: String): String {
    val moment = runCatching { Instant.parse(value).atZone(ZoneId.systemDefault()) }.getOrNull() ?: return ""
    val days = ChronoUnit.DAYS.between(moment.toLocalDate(), LocalDate.now())
    return when {
        days <= 0 -> DateFormat.getTimeFormat(context).format(Date.from(moment.toInstant()))
        days == 1L -> "Yesterday"
        days < 7 -> moment.format(DateTimeFormatter.ofPattern("EEEE"))
        else -> DateFormat.getDateFormat(context).format(Date.from(moment.toInstant()))
    }
}
