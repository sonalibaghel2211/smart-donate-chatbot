package com.galaxyweblinks.smartdonate.support.data.api

import kotlinx.serialization.Serializable
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.HTTP
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

@Serializable
data class Agent(val id: String, val name: String, val email: String? = null)

@Serializable
enum class Status { WAITING_FOR_AGENT, ACTIVE_HUMAN_SUPPORT, CLOSED }

@Serializable
data class MessagePreview(val role: String, val text: String, val createdAt: String)

@Serializable
data class ChatMessage(
    val id: String,
    val role: String,
    val text: String,
    val senderName: String? = null,
    val createdAt: String,
)

@Serializable
data class InboxItem(
    val id: String,
    val shop: String,
    val status: Status,
    val assignedAgent: Agent?,
    val updatedAt: String,
    val lastMessage: MessagePreview?,
    val unread: Boolean,
    val priority: String = "NORMAL",
    val overdue: Boolean = false,
)

@Serializable
data class Conversation(
    val id: String,
    val shop: String,
    val status: Status,
    val assignedAgent: Agent?,
    val hasMore: Boolean,
    val nextCursor: String?,
    val messages: List<ChatMessage>,
)

@Serializable data class InboxResponse(val conversations: List<InboxItem>, val agents: List<Agent>)
@Serializable data class ConversationResponse(val conversation: Conversation)
@Serializable data class ReplyRequest(val message: String)
@Serializable data class ReplyResponse(val message: ChatMessage)
@Serializable data class ReplySuggestion(val title: String, val text: String)
@Serializable data class ReplySuggestions(val drafts: List<ReplySuggestion>)
@Serializable data class CorrectionRequest(val text: String)
@Serializable data class CorrectionResponse(val text: String)
@Serializable data class ConversationAction(val action: String, val conversationId: String, val status: Status? = null)
@Serializable data class ConversationActionResponse(val status: Status, val assignedAgentId: String?)
@Serializable data class SupportEvent(val conversationIds: List<String>)
@Serializable data class SavedReply(val id: String, val title: String, val text: String)
@Serializable data class NoteAuthor(val name: String)
@Serializable data class InternalNote(val id: String, val text: String, val agent: NoteAuthor)
@Serializable data class HistoryMessage(val content: String)
@Serializable data class HistoryItem(val id: String, val status: String, val updatedAt: String, val messages: List<HistoryMessage>)
@Serializable data class WorkspaceConversation(val shop: String, val priority: String)
@Serializable data class SupportWorkspaceData(
    val conversation: WorkspaceConversation? = null,
    val notes: List<InternalNote> = emptyList(),
    val history: List<HistoryItem> = emptyList(),
    val replies: List<SavedReply> = emptyList(),
)
@Serializable data class WorkspaceAction(
    val action: String, val conversationId: String,
    val text: String? = null, val title: String? = null, val id: String? = null, val priority: String? = null,
)

@Serializable data class ExchangeRequest(val idToken: String, val nonce: String, val deviceName: String? = null)
@Serializable data class RefreshRequest(val refreshToken: String)
@Serializable data class DeviceToken(val fcmToken: String? = null)
@Serializable data class DeviceRegistration(val fcmToken: String, val appVersion: String, val deviceName: String)
@Serializable
data class MobileSession(
    val accessToken: String,
    val accessTokenExpiresAt: String,
    val refreshToken: String,
    val refreshTokenExpiresAt: String,
    val agent: Agent,
)

interface AuthApi {
    @POST("api/support/mobile/auth/exchange")
    suspend fun exchange(@Body request: ExchangeRequest): MobileSession

    @POST("api/support/mobile/auth/refresh")
    suspend fun refresh(@Body request: RefreshRequest): MobileSession

    @POST("api/support/mobile/auth/logout")
    suspend fun logout(@Header("Authorization") bearer: String, @Body device: DeviceToken): Response<Unit>
}

interface SupportApi {
    @GET("api/support/workspace")
    suspend fun workspace(@Query("conversationId") id: String): SupportWorkspaceData

    @POST("api/support/workspace")
    suspend fun workspaceAction(@Body action: WorkspaceAction): Response<Unit>
    @GET("api/support/suggestions")
    suspend fun suggestions(@Query("conversationId") id: String): ReplySuggestions

    @POST("api/support/mobile/reply-correction")
    suspend fun correct(@Body request: CorrectionRequest): CorrectionResponse

    @GET("api/support/conversations")
    suspend fun inbox(@Query("q") query: String = "", @Query("priority") priority: String = "", @Query("status") status: String = ""): InboxResponse

    @GET("api/support/conversations/{id}")
    suspend fun conversation(@Path("id") id: String, @Query("before") before: String? = null): ConversationResponse

    @POST("api/support/conversations/{id}")
    suspend fun reply(@Path("id") id: String, @Body request: ReplyRequest): ReplyResponse

    @POST("api/support/conversations")
    suspend fun update(@Body action: ConversationAction): ConversationActionResponse

    @PUT("api/support/mobile/devices")
    suspend fun register(@Body registration: DeviceRegistration): Response<Unit>

    @HTTP(method = "DELETE", path = "api/support/mobile/devices", hasBody = true)
    suspend fun unregister(@Body device: DeviceToken): Response<Unit>
}
