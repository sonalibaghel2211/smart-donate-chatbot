package com.galaxyweblinks.smartdonate.support.ui.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.galaxyweblinks.smartdonate.support.push.PushRegistrar
import com.galaxyweblinks.smartdonate.support.push.PushTokenSource
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

@HiltViewModel
class SettingsViewModel @Inject constructor(
    private val registrar: PushRegistrar,
    source: PushTokenSource,
) : ViewModel() {
    val firebaseConfigured = source.available
    private val signingOut = MutableStateFlow(false)
    val busy = signingOut.asStateFlow()

    fun signOut() {
        if (signingOut.value) return
        signingOut.value = true
        viewModelScope.launch {
            try {
                registrar.signOut()
            } finally {
                signingOut.value = false
            }
        }
    }
}
