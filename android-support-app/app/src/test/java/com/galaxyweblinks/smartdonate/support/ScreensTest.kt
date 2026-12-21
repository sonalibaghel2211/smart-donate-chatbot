package com.galaxyweblinks.smartdonate.support

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import com.galaxyweblinks.smartdonate.support.data.api.*
import com.galaxyweblinks.smartdonate.support.data.auth.SignInError
import com.galaxyweblinks.smartdonate.support.data.auth.SignInMethod
import com.galaxyweblinks.smartdonate.support.ui.conversation.*
import com.galaxyweblinks.smartdonate.support.ui.diagnostics.DebugLogScreen
import com.galaxyweblinks.smartdonate.support.ui.inbox.*
import com.galaxyweblinks.smartdonate.support.ui.settings.SettingsScreen
import com.galaxyweblinks.smartdonate.support.ui.signin.*
import com.galaxyweblinks.smartdonate.support.ui.theme.SupportTheme
import java.io.File
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Draws every screen without a phone. Pictures are saved in app/build/screens. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], application = android.app.Application::class, qualifiers = "w400dp-h860dp-xhdpi")
class ScreensTest {
    @get:Rule val compose = createComposeRule()

    private val me = Agent("me", "Akshay Sharma", "akshay@example.test")
    private val donate = Project.Default.copy(waiting = 2)
    private val reviews = Project("reviews", "Review Rocket", "#1F6FEB", 1)
    private val bundles = Project("bundles", "Bundle Builder", "#D9480F")
    private fun ago(minutes: Long) = Instant.now().minusSeconds(minutes * 60).toString()
    private fun item(id: String, shop: String, project: Project, text: String, minutes: Long, status: Status = Status.WAITING_FOR_AGENT,
        unread: Boolean = false, priority: String = "NORMAL", overdue: Boolean = false, agent: Agent? = null, role: String = "user") =
        InboxItem(id, "$shop.myshopify.com", status, agent, ago(minutes), MessagePreview(role, text, ago(minutes)), unread, priority, overdue, project)
    private val inbox = InboxState(
        listOf(
            item("a", "happy-paws-rescue", donate, "Donations stopped showing in the cart this morning", 3, unread = true, priority = "URGENT"),
            item("b", "north-coffee", reviews, "Can I import reviews from a CSV file?", 24, unread = true, overdue = true),
            item("c", "green-earth", donate, "Thanks, the receipt is fixed now. I'll check it again.", 95, Status.ACTIVE_HUMAN_SUPPORT, unread = true, agent = me, role = "agent"),
            item("d", "the-very-long-store-name-of-the-year", bundles, "How do I hide sold-out bundles?", 300, Status.ACTIVE_HUMAN_SUPPORT, agent = Agent("x", "Saunali B"), priority = "HIGH"),
            item("e", "bloom-studio", reviews, "All good now", 2900, Status.CLOSED),
        ),
        projects = listOf(donate, reviews, bundles), loading = false,
    )
    private val chat = Conversation(
        "a", "happy-paws-rescue.myshopify.com", Status.ACTIVE_HUMAN_SUPPORT, me, false, null,
        listOf(
            ChatMessage("1", "user", "Donations stopped showing in the cart", null, ago(1500)),
            ChatMessage("2", "assistant", "Is the donation block still added to your cart page?", null, ago(1499)),
            ChatMessage("3", "system", "Your request has been sent to our support team.", null, ago(40)),
            ChatMessage("4", "agent", "Hi! I'm checking your theme now. Did you change anything today?", "Akshay Sharma", ago(12)),
            ChatMessage("5", "user", "Yes, we published a new theme this morning.", null, ago(4)),
            ChatMessage("6", "user", "Could that be the reason?", null, ago(3)),
        ),
        donate, "URGENT",
    )

    private fun show(name: String, dark: Boolean = false, content: @Composable () -> Unit) {
        compose.setContent { SupportTheme(dark) { Surface(Modifier.fillMaxSize(), content = content) } }
        compose.waitForIdle()
        val file = File("build/screens/$name.png").apply { parentFile!!.mkdirs() }
        // captureToImage waits for a real display frame, which never comes without a phone.
        val view = (compose.onRoot().fetchSemanticsNode().root as ViewRootForTest).view
        val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        compose.runOnUiThread { view.draw(Canvas(bitmap)) }
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Composable private fun Inbox(state: InboxState, onProject: (String) -> Unit = {}, onElsewhere: (InboxItem) -> Unit = {}) =
        InboxScreen(state, me, {}, onProject, {}, {}, onElsewhere, {}, {}) {}

    @Composable private fun Chat(state: ConversationState, onReopen: () -> Unit = {}, onPriority: (String) -> Unit = {}) =
        ConversationScreen(state, {}, {}, {}, {}, {}, {}, {}, {}, onReopen, {}, {}, {}, onPriority)

    @Test fun signInAlwaysOffersAnAccountChoice() {
        val used = mutableListOf<SignInMethod>()
        show("sign-in") { SignInScreen(SignInState(), true, true, null, false, { method, _ -> used += method }, {}) }
        compose.onNodeWithText("Continue with Google").performClick()
        compose.onNodeWithText("Continue with email").performClick()
        assertEquals(listOf(SignInMethod.Google, SignInMethod.Email), used)
    }

    @Test fun refusedSignInExplainsWhatToDo() {
        val error = SignInError("This account isn't on the support team",
            "akshay@example.test is not on the approved list. Choose a different account, or ask your administrator to add it.", "ab12cd34")
        show("sign-in-refused") { SignInScreen(SignInState(error = error), true, true, null, false, { _, _ -> }, {}) }
        compose.onNodeWithText("View debug log").assertIsDisplayed()
        compose.onNodeWithText("Continue with Google").assertIsDisplayed()
    }

    @Test fun inboxSeparatesProjects() {
        var chosen = ""
        var elsewhere = false
        show("inbox") { Inbox(inbox, { chosen = it }, { elsewhere = it.id == "d" }) }
        compose.onNodeWithTag("unread-a", useUnmergedTree = true).assertExists()
        compose.onNodeWithText("All apps").assertIsDisplayed()
        for (quiet in listOf("c", "d", "e")) compose.onNodeWithTag("unread-$quiet", useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithText("Saunali B", substring = true).assertDoesNotExist()
        compose.onNodeWithText("The Very Long", substring = true).performClick()
        assertEquals(true, elsewhere)
        compose.onAllNodes(androidx.compose.ui.test.hasText("Review Rocket") and androidx.compose.ui.test.hasClickAction())[0].performClick()
        assertEquals("reviews", chosen)
    }

    @Test fun inboxInDarkModeForOneProject() = show("inbox-dark", dark = true) {
        Inbox(inbox.copy(project = "reviews", conversations = inbox.conversations.filter { it.project == reviews }))
    }

    @Test fun inboxWithOneProject() = show("inbox-single", dark = true) {
        Inbox(inbox.copy(projects = listOf(donate), conversations = inbox.conversations.map { it.copy(project = donate) }))
    }

    @Test fun emptyInbox() = show("inbox-empty") { Inbox(InboxState(loading = false, projects = listOf(donate))) }

    @Test fun conversationShowsProjectAndPriority() {
        var priority = ""
        val suggestion = ReplySuggestion("Donation block missing", "Open your theme editor and add the donation block to the cart page.")
        show("conversation") { Chat(ConversationState("a", chat, suggestions = listOf(suggestion), loading = false), onPriority = { priority = it }) }
        compose.onNodeWithTag("send-reply").assertIsNotEnabled()
        compose.onNodeWithContentDescription("Conversation options").performClick()
        compose.onNodeWithText("Low").performClick()
        assertEquals("LOW", priority)
    }

    @Test fun conversationInDarkModeWithADraft() = show("conversation-dark", dark = true) {
        Chat(ConversationState("a", chat, draft = "yes that can be reason", correction = "Yes, that can be the reason.", loading = false))
    }

    @Test fun resolvedConversationCanBeReopened() {
        var reopened = false
        show("conversation-resolved") { Chat(ConversationState("a", chat.copy(status = Status.CLOSED), loading = false), onReopen = { reopened = true }) }
        compose.onNodeWithText("Reopen").performClick()
        assertEquals(true, reopened)
    }

    @Test fun settings() = show("settings") {
        SettingsScreen(me, inbox.projects, true, true, false, {}, {}, {}, {})
    }

    @Test fun debugLog() = show("debug-log") {
        DebugLogScreen(listOf(
            "12-21 18:44:01.120  APP  Started version 2.0.0 (2)",
            "12-21 18:44:08.402  SIGN-IN  Opening Google sign-in",
            "12-21 18:44:21.877  SIGN-IN  Provider confirmed the account. Checking with the support server.",
            "12-21 18:44:22.310  SERVER  POST /api/support/mobile/auth/exchange → 403 (431 ms)",
            "12-21 18:44:22.318  SIGN-IN  Failed. Server refused sign-in: HTTP 403 account_not_approved ref ab12cd34",
        ), { "" }, {}, {})
    }
}
