package com.galaxyweblinks.smartdonate.support.ui.inbox

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.galaxyweblinks.smartdonate.support.data.api.InboxItem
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

enum class InboxFilter(val label: String) { All("All"), Waiting("Needs reply"), Mine("Mine"), Closed("Closed") }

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
    val loading: Boolean = true,
    val error: String? = null,
)

@HiltViewModel
class InboxViewModel @Inject constructor(private val repository: SupportRepository) : ViewModel() {
    private val current = MutableStateFlow(InboxState())
    val state = current.asStateFlow()
    private var refreshJob: Job? = null
    private var refreshAgain = false

    fun reset() {
        refreshJob?.cancel()
        refreshJob = null
        refreshAgain = false
        current.value = InboxState()
    }

    fun setFilter(filter: InboxFilter) = current.update { it.copy(filter = filter) }

    fun refresh(showSpinner: Boolean = false) {
        if (refreshJob?.isActive == true) {
            refreshAgain = true
            return
        }
        refreshJob = viewModelScope.launch {
            if (showSpinner) current.update { it.copy(loading = true) }
            do {
                refreshAgain = false
                try {
                    val inbox = repository.inbox()
                    current.update { it.copy(conversations = inbox, loading = false, error = null) }
                } catch (error: CancellationException) {
                    throw error
                } catch (_: Exception) {
                    current.update { it.copy(loading = false, error = "Could not refresh the inbox.") }
                }
            } while (refreshAgain)
        }
    }
}
