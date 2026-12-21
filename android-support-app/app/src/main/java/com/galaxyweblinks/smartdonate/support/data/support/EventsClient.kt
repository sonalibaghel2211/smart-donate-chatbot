package com.galaxyweblinks.smartdonate.support.data.support

import com.galaxyweblinks.smartdonate.support.BuildConfig
import com.galaxyweblinks.smartdonate.support.data.api.SupportEvent
import com.galaxyweblinks.smartdonate.support.data.diagnostics.DiagnosticsLog
import com.galaxyweblinks.smartdonate.support.di.Authorized
import java.io.IOException
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.sse.EventSource
import okhttp3.sse.EventSourceListener
import okhttp3.sse.EventSources

@Singleton
class EventsClient @Inject constructor(@Authorized client: OkHttpClient, private val json: Json, private val log: DiagnosticsLog) {
    private val factory = EventSources.createFactory(
        client.newBuilder().callTimeout(0, TimeUnit.SECONDS).readTimeout(35, TimeUnit.SECONDS).build()
    )

    // Null asks the consumer to refresh the entire visible inbox and conversation.
    fun updates() = channelFlow<Set<String>?> {
        send(null)
        val connected = MutableStateFlow(false)
        launch {
            while (true) {
                delay(15_000)
                if (!connected.value) send(null)
            }
        }
        var reconnectDelay = 1_000L
        while (true) {
            try {
                withTimeoutOrNull(5 * 60_000L) {
                    stream().collect { event ->
                        connected.value = true
                        reconnectDelay = 1_000L
                        send(event)
                    }
                }
            } catch (error: CancellationException) {
                throw error
            } catch (_: IOException) {
                // The polling coroutine stays active while the stream reconnects.
            } finally {
                connected.value = false
            }
            delay(reconnectDelay)
            reconnectDelay = (reconnectDelay * 2).coerceAtMost(60_000L)
        }
    }

    private fun stream() = callbackFlow<Set<String>?> {
        val request = Request.Builder().url(BuildConfig.BASE_URL + "api/support/events")
            .header("Accept", "text/event-stream").build()
        val source = factory.newEventSource(request, object : EventSourceListener() {
            override fun onOpen(eventSource: EventSource, response: Response) {
                log.add("LIVE", "Live updates connected")
                trySend(null)
            }

            override fun onEvent(eventSource: EventSource, id: String?, type: String?, data: String) {
                val update = runCatching { json.decodeFromString<SupportEvent>(data) }.getOrNull()
                if (update != null) trySend(update.conversationIds.toSet())
            }

            override fun onClosed(eventSource: EventSource) { channel.close() }

            override fun onFailure(eventSource: EventSource, t: Throwable?, response: Response?) {
                log.add("LIVE", "Live updates disconnected (${response?.code ?: t?.javaClass?.simpleName ?: "closed"})")
                channel.close(IOException("Support events disconnected"))
            }
        })
        awaitClose { source.cancel() }
    }
}
