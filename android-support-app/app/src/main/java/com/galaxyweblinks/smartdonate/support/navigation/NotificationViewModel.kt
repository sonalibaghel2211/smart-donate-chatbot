package com.galaxyweblinks.smartdonate.support.navigation

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import com.galaxyweblinks.smartdonate.support.push.NotificationIntents
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

@HiltViewModel
class NotificationViewModel @Inject constructor(private val saved: SavedStateHandle) : ViewModel() {
    val pending = saved.getStateFlow<String?>("pendingConversation", null)

    fun receive(id: String) {
        if (NotificationIntents.target(NotificationIntents.Type, id) != null) saved["pendingConversation"] = id
    }

    fun consume(id: String) {
        if (pending.value == id) saved["pendingConversation"] = null as String?
    }
}
