package com.galaxyweblinks.smartdonate.support.push

import android.content.Context
import android.os.Build
import com.galaxyweblinks.smartdonate.support.BuildConfig
import com.galaxyweblinks.smartdonate.support.data.api.DeviceRegistration
import com.galaxyweblinks.smartdonate.support.data.api.DeviceToken
import com.galaxyweblinks.smartdonate.support.data.api.SupportApi
import com.galaxyweblinks.smartdonate.support.data.auth.AuthRepository
import com.galaxyweblinks.smartdonate.support.data.auth.AuthState
import com.galaxyweblinks.smartdonate.support.data.diagnostics.DiagnosticsLog
import com.galaxyweblinks.smartdonate.support.di.ApplicationScope
import com.google.android.gms.tasks.Task
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine

interface PushTokenSource {
    val available: Boolean
    suspend fun get(): String?
    suspend fun delete()
}

@Singleton
class FirebaseTokenSource @Inject constructor(@ApplicationContext private val context: Context) : PushTokenSource {
    override val available: Boolean get() = FirebaseApp.getApps(context).isNotEmpty()
    override suspend fun get(): String? = if (available) FirebaseMessaging.getInstance().token.awaitResult() else null
    override suspend fun delete() {
        if (available) FirebaseMessaging.getInstance().deleteToken().awaitResult()
    }
}

private suspend fun <T> Task<T>.awaitResult(): T = suspendCancellableCoroutine { continuation ->
    addOnCompleteListener { task ->
        if (task.isSuccessful) continuation.resume(task.result)
        else continuation.resumeWithException(task.exception ?: IllegalStateException("Firebase unavailable"))
    }
}

internal class PendingPushRegistration {
    private val pending = MutableStateFlow<String?>(null)
    fun update(token: String?) { pending.value = token }
    fun requests(agentIds: kotlinx.coroutines.flow.Flow<String?>) =
        combine(agentIds, pending) { agent, token ->
            if (agent != null && token != null) agent to token else null
        }.distinctUntilChanged()

    val token get() = pending.value
}

@Singleton
class PushRegistrar @Inject constructor(
    private val auth: AuthRepository,
    private val api: SupportApi,
    private val source: PushTokenSource,
    private val log: DiagnosticsLog,
    @ApplicationScope private val scope: CoroutineScope,
) {
    private val pending = PendingPushRegistration()
    private val agentIds = auth.state.map { (it as? AuthState.SignedIn)?.agent?.id }.distinctUntilChanged()

    fun start() {
        scope.launch {
            agentIds.collectLatest { agent ->
                if (agent == null) return@collectLatest
                if (!source.available) {
                    log.add("PUSH", "Alerts are not set up in this build")
                    return@collectLatest
                }
                retry { source.get()?.let(::tokenChanged); true }
            }
        }
        scope.launch {
            var registered: Pair<String, String>? = null
            pending.requests(agentIds).collectLatest { request ->
                if (request == null) {
                    registered = null
                    return@collectLatest
                }
                if (registered == request) return@collectLatest
                val (agent, token) = request
                val previous = registered?.takeIf { it.first == agent }?.second
                retry {
                    val response = api.register(DeviceRegistration(token, BuildConfig.VERSION_NAME, Build.MODEL.take(191)))
                    log.add("PUSH", if (response.isSuccessful) "Phone registered for alerts" else "Alert registration refused: HTTP ${response.code()}")
                    if (!response.isSuccessful) return@retry response.code() in 400..499 && response.code() != 429
                    if (previous != null) api.unregister(DeviceToken(previous))
                    registered = request
                    true
                }
            }
        }
    }

    fun tokenChanged(token: String) { pending.update(token) }

    suspend fun signOut() {
        auth.signOut(pending.token) {
            pending.update(null)
            source.delete()
        }
    }

    private suspend fun retry(attempt: suspend () -> Boolean) {
        var wait = 2_000L
        while (true) {
            try {
                if (attempt()) return
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                // Retry transport errors without logging device tokens.
                log.add("PUSH", "Alert setup failed: ${error.javaClass.simpleName}. Retrying.")
            }
            delay(wait)
            wait = (wait * 2).coerceAtMost(60_000L)
        }
    }
}
