package com.galaxyweblinks.smartdonate.support.push

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import com.galaxyweblinks.smartdonate.support.MainActivity
import javax.inject.Inject
import javax.inject.Singleton

private val conversationPattern = Regex(
    "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}",
    RegexOption.IGNORE_CASE,
)

object NotificationIntents {
    const val Type = "support_message"
    const val ConversationId = "conversationId"

    fun target(type: String?, id: String?): String? =
        id?.takeIf { type == Type && conversationPattern.matches(it) }

    fun read(intent: Intent): String? =
        target(intent.getStringExtra("type"), intent.getStringExtra(ConversationId))

    fun open(context: Context, id: String): PendingIntent {
        val intent = Intent(context, MainActivity::class.java)
            .setData(Uri.parse("smart-donate-support:/conversation/$id"))
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra("type", Type)
            .putExtra(ConversationId, id)
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
}

@Singleton
class ForegroundConversation @Inject constructor() {
    @Volatile var id: String? = null
}
