package com.galaxyweblinks.smartdonate.support.push

import android.content.Context
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.preferencesDataStore
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.map

private val Context.notificationData by preferencesDataStore("support_notifications")

@Singleton
class NotificationPreferences @Inject constructor(@ApplicationContext private val context: Context) {
    private val asked = booleanPreferencesKey("asked")
    private val dismissed = booleanPreferencesKey("dismissed")

    val state = context.notificationData.data.map { (it[asked] ?: false) to (it[dismissed] ?: false) }

    suspend fun markAsked() = context.notificationData.edit { it[asked] = true }
    suspend fun dismiss() = context.notificationData.edit { it[dismissed] = true }
}
