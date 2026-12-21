package com.galaxyweblinks.smartdonate.support.data.support

import com.galaxyweblinks.smartdonate.support.data.api.ConversationAction
import com.galaxyweblinks.smartdonate.support.data.api.CorrectionRequest
import com.galaxyweblinks.smartdonate.support.data.api.ReplyRequest
import com.galaxyweblinks.smartdonate.support.data.api.Status
import com.galaxyweblinks.smartdonate.support.data.api.SupportApi
import com.galaxyweblinks.smartdonate.support.data.api.PriorityAction
import javax.inject.Inject
import javax.inject.Singleton
import retrofit2.HttpException

@Singleton
class SupportRepository @Inject constructor(private val api: SupportApi) {
    suspend fun suggestions(id: String) = api.suggestions(id).drafts
    suspend fun correct(text: String) = api.correct(CorrectionRequest(text)).text
    suspend fun inbox(query: String, status: String, project: String) =
        api.inbox(query, status, project)
    suspend fun setPriority(id: String, priority: String) {
        val response = api.setPriority(PriorityAction("priority", id, priority))
        if (!response.isSuccessful) throw HttpException(response)
    }
    suspend fun conversation(id: String, before: String? = null) = api.conversation(id, before).conversation
    suspend fun reply(id: String, text: String) = api.reply(id, ReplyRequest(text)).message
    suspend fun join(id: String) { api.update(ConversationAction("join", id)) }
    /** Without an agent, the server assigns the conversation to whoever asks. */
    suspend fun takeOver(id: String) { api.update(ConversationAction("assign", id)) }
    suspend fun reopen(id: String) { api.update(ConversationAction("status", id, Status.WAITING_FOR_AGENT)) }
    suspend fun close(id: String) { api.update(ConversationAction("status", id, Status.CLOSED)) }
}
