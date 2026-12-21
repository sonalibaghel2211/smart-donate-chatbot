package com.galaxyweblinks.smartdonate.support.ui.conversation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.galaxyweblinks.smartdonate.support.data.api.ChatMessage
import com.galaxyweblinks.smartdonate.support.data.api.Conversation
import com.galaxyweblinks.smartdonate.support.data.api.Status
import com.galaxyweblinks.smartdonate.support.data.api.ReplySuggestion
import com.galaxyweblinks.smartdonate.support.data.api.SupportWorkspaceData
import com.galaxyweblinks.smartdonate.support.data.api.WorkspaceAction
import com.galaxyweblinks.smartdonate.support.data.support.SupportRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import java.util.UUID
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import retrofit2.HttpException

const val ReplyLimit = 1000

data class PendingReply(val id: String, val text: String, val sending: Boolean = true)

data class ConversationState(
    val id: String? = null,
    val conversation: Conversation? = null,
    val draft: String = "",
    val pending: List<PendingReply> = emptyList(),
    val loading: Boolean = true,
    val loadingOlder: Boolean = false,
    val updating: Boolean = false,
    val error: String? = null,
    val unavailable: String? = null,
    val suggestions: List<ReplySuggestion> = emptyList(),
    val correction: String? = null,
    val checkingWriting: Boolean = false,
    val writingError: Boolean = false,
    val workspace: SupportWorkspaceData? = null,
    val workspaceBusy: Boolean = false,
    val workspaceError: String? = null,
) {
    val canSend get() = canSendReply(draft) &&
        conversation?.status?.let { it != Status.CLOSED } == true &&
        pending.none { it.sending } && !updating

    fun enqueue(reply: PendingReply) = copy(draft = "", pending = pending + reply, error = null)
    fun markFailed(id: String) = copy(pending = pending.map { if (it.id == id) it.copy(sending = false) else it })
    fun markSending(id: String) = copy(pending = pending.map { if (it.id == id) it.copy(sending = true) else it })
    fun sent(id: String, message: ChatMessage) = copy(
        pending = pending.filterNot { it.id == id },
        conversation = conversation?.let { it.copy(messages = (it.messages + message).distinctBy(ChatMessage::id)) },
    )
}

fun canSendReply(draft: String): Boolean = draft.isNotBlank() && draft.length <= ReplyLimit

@HiltViewModel
class ConversationViewModel @Inject constructor(private val repository: SupportRepository) : ViewModel() {
    private val current = MutableStateFlow(ConversationState())
    val state = current.asStateFlow()
    private var session: CoroutineScope? = null
    private var refresh = Mutex()

    fun open(id: String) {
        if (current.value.id == id) return
        session?.cancel()
        refresh = Mutex()
        current.value = ConversationState(id = id)
        session = CoroutineScope(viewModelScope.coroutineContext + SupervisorJob(viewModelScope.coroutineContext[kotlinx.coroutines.Job]))
        reload()
    }

    fun leave() {
        session?.cancel()
        session = null
        current.value = ConversationState()
    }

    fun setDraft(value: String) = current.update {
        it.copy(draft = value.take(ReplyLimit), correction = null, writingError = false)
    }

    fun workspace(action: WorkspaceAction? = null) {
        val id = current.value.id ?: return
        if (current.value.workspaceBusy) return
        current.update { it.copy(workspaceBusy = true, workspaceError = null) }
        session?.launch {
            try {
                if (action != null) repository.workspaceAction(action)
                val data = repository.workspace(id)
                current.update { if (it.id == id) it.copy(workspace = data) else it }
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                current.update { if (it.id == id) it.copy(workspaceError = "Could not save or load support tools. Check before retrying.") else it }
            } finally {
                current.update { if (it.id == id) it.copy(workspaceBusy = false) else it }
            }
        }
    }

    fun loadSuggestions() {
        val id = current.value.id ?: return
        val turn = current.value.conversation?.messages?.lastOrNull { it.role == "user" || it.role == "agent" }
        current.update { it.copy(suggestions = emptyList()) }
        if (turn?.role != "user") return
        session?.launch {
            try {
                val drafts = repository.suggestions(id)
                current.update {
                    val latest = it.conversation?.messages?.lastOrNull { message -> message.role == "user" || message.role == "agent" }
                    if (it.id == id && latest?.id == turn.id) it.copy(suggestions = drafts) else it
                }
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                current.update { if (it.id == id) it.copy(suggestions = emptyList()) else it }
            }
        }
    }

    fun checkWriting() {
        val state = current.value
        val id = state.id ?: return
        val draft = state.draft
        if (draft.isBlank() || state.checkingWriting) return
        current.update { it.copy(checkingWriting = true, writingError = false, correction = null) }
        session?.launch {
            try {
                val corrected = repository.correct(draft)
                current.update {
                    if (it.id == id && it.draft == draft) it.copy(correction = corrected.takeIf { text -> text != draft }) else it
                }
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                current.update { if (it.id == id && it.draft == draft) it.copy(writingError = true) else it }
            } finally {
                current.update { if (it.id == id) it.copy(checkingWriting = false) else it }
            }
        }
    }

    fun dismissCorrection() = current.update { it.copy(correction = null) }

    fun reload() {
        val scope = session ?: return
        val id = current.value.id ?: return
        val lock = refresh
        scope.launch {
            lock.withLock {
                try {
                    val fresh = repository.conversation(id)
                    current.update { state ->
                        val old = state.conversation
                        val merged = ((old?.messages ?: emptyList()) + fresh.messages)
                            .distinctBy(ChatMessage::id)
                            .sortedWith(compareBy(ChatMessage::createdAt, ChatMessage::id))
                        val cursor = if (old != null && old.messages.firstOrNull()?.id != fresh.messages.firstOrNull()?.id &&
                            merged.firstOrNull()?.id == old.messages.firstOrNull()?.id
                        ) old.nextCursor else fresh.nextCursor
                        state.copy(
                            conversation = fresh.copy(messages = merged, nextCursor = cursor, hasMore = cursor != null),
                            loading = false,
                            error = null,
                        )
                    }
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Exception) {
                    failure(error, "Could not open the conversation.")
                }
            }
        }
    }

    fun loadOlder() {
        val state = current.value
        val id = state.id ?: return
        val cursor = state.conversation?.nextCursor ?: return
        if (state.loadingOlder) return
        val scope = session ?: return
        current.update { it.copy(loadingOlder = true) }
        val lock = refresh
        scope.launch {
            lock.withLock {
                try {
                    val older = repository.conversation(id, cursor)
                    current.update { now ->
                        now.copy(
                            conversation = now.conversation?.let {
                                it.copy(
                                    messages = (older.messages + it.messages).distinctBy(ChatMessage::id),
                                    nextCursor = older.nextCursor,
                                    hasMore = older.hasMore,
                                )
                            },
                            error = null,
                        )
                    }
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Exception) {
                    failure(error, "Could not load older messages.")
                } finally {
                    current.update { if (it.id == id) it.copy(loadingOlder = false) else it }
                }
            }
        }
    }

    fun send() {
        val state = current.value
        if (!state.canSend) return
        val reply = PendingReply(UUID.randomUUID().toString(), state.draft.trim())
        current.update { it.enqueue(reply) }
        send(reply)
    }

    fun retry(id: String) {
        val state = current.value
        val reply = state.pending.firstOrNull { it.id == id && !it.sending } ?: return
        if (state.conversation?.status == Status.CLOSED || state.pending.any { it.sending } || state.updating) return
        current.update { it.markSending(id) }
        send(reply)
    }

    private fun send(reply: PendingReply) {
        val id = current.value.id ?: return
        session?.launch {
            try {
                val saved = repository.reply(id, reply.text)
                current.update { it.sent(reply.id, saved) }
                reload()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                current.update { it.markFailed(reply.id) }
                failure(error, "Message did not send. Tap Retry to try again.")
            }
        }
    }

    fun join() = update(false)
    fun close() = update(true)

    private fun update(close: Boolean) {
        val id = current.value.id ?: return
        if (current.value.updating || current.value.pending.any { it.sending }) return
        current.update { it.copy(updating = true) }
        session?.launch {
            try {
                if (close) repository.close(id) else repository.join(id)
                reload()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                failure(error, "Could not update the conversation.")
            } finally {
                current.update { if (it.id == id) it.copy(updating = false) else it }
            }
        }
    }

    private fun failure(error: Exception, message: String) {
        val code = (error as? HttpException)?.code()
        val unavailable = when (code) {
            404 -> "This conversation is no longer available."
            409 -> "This conversation is closed or assigned to another agent."
            else -> null
        }
        current.update { it.copy(loading = false, error = message, unavailable = unavailable) }
    }
}
