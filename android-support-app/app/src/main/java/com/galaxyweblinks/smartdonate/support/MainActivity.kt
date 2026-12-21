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
import com.galaxyweblinks.smartdonate.support.ui.signin.SignInRoute
import com.galaxyweblinks.smartdonate.support.ui.signin.SignInViewModel
import com.galaxyweblinks.smartdonate.support.ui.theme.SupportTheme
import dagger.hilt.android.AndroidEntryPoint
import javax.inject.Inject
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.lifecycle.lifecycleScope
import com.galaxyweblinks.smartdonate.support.data.diagnostics.DiagnosticsLog
import com.galaxyweblinks.smartdonate.support.ui.components.EmptyState
import com.galaxyweblinks.smartdonate.support.ui.diagnostics.DebugLogScreen
import kotlinx.coroutines.launch

@AndroidEntryPoint
class MainActivity : ComponentActivity() {
    @Inject lateinit var auth: AuthRepository
    @Inject lateinit var events: EventsClient
    @Inject lateinit var foreground: ForegroundConversation
    @Inject lateinit var preferences: NotificationPreferences
    @Inject lateinit var log: DiagnosticsLog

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
                        AuthState.Unreachable -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            EmptyState(
                                R.drawable.ic_support_notification, "Can't reach the support server",
                                "You're still signed in. Check your connection, then try again.",
                            ) {
                                Button(onClick = { lifecycleScope.launch { auth.restore() } }) { Text("Try again") }
                                TextButton(onClick = settings::signOut) { Text("Sign out") }
                            }
                        }
                        is AuthState.SignedOut -> {
                            var showLog by rememberSaveable { mutableStateOf(false) }
                            if (showLog) {
                                val lines by log.lines.collectAsStateWithLifecycle()
                                Box(Modifier.safeDrawingPadding()) {
                                    DebugLogScreen(lines, log::export, log::clear) { showLog = false }
                                }
                            } else SignInRoute(signIn, state.notice, pending != null) { showLog = true }
                        }
                        is AuthState.SignedIn -> key(state.agent.id) {
                            SupportNavigation(
                                state.agent, targets, inbox, conversation, settings,
                                events, foreground, preferences, log,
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
