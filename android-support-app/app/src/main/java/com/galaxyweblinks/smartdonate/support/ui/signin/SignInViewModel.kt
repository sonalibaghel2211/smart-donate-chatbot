package com.galaxyweblinks.smartdonate.support.ui.signin

import android.content.Intent
import android.os.Build
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.galaxyweblinks.smartdonate.support.data.auth.AppAuthClient
import com.galaxyweblinks.smartdonate.support.data.auth.AuthRepository
import com.galaxyweblinks.smartdonate.support.data.auth.SignInError
import com.galaxyweblinks.smartdonate.support.data.auth.SignInMethod
import com.galaxyweblinks.smartdonate.support.data.auth.SignInStep
import com.galaxyweblinks.smartdonate.support.data.auth.signInError
import com.galaxyweblinks.smartdonate.support.data.diagnostics.DiagnosticsLog
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

data class SignInState(val busy: Boolean = false, val error: SignInError? = null)

@HiltViewModel
class SignInViewModel @Inject constructor(
    private val client: AppAuthClient,
    private val auth: AuthRepository,
    private val log: DiagnosticsLog,
) : ViewModel() {
    val configured = client.configured
    val privateWindowAvailable get() = client.privateWindowAvailable
    private val current = MutableStateFlow(SignInState())
    val state = current.asStateFlow()

    fun start(method: SignInMethod, privateWindow: Boolean = false, launch: (Intent) -> Unit) {
        if (current.value.busy) return
        current.value = SignInState(busy = true)
        log.add("SIGN-IN", "Opening $method sign-in${if (privateWindow) " in a private window" else ""}")
        viewModelScope.launch {
            try {
                launch(client.authorizationIntent(method, privateWindow))
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                fail(error, SignInStep.Browser)
            }
        }
    }

    fun finish(intent: Intent?) {
        viewModelScope.launch {
            if (intent == null || client.wasCancelled(intent)) {
                log.add("SIGN-IN", "Closed before finishing")
                current.value = SignInState()
                return@launch
            }
            current.value = SignInState(busy = true)
            var step = SignInStep.Callback
            try {
                val (token, nonce) = client.idToken(intent)
                log.add("SIGN-IN", "Provider confirmed the account. Checking with the support server.")
                step = SignInStep.SupportServer
                auth.exchange(token, nonce, Build.MODEL.take(191))
                log.add("SIGN-IN", "Signed in")
                current.value = SignInState()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                fail(error, step)
            }
        }
    }

    private fun fail(error: Exception, step: SignInStep) {
        val explained = signInError(error, step)
        log.add("SIGN-IN", "Failed. ${explained.log}")
        current.value = SignInState(error = explained)
    }
}
