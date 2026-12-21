package com.galaxyweblinks.smartdonate.support.ui.inbox

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.galaxyweblinks.smartdonate.support.data.api.InboxItem
import com.galaxyweblinks.smartdonate.support.data.api.Project
import com.galaxyweblinks.smartdonate.support.data.api.Status
import com.galaxyweblinks.smartdonate.support.data.support.SupportRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

enum class InboxFilter(val label: String) { All("All"), Waiting("Waiting"), Mine("Mine"), Closed("Resolved") }

fun InboxFilter.apply(conversations: List<InboxItem>, agentId: String): List<InboxItem> =
    conversations.filter { item ->
        when (this) {
            InboxFilter.All -> true
            InboxFilter.Waiting -> item.status == Status.WAITING_FOR_AGENT
            InboxFilter.Mine -> item.assignedAgent?.id == agentId
            InboxFilter.Closed -> item.status == Status.CLOSED
        }
    }

data class InboxState(
    val conversations: List<InboxItem> = emptyList(),
    val filter: InboxFilter = InboxFilter.All,
    val query: String = "",
    val project: String = "",
    val projects: List<Project> = emptyList(),
    val loading: Boolean = true,
    val error: String? = null,
)

@HiltViewModel
class InboxViewModel @Inject constructor(
    private val repository: SupportRepository,
    private val projectPreference: ProjectPreference,
) : ViewModel() {
    private val current = MutableStateFlow(InboxState())
    val state = current.asStateFlow()
    private var refreshJob: Job? = null
    private var refreshAgain = false
    private var projectLoaded = false

    fun reset() {
        refreshJob?.cancel()
        refreshJob = null
        refreshAgain = false
        current.value = InboxState()
        projectLoaded = false
    }

    fun setFilter(filter: InboxFilter) = current.update { it.copy(filter = filter) }
    fun setQuery(query: String) = current.update { it.copy(query = query.take(100)) }

    fun setProject(id: String) {
        projectLoaded = true
        current.update { it.copy(project = id) }
        viewModelScope.launch { projectPreference.write(id) }
    }

    fun takeOver(id: String, onResult: (Boolean) -> Unit) {
        viewModelScope.launch {
            val taken = try {
                repository.takeOver(id)
                true
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                false
            }
            refresh()
            onResult(taken)
        }
    }

    fun refresh(showSpinner: Boolean = false) {
        if (refreshJob?.isActive == true) {
            refreshAgain = true
            return
        }
        refreshJob = viewModelScope.launch {
            if (showSpinner) current.update { it.copy(loading = true) }
            if (!projectLoaded) {
                val saved = projectPreference.read()
                if (!projectLoaded) current.update { it.copy(project = saved) }
                projectLoaded = true
            }
            do {
                refreshAgain = false
                try {
                    val query = current.value.query
                    val project = current.value.project
                    val status = when (current.value.filter) {
                        InboxFilter.Waiting -> "WAITING_FOR_AGENT"
                        InboxFilter.Closed -> "CLOSED"
                        else -> ""
                    }
                    val inbox = repository.inbox(query, status, project)
                    if (project.isNotEmpty() && inbox.projects.none { it.id == project } && current.value.project == project) {
                        // The project was removed on the server after it was chosen here.
                        setProject("")
                        refreshAgain = true
                    }
                    current.update {
                        it.copy(conversations = inbox.conversations, projects = inbox.projects, loading = false, error = null)
                    }
                } catch (error: CancellationException) {
                    throw error
                } catch (_: Exception) {
                    current.update { it.copy(loading = false, error = "The inbox could not be refreshed.") }
                }
            } while (refreshAgain)
        }
    }
}
