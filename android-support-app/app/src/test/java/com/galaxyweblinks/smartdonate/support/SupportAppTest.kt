package com.galaxyweblinks.smartdonate.support

import androidx.lifecycle.SavedStateHandle
import app.cash.turbine.test
import com.galaxyweblinks.smartdonate.support.data.api.AuthApi
import com.galaxyweblinks.smartdonate.support.data.api.Agent
import com.galaxyweblinks.smartdonate.support.data.api.ChatMessage
import com.galaxyweblinks.smartdonate.support.data.api.InboxItem
import com.galaxyweblinks.smartdonate.support.data.api.Status
import com.galaxyweblinks.smartdonate.support.data.auth.AuthInterceptor
import com.galaxyweblinks.smartdonate.support.data.auth.AuthRepository
import com.galaxyweblinks.smartdonate.support.data.auth.AuthState
import com.galaxyweblinks.smartdonate.support.data.auth.SignInFailure
import com.galaxyweblinks.smartdonate.support.data.auth.SignInStep
import com.galaxyweblinks.smartdonate.support.data.auth.SupportAuthenticator
import com.galaxyweblinks.smartdonate.support.data.auth.TokenStore
import com.galaxyweblinks.smartdonate.support.data.auth.signInError
import com.galaxyweblinks.smartdonate.support.data.diagnostics.redact
import com.galaxyweblinks.smartdonate.support.navigation.NotificationViewModel
import com.galaxyweblinks.smartdonate.support.push.NotificationIntents
import com.galaxyweblinks.smartdonate.support.push.PendingPushRegistration
import com.galaxyweblinks.smartdonate.support.ui.conversation.ConversationState
import com.galaxyweblinks.smartdonate.support.ui.conversation.PendingReply
import com.galaxyweblinks.smartdonate.support.ui.conversation.canSendReply
import com.galaxyweblinks.smartdonate.support.ui.inbox.InboxFilter
import com.galaxyweblinks.smartdonate.support.ui.inbox.apply
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.ResponseBody.Companion.toResponseBody
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Assert.*
import org.junit.Test
import retrofit2.Retrofit
import retrofit2.HttpException
import retrofit2.Response
import retrofit2.converter.kotlinx.serialization.asConverterFactory

class SupportAppTest {
    private val agent = Agent("mine", "Support Agent", "agent@example.test")
    private val date = "2026-12-18T10:00:00.000Z"
    private val conversationId = "b652368f-98db-45c3-8f74-127c887fb366"

    @Test fun signInErrorsIdentifyTheFailedStepWithoutDisplayingDetails() {
        val backendError = HttpException(Response.error<Unit>(500, "private server details".toResponseBody()))
        val shown = listOf(
            signInError(backendError, SignInStep.SupportServer),
            signInError(SignInFailure(SignInStep.Token, IllegalStateException("private provider details")), SignInStep.Callback),
            signInError(SignInFailure(SignInStep.SecureStorage, IllegalStateException("private device details")), SignInStep.SupportServer),
        )
        assertEquals(
            listOf("The support server has a problem", SignInStep.Token.message, SignInStep.SecureStorage.message),
            shown.map { it.title },
        )
        assertTrue(shown.none { "private" in it.toString() })
    }

    @Test fun refusedAccountIsNamedOnScreenButNotInTheLog() {
        val body = """{"error":"x","code":"account_not_approved","reference":"ab12cd34","email":"me@example.test"}"""
        val shown = signInError(HttpException(Response.error<Unit>(403, body.toResponseBody())), SignInStep.SupportServer)
        assertEquals("This account isn't on the support team", shown.title)
        assertTrue(shown.detail.startsWith("me@example.test"))
        assertEquals("ab12cd34", shown.reference)
        assertFalse("me@example.test" in shown.log)
        // The server that is live today sends 401 without a reason.
        val old = signInError(HttpException(Response.error<Unit>(401, "{}".toResponseBody())), SignInStep.SupportServer)
        assertEquals("This account was not accepted", old.title)
    }

    @Test fun takingOverAssignsTheChatToThisAgent() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setHeader("Content-Type", "application/json")
                .setBody("""{"status":"WAITING_FOR_AGENT","assignedAgentId":"mine"}"""))
            server.start()
            val api = Retrofit.Builder().baseUrl(server.url("/"))
                .addConverterFactory(Json.asConverterFactory("application/json".toMediaType())).build()
                .create(com.galaxyweblinks.smartdonate.support.data.api.SupportApi::class.java)
            com.galaxyweblinks.smartdonate.support.data.support.SupportRepository(api).takeOver(conversationId)
            // Naming no agent matters: a null agent would clear the assignment instead.
            assertEquals("""{"action":"assign","conversationId":"$conversationId"}""", server.takeRequest().body.readUtf8())
        }
    }

    @Test fun debugLogHidesPrivateValues() {
        val line = redact("GET /api/support/conversations/$conversationId for agent@example.test with ${"k".repeat(43)}")
        assertEquals("GET /api/support/conversations/b652368f… for [email] with [hidden]", line)
    }

    @Test fun lostConnectionKeepsTheSavedSignIn() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setResponseCode(503))
            server.enqueue(session("new"))
            server.start()
            val store = MemoryStore("saved")
            val auth = auth(server, store)
            auth.restore()
            assertEquals(AuthState.Unreachable, auth.state.value)
            assertEquals("saved", store.token)
            auth.restore()
            assertTrue(auth.state.value is AuthState.SignedIn)
            assertEquals("new-refresh", store.token)
        }
    }

    @Test fun parallelUnauthorizedRequestsShareOneRefresh() = runBlocking {
        MockWebServer().use { server ->
            val firstRequests = CountDownLatch(2)
            val refreshes = AtomicInteger()
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse = when (request.path) {
                    "/api/support/mobile/auth/exchange" -> session("old")
                    "/api/support/mobile/auth/refresh" -> {
                        refreshes.incrementAndGet()
                        session("new")
                    }
                    "/api/support/conversations" -> when (request.getHeader("Authorization")) {
                        "Bearer old-access" -> {
                            firstRequests.countDown()
                            assertTrue(firstRequests.await(5, TimeUnit.SECONDS))
                            MockResponse().setResponseCode(401)
                        }
                        "Bearer new-access" -> MockResponse().setResponseCode(200)
                        else -> MockResponse().setResponseCode(403)
                    }
                    else -> MockResponse().setResponseCode(404)
                }
            }
            server.start()
            val store = MemoryStore()
            val auth = auth(server, store)
            auth.exchange("fixture", "nonce", "phone")
            val client = authenticatedClient(auth)
            val results = List(2) {
                async(Dispatchers.IO) { client.newCall(inboxRequest(server)).execute().use { it.code } }
            }.awaitAll()
            assertEquals(listOf(200, 200), results)
            assertEquals(1, refreshes.get())
            assertEquals("new-refresh", store.token)
        }
    }

    @Test fun refreshFailureClearsSessionAndStopsRetrying() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(session("old"))
            server.enqueue(MockResponse().setResponseCode(401))
            server.enqueue(MockResponse().setResponseCode(401))
            server.start()
            val store = MemoryStore()
            val auth = auth(server, store)
            auth.exchange("fixture", "nonce", "phone")
            val response = authenticatedClient(auth).newCall(inboxRequest(server)).execute().use { it.code }
            assertEquals(401, response)
            assertEquals(3, server.requestCount)
            assertNull(store.token)
            assertNull(auth.accessToken())
            assertTrue((auth.state.value as AuthState.SignedOut).notice!!.startsWith("Your session ended"))
        }
    }

    @Test fun firebaseTokenWaitsForSignInAndFollowsRotation() = runTest {
        val signedIn = MutableStateFlow<String?>(null)
        val queue = PendingPushRegistration()
        queue.requests(signedIn).test {
            assertNull(awaitItem())
            queue.update("pending")
            testScheduler.runCurrent()
            expectNoEvents()
            signedIn.value = "agent-1"
            assertEquals("agent-1" to "pending", awaitItem())
            queue.update("rotated")
            assertEquals("agent-1" to "rotated", awaitItem())
            signedIn.value = null
            assertNull(awaitItem())
            queue.update("another")
            signedIn.value = "agent-2"
            assertEquals("agent-2" to "another", awaitItem())
        }
    }

    @Test fun notificationTargetIsPreservedUntilSignedInNavigationConsumesIt() {
        val target = NotificationIntents.target("support_message", conversationId)
        assertEquals(conversationId, target)
        assertNull(NotificationIntents.target("other", conversationId))
        assertNull(NotificationIntents.target("support_message", "not-an-id"))
        val saved = SavedStateHandle()
        NotificationViewModel(saved).receive(requireNotNull(target))
        val restored = NotificationViewModel(saved)
        assertEquals(conversationId, restored.pending.value)
        restored.consume("other")
        assertEquals(conversationId, restored.pending.value)
        restored.consume(conversationId)
        assertNull(restored.pending.value)
    }

    @Test fun inboxFiltersWaitingMineAndClosed() {
        val items = listOf(
            InboxItem("waiting", "waiting.example.test", Status.WAITING_FOR_AGENT, null, date, null, true),
            InboxItem("mine", "mine.example.test", Status.ACTIVE_HUMAN_SUPPORT, agent, date, null, false),
            InboxItem("closed", "closed.example.test", Status.CLOSED, null, date, null, false),
        )
        assertEquals(listOf("waiting"), InboxFilter.Waiting.apply(items, agent.id).map { it.id })
        assertEquals(listOf("mine"), InboxFilter.Mine.apply(items, agent.id).map { it.id })
        assertEquals(listOf("closed"), InboxFilter.Closed.apply(items, agent.id).map { it.id })
    }

    @Test fun optimisticReplyRetainsTextOnFailureAndCanRetry() {
        assertFalse(canSendReply("   "))
        assertFalse(canSendReply("x".repeat(1001)))
        val reply = PendingReply("local", "First reply")
        val optimistic = ConversationState(draft = reply.text).enqueue(reply)
        assertEquals("", optimistic.draft)
        assertTrue(optimistic.pending.single().sending)
        val failed = optimistic.markFailed(reply.id)
        assertFalse(failed.pending.single().sending)
        assertEquals(reply.text, failed.pending.single().text)
        val retried = failed.markSending(reply.id)
        assertTrue(retried.pending.single().sending)
        val saved = retried.sent(reply.id, ChatMessage("server", "agent", reply.text, agent.name, date))
        assertTrue(saved.pending.isEmpty())
    }

    private class MemoryStore(var token: String? = null) : TokenStore {
        override suspend fun read() = token
        override suspend fun write(refreshToken: String) { token = refreshToken }
        override suspend fun clear() { token = null }
    }

    private fun auth(server: MockWebServer, store: TokenStore): AuthRepository {
        val retrofit = Retrofit.Builder().baseUrl(server.url("/"))
            .addConverterFactory(Json.asConverterFactory("application/json".toMediaType())).build()
        return AuthRepository(retrofit.create(AuthApi::class.java), store)
    }

    private fun authenticatedClient(auth: AuthRepository) = OkHttpClient.Builder()
        .addInterceptor(AuthInterceptor(auth)).authenticator(SupportAuthenticator(auth))
        .callTimeout(10, TimeUnit.SECONDS).build()

    private fun inboxRequest(server: MockWebServer) =
        Request.Builder().url(server.url("/api/support/conversations")).build()

    private fun session(name: String) = MockResponse()
        .setHeader("Content-Type", "application/json")
        .setBody(
            """{"accessToken":"$name-access","accessTokenExpiresAt":"$date",
                "refreshToken":"$name-refresh","refreshTokenExpiresAt":"$date",
                "agent":{"id":"mine","name":"Support Agent","email":"agent@example.test"}}"""
        )
}
