package com.galaxyweblinks.smartdonate.support.data.auth

import com.galaxyweblinks.smartdonate.support.data.api.Agent
import com.galaxyweblinks.smartdonate.support.data.api.AuthApi
import com.galaxyweblinks.smartdonate.support.data.api.DeviceToken
import com.galaxyweblinks.smartdonate.support.data.api.ExchangeRequest
import com.galaxyweblinks.smartdonate.support.data.api.MobileSession
import com.galaxyweblinks.smartdonate.support.data.api.RefreshRequest
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import retrofit2.HttpException

sealed interface AuthState {
    data object Checking : AuthState
    data object SignedOut : AuthState
    data class SignedIn(val agent: Agent) : AuthState
}

@Singleton
class AuthRepository @Inject constructor(private val api: AuthApi, private val store: TokenStore) {
    private val lock = Mutex()
    private val mutableState = MutableStateFlow<AuthState>(AuthState.Checking)
    val state = mutableState.asStateFlow()

    @Volatile private var access: String? = null

    fun accessToken(): String? = access

    suspend fun restore() = lock.withLock {
        if (mutableState.value == AuthState.Checking) refreshFromStorage()
    }

    suspend fun exchange(idToken: String, nonce: String, deviceName: String) = lock.withLock {
        persist(api.exchange(ExchangeRequest(idToken, nonce, deviceName)))
    }

    suspend fun refreshAfterUnauthorized(failedAccess: String): String? = lock.withLock {
        val current = access ?: return@withLock null
        if (current != failedAccess) return@withLock current
        refreshFromStorage()
        access
    }

    suspend fun signOut(fcmToken: String?, deleteFcmToken: suspend () -> Unit) = lock.withLock {
        try {
            val failedAccess = access
            if (failedAccess != null) {
                val response = api.logout("Bearer $failedAccess", DeviceToken(fcmToken))
                if (response.code() == 401) {
                    refreshFromStorage()
                    access?.let { api.logout("Bearer $it", DeviceToken(fcmToken)) }
                }
            }
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            // Always clear the device even if the server cannot be reached.
        } finally {
            withContext(NonCancellable) {
                try {
                    deleteFcmToken()
                } catch (_: Exception) {
                    // Local sign-out must complete even if Firebase is unavailable.
                } finally {
                    clear()
                }
            }
        }
    }

    private suspend fun refreshFromStorage() = withContext(NonCancellable) {
        try {
            val token = store.read()
            if (token == null) clear() else persist(api.refresh(RefreshRequest(token)))
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            clear()
        }
    }

    private suspend fun persist(session: MobileSession) = withContext(NonCancellable) {
        try {
            store.write(session.refreshToken)
        } catch (error: Exception) {
            try {
                api.logout("Bearer ${session.accessToken}", DeviceToken())
            } catch (_: Exception) {
                // No session is exposed to the app when secure storage fails.
            }
            clear()
            throw error
        }
        access = session.accessToken
        mutableState.value = AuthState.SignedIn(session.agent)
    }

    private suspend fun clear() {
        access = null
        try {
            store.clear()
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            // The in-memory session must still end on a storage failure.
        } finally {
            mutableState.value = AuthState.SignedOut
        }
    }
}

fun signInError(error: Throwable): String =
    if (error is HttpException && error.code() in listOf(401, 403)) {
        "This account is not approved for support."
    } else {
        "Could not sign in. Check your connection and try again."
    }
