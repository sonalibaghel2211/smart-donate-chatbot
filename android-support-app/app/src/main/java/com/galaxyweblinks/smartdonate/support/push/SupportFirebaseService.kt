package com.galaxyweblinks.smartdonate.support.push

import android.app.Notification
import android.app.NotificationManager
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import com.galaxyweblinks.smartdonate.support.R
import com.galaxyweblinks.smartdonate.support.data.auth.AuthRepository
import com.galaxyweblinks.smartdonate.support.data.auth.AuthState
import com.galaxyweblinks.smartdonate.support.data.diagnostics.DiagnosticsLog
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import dagger.hilt.android.AndroidEntryPoint
import javax.inject.Inject

@AndroidEntryPoint
class SupportFirebaseService : FirebaseMessagingService() {
    @Inject lateinit var registrar: PushRegistrar
    @Inject lateinit var foreground: ForegroundConversation
    @Inject lateinit var auth: AuthRepository
    @Inject lateinit var log: DiagnosticsLog

    override fun onNewToken(token: String) {
        registrar.tokenChanged(token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val id = NotificationIntents.target(message.data["type"], message.data[NotificationIntents.ConversationId]) ?: return
        log.add("PUSH", "Alert received for $id")
        if (auth.state.value !is AuthState.SignedIn || !NotificationChannels.enabled(this)) return
        if (foreground.id == id && ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) return

        val notification = Notification.Builder(this, NotificationChannels.Support)
            .setSmallIcon(R.drawable.ic_support_notification)
            .setContentTitle(message.notification?.title ?: getString(R.string.app_name))
            .setContentText(message.notification?.body ?: "New support message")
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setContentIntent(NotificationIntents.open(this, id))
            .build()
        getSystemService(NotificationManager::class.java).notify(id, 0, notification)
    }
}
