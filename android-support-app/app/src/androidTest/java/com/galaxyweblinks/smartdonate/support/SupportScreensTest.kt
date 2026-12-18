package com.galaxyweblinks.smartdonate.support

import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import com.galaxyweblinks.smartdonate.support.data.api.InboxItem
import com.galaxyweblinks.smartdonate.support.data.api.Status
import com.galaxyweblinks.smartdonate.support.ui.conversation.ReplyComposer
import com.galaxyweblinks.smartdonate.support.ui.inbox.InboxRow
import com.galaxyweblinks.smartdonate.support.ui.theme.SupportTheme
import org.junit.Rule
import org.junit.Test

class SupportScreensTest {
    @get:Rule val compose = createComposeRule()

    @Test fun inboxShowsUnreadIndicator() {
        compose.setContent {
            SupportTheme {
                InboxRow(
                    InboxItem("test", "shop.example.test", Status.WAITING_FOR_AGENT, null,
                        "2026-12-18T10:00:00.000Z", null, true),
                    assignedElsewhere = false,
                    onOpen = {},
                )
            }
        }
        compose.onNodeWithTag("unread-test", useUnmergedTree = true).assertExists()
    }

    @Test fun conversationSendButtonIsDisabledForBlankText() {
        compose.setContent {
            SupportTheme { ReplyComposer("  ", canSend = true, onDraft = {}, onSend = {}) }
        }
        compose.onNodeWithTag("send-reply").assertIsNotEnabled()
    }
}
