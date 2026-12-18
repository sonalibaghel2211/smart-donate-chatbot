package com.galaxyweblinks.smartdonate.support

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.galaxyweblinks.smartdonate.support.data.auth.AuthRepository
import com.galaxyweblinks.smartdonate.support.data.auth.AuthState
import com.galaxyweblinks.smartdonate.support.data.support.EventsClient
import com.galaxyweblinks.smartdonate.support.navigation.NotificationViewModel
import com.galaxyweblinks.smartdonate.support.navigation.SupportNavigation
import com.galaxyweblinks.smartdonate.support.push.ForegroundConversation
import com.galaxyweblinks.smartdonate.support.push.NotificationIntents
import com.galaxyweblinks.smartdonate.support.push.NotificationPreferences
import com.galaxyweblinks.smartdonate.support.ui.conversation.ConversationViewModel
import com.galaxyweblinks.smartdonate.support.ui.inbox.InboxViewModel
import com.galaxyweblinks.smartdonate.support.ui.settings.SettingsViewModel
import com.galaxyweblinks.smartdonate.support.ui.signin.SignInScreen
import com.galaxyweblinks.smartdonate.support.ui.signin.SignInViewModel
import com.galaxyweblinks.smartdonate.support.ui.theme.SupportTheme
import dagger.hilt.android.AndroidEntryPoint
import javax.inject.Inject

@AndroidEntryPoint
class MainActivity : ComponentActivity() {
    @Inject lateinit var auth: AuthRepository
    @Inject lateinit var events: EventsClient
    @Inject lateinit var foreground: ForegroundConversation
    @Inject lateinit var preferences: NotificationPreferences

    private val targets: NotificationViewModel by viewModels()
    private val signIn: SignInViewModel by viewModels()
    private val inbox: InboxViewModel by viewModels()
    private val conversation: ConversationViewModel by viewModels()
    private val settings: SettingsViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        acceptNotification(intent)
        setContent {
            SupportTheme {
                Surface(Modifier.fillMaxSize()) {
                    val authState by auth.state.collectAsStateWithLifecycle()
                    val pending by targets.pending.collectAsStateWithLifecycle()
                    when (val state = authState) {
                        AuthState.Checking -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator()
                        }
                        AuthState.SignedOut -> SignInScreen(signIn, pending != null)
                        is AuthState.SignedIn -> key(state.agent.id) {
                            SupportNavigation(
                                state.agent, targets, inbox, conversation, settings,
                                events, foreground, preferences,
                            )
                        }
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        acceptNotification(intent)
    }

    private fun acceptNotification(intent: Intent) {
        NotificationIntents.read(intent)?.let { id ->
            targets.receive(id)
            intent.removeExtra("type")
            intent.removeExtra(NotificationIntents.ConversationId)
        }
    }
}
