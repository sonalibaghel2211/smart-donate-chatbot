package com.galaxyweblinks.smartdonate.support.push

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context

object NotificationChannels {
    const val Support = "support_messages"

    fun create(context: Context) {
        val channel = NotificationChannel(Support, "Support messages", NotificationManager.IMPORTANCE_HIGH)
        channel.description = "New requests and replies in the support inbox"
        channel.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    fun enabled(context: Context): Boolean {
        val manager = context.getSystemService(NotificationManager::class.java)
        return manager.areNotificationsEnabled() &&
            manager.getNotificationChannel(Support)?.importance != NotificationManager.IMPORTANCE_NONE
    }
}
