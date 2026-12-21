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

private const val SessionEnded = "Your session ended. Sign in again to continue."

sealed interface AuthState {
    data object Checking : AuthState
    /** There is a saved sign-in, but the server could not be reached to confirm it. */
    data object Unreachable : AuthState
    data class SignedOut(val notice: String? = null) : AuthState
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
        if (mutableState.value is AuthState.Checking || mutableState.value is AuthState.Unreachable) {
            mutableState.value = AuthState.Checking
            refreshFromStorage()
        }
    }

    suspend fun exchange(idToken: String, nonce: String, deviceName: String) = lock.withLock {
        persist(api.exchange(ExchangeRequest(idToken, nonce, deviceName)))
    }

    suspend fun refreshAfterUnauthorized(failedAccess: String): String? = lock.withLock {
        val current = access ?: return@withLock null
        if (current != failedAccess) return@withLock current
        refreshFromStorage()
        access.takeIf { it != failedAccess }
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
        } catch (error: Exception) {
            // Only the server can end a session. A lost connection or a server fault must not sign anyone out.
            val refused = error is HttpException && error.code() in 400..499 && error.code() != 429
            val offline = error is HttpException || error is java.io.IOException
            when {
                refused || !offline -> clear(SessionEnded)
                access == null -> mutableState.value = AuthState.Unreachable
            }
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
            if (error is CancellationException) throw error
            throw SignInFailure(SignInStep.SecureStorage, error)
        }
        access = session.accessToken
        mutableState.value = AuthState.SignedIn(session.agent)
    }

    private suspend fun clear(notice: String? = null) {
        access = null
        try {
            store.clear()
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            // The in-memory session must still end on a storage failure.
        } finally {
            mutableState.value = AuthState.SignedOut(notice)
        }
    }
}
