package com.galaxyweblinks.smartdonate.support.navigation

import android.Manifest
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.galaxyweblinks.smartdonate.support.data.api.Agent
import com.galaxyweblinks.smartdonate.support.data.support.EventsClient
import com.galaxyweblinks.smartdonate.support.push.ForegroundConversation
import com.galaxyweblinks.smartdonate.support.push.NotificationChannels
import com.galaxyweblinks.smartdonate.support.push.NotificationPreferences
import com.galaxyweblinks.smartdonate.support.ui.conversation.ConversationScreen
import com.galaxyweblinks.smartdonate.support.ui.conversation.ConversationViewModel
import com.galaxyweblinks.smartdonate.support.ui.inbox.InboxScreen
import com.galaxyweblinks.smartdonate.support.ui.inbox.InboxViewModel
import com.galaxyweblinks.smartdonate.support.ui.settings.NotificationBanner
import com.galaxyweblinks.smartdonate.support.ui.settings.SettingsScreen
import com.galaxyweblinks.smartdonate.support.ui.settings.SettingsViewModel
import kotlinx.coroutines.launch

@Composable
fun SupportNavigation(
    agent: Agent,
    targets: NotificationViewModel,
    inbox: InboxViewModel,
    conversation: ConversationViewModel,
    settings: SettingsViewModel,
    events: EventsClient,
    foreground: ForegroundConversation,
    preferences: NotificationPreferences,
) {
    val nav = rememberNavController()
    val snackbars = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val context = LocalContext.current
    val pending by targets.pending.collectAsStateWithLifecycle()
    val preferenceState by preferences.state.collectAsStateWithLifecycle(initialValue = true to false)
    var enabled by remember { mutableStateOf(NotificationChannels.enabled(context)) }
    val notificationPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        enabled = NotificationChannels.enabled(context)
    }
    val openNotificationSettings: () -> Unit = {
        context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
    }
    val banner: @Composable () -> Unit = {
        if (!enabled && !preferenceState.second) NotificationBanner(
            onSettings = openNotificationSettings,
            onDismiss = { scope.launch { preferences.dismiss() } },
        )
    }

    LifecycleResumeEffect(Unit) {
        enabled = NotificationChannels.enabled(context)
        onPauseOrDispose {}
    }
    DisposableEffect(agent.id) {
        onDispose {
            inbox.reset()
            conversation.leave()
        }
    }
    LaunchedEffect(agent.id, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            events.updates().collect { ids ->
                inbox.refresh()
                val open = conversation.state.value.id
                if (open != null && (ids == null || open in ids)) conversation.reload()
            }
        }
    }
    LaunchedEffect(pending) {
        pending?.let { id ->
            if (nav.currentBackStackEntry?.arguments?.getString("id") != id) {
                nav.navigate("conversation/$id") {
                    popUpTo("inbox")
                    launchSingleTop = true
                }
            }
            targets.consume(id)
        }
    }

    if (Build.VERSION.SDK_INT >= 33 && settings.firebaseConfigured && !enabled && !preferenceState.first) {
        AlertDialog(
            onDismissRequest = { scope.launch { preferences.markAsked() } },
            title = { Text("Turn on support notifications?") },
            text = { Text("Get an alert when a merchant needs help, even when the app is in the background.") },
            confirmButton = {
                TextButton(onClick = {
                    scope.launch {
                        preferences.markAsked()
                        notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
                    }
                }) { Text("Continue") }
            },
            dismissButton = {
                TextButton(onClick = { scope.launch { preferences.markAsked() } }) { Text("Later") }
            },
        )
    }

    Scaffold(
        modifier = Modifier.fillMaxSize().safeDrawingPadding(),
        contentWindowInsets = androidx.compose.foundation.layout.WindowInsets(0, 0, 0, 0),
        snackbarHost = { SnackbarHost(snackbars) },
    ) { padding ->
        NavHost(nav, startDestination = "inbox", modifier = Modifier.padding(padding)) {
            composable("inbox") {
                val state by inbox.state.collectAsStateWithLifecycle()
                LaunchedEffect(Unit) { inbox.refresh() }
                InboxScreen(
                    state, agent.id, inbox::setFilter, { inbox.refresh(showSpinner = true) },
                    onOpen = { id -> nav.navigate("conversation/$id") { launchSingleTop = true } },
                    onAssignedElsewhere = { scope.launch { snackbars.showSnackbar("This conversation is assigned to another agent.") } },
                    onSettings = { nav.navigate("settings") { launchSingleTop = true } },
                    onQuery = inbox::setQuery, onPriority = inbox::setPriority,
                    notifications = banner,
                )
            }
            composable("settings") {
                val busy by settings.busy.collectAsStateWithLifecycle()
                SettingsScreen(
                    agent, enabled, settings.firebaseConfigured, busy, { nav.popBackStack() },
                    openNotificationSettings, settings::signOut, banner,
                )
            }
            composable("conversation/{id}", arguments = listOf(navArgument("id") { type = NavType.StringType })) { entry ->
                val id = requireNotNull(entry.arguments?.getString("id"))
                val state by conversation.state.collectAsStateWithLifecycle()
                DisposableEffect(id) {
                    conversation.open(id)
                    foreground.id = id
                    onDispose {
                        if (foreground.id == id) foreground.id = null
                        if (conversation.state.value.id == id) conversation.leave()
                    }
                }
                LaunchedEffect(state.unavailable) {
                    if (state.id == id) state.unavailable?.let { explanation ->
                        nav.popBackStack("inbox", inclusive = false)
                        inbox.refresh()
                        scope.launch { snackbars.showSnackbar(explanation) }
                    }
                }
                ConversationScreen(
                    if (state.id == id) state else com.galaxyweblinks.smartdonate.support.ui.conversation.ConversationState(),
                    onBack = { nav.popBackStack() }, onDraft = conversation::setDraft, onSend = conversation::send,
                    onRetry = conversation::retry, onReload = conversation::reload, onOlder = conversation::loadOlder,
                    onJoin = conversation::join, onClose = conversation::close,
                    onSuggestions = conversation::loadSuggestions,
                    onCheckWriting = conversation::checkWriting,
                    onDismissCorrection = conversation::dismissCorrection,
                    onWorkspace = conversation::workspace,
                    onHistory = { historyId -> nav.navigate("conversation/$historyId") { launchSingleTop = true } },
                )
            }
        }
    }
}
