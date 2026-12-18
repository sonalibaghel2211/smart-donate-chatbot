package com.galaxyweblinks.smartdonate.support.ui.signin

import android.content.Intent
import android.os.Build
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.galaxyweblinks.smartdonate.support.data.auth.AppAuthClient
import com.galaxyweblinks.smartdonate.support.data.auth.AuthRepository
import com.galaxyweblinks.smartdonate.support.data.auth.SignInStep
import com.galaxyweblinks.smartdonate.support.data.auth.signInError
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

data class SignInState(val busy: Boolean = false, val error: String? = null)

@HiltViewModel
class SignInViewModel @Inject constructor(
    private val client: AppAuthClient,
    private val auth: AuthRepository,
) : ViewModel() {
    val configured = client.configured
    private val current = MutableStateFlow(SignInState())
    val state = current.asStateFlow()

    fun start(launch: (Intent) -> Unit) {
        if (current.value.busy) return
        current.value = SignInState(busy = true)
        viewModelScope.launch {
            try {
                launch(client.authorizationIntent())
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                current.value = SignInState(error = signInError(error, SignInStep.Browser))
            }
        }
    }

    fun finish(intent: Intent?) {
        viewModelScope.launch {
            if (intent == null) {
                current.value = SignInState()
                return@launch
            }
            current.value = SignInState(busy = true)
            var step = SignInStep.Callback
            try {
                val (token, nonce) = client.idToken(intent)
                step = SignInStep.SupportServer
                auth.exchange(token, nonce, Build.MODEL.take(191))
                current.value = SignInState()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                current.value = SignInState(error = signInError(error, step))
            }
        }
    }
}
