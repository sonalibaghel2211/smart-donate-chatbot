package com.galaxyweblinks.smartdonate.support.ui.signin

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.galaxyweblinks.smartdonate.support.R
import com.galaxyweblinks.smartdonate.support.data.auth.SignInMethod
import com.galaxyweblinks.smartdonate.support.ui.components.Glyph
import com.galaxyweblinks.smartdonate.support.ui.components.Notice

@Composable
fun SignInRoute(viewModel: SignInViewModel, notice: String?, pendingConversation: Boolean, onDebugLog: () -> Unit) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        viewModel.finish(it.data)
    }
    SignInScreen(
        state, viewModel.configured, viewModel.privateWindowAvailable, notice, pendingConversation,
        onSignIn = { method, privateWindow -> viewModel.start(method, privateWindow) { launcher.launch(it) } },
        onDebugLog = onDebugLog,
    )
}

@Composable
fun SignInScreen(
    state: SignInState,
    configured: Boolean,
    privateWindowAvailable: Boolean,
    notice: String?,
    pendingConversation: Boolean,
    onSignIn: (SignInMethod, privateWindow: Boolean) -> Unit,
    onDebugLog: () -> Unit,
) {
    Column(
        Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(Modifier.widthIn(max = 420.dp).padding(top = 72.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(
                Modifier.size(72.dp).clip(MaterialTheme.shapes.large).background(colorResource(R.color.launcher_background)),
                contentAlignment = Alignment.Center,
            ) { Image(painterResource(R.drawable.ic_launcher_foreground), null, Modifier.size(104.dp)) }
            Text("Support Inbox", Modifier.padding(top = 12.dp), style = MaterialTheme.typography.headlineLarge)
            Text(
                if (pendingConversation) "Sign in to open the conversation."
                else "Answer merchants from all your Shopify apps in one place.",
                Modifier.padding(bottom = 16.dp),
                color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyLarge,
            )
            val error = state.error
            when {
                !configured -> Notice("This build isn't set up", "It has no support server or sign-in settings.", isError = true)
                error != null -> Notice(
                    error.title, error.detail + error.reference?.let { "\nReference: $it" }.orEmpty(), isError = true,
                    actions = { TextButton(onClick = onDebugLog) { Text("View debug log") } },
                )
                notice != null -> Notice("You're signed out", notice)
            }
            Button(
                onClick = { onSignIn(SignInMethod.Google, false) },
                enabled = configured && !state.busy,
                modifier = Modifier.fillMaxWidth().heightIn(min = 54.dp),
            ) {
                if (state.busy) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                else {
                    Box(
                        Modifier.size(26.dp).background(androidx.compose.ui.graphics.Color.White, androidx.compose.foundation.shape.CircleShape),
                        contentAlignment = Alignment.Center,
                    ) { Image(painterResource(R.drawable.ic_google), null, Modifier.size(17.dp)) }
                    Text("Continue with Google", Modifier.padding(start = 12.dp))
                }
            }
            OutlinedButton(
                onClick = { onSignIn(SignInMethod.Email, false) },
                enabled = configured && !state.busy,
                modifier = Modifier.fillMaxWidth().heightIn(min = 54.dp),
            ) {
                Glyph(R.drawable.ic_mail, null, Modifier.size(20.dp))
                Text("Continue with email", Modifier.padding(start = 12.dp))
            }
            if (state.error != null && privateWindowAvailable) {
                TextButton(
                    onClick = { onSignIn(SignInMethod.Email, true) }, enabled = !state.busy,
                    modifier = Modifier.align(Alignment.CenterHorizontally),
                ) { Text("Still the wrong account? Use a private window", textAlign = TextAlign.Center) }
            }
        }
        if (state.error == null) TextButton(onClick = onDebugLog, modifier = Modifier.padding(top = 20.dp, bottom = 24.dp)) {
            Text("Debug log", color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}
