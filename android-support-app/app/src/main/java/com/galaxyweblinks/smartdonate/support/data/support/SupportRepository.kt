package com.galaxyweblinks.smartdonate.support.data.support

import com.galaxyweblinks.smartdonate.support.data.api.ConversationAction
import com.galaxyweblinks.smartdonate.support.data.api.CorrectionRequest
import com.galaxyweblinks.smartdonate.support.data.api.ReplyRequest
import com.galaxyweblinks.smartdonate.support.data.api.Status
import com.galaxyweblinks.smartdonate.support.data.api.SupportApi
import com.galaxyweblinks.smartdonate.support.data.api.WorkspaceAction
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class SupportRepository @Inject constructor(private val api: SupportApi) {
    suspend fun suggestions(id: String) = api.suggestions(id).drafts
    suspend fun correct(text: String) = api.correct(CorrectionRequest(text)).text
    suspend fun inbox(query: String = "", priority: String = "", status: String = "") = api.inbox(query, priority, status).conversations
    suspend fun workspace(id: String) = api.workspace(id)
    suspend fun workspaceAction(action: WorkspaceAction) {
        val response = api.workspaceAction(action)
        if (!response.isSuccessful) throw java.io.IOException("Could not save support changes.")
    }
    suspend fun conversation(id: String, before: String? = null) = api.conversation(id, before).conversation
    suspend fun reply(id: String, text: String) = api.reply(id, ReplyRequest(text)).message
    suspend fun join(id: String) = api.update(ConversationAction("join", id))
    suspend fun close(id: String) = api.update(ConversationAction("status", id, Status.CLOSED))
}
