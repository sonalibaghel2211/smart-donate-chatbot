package com.galaxyweblinks.smartdonate.support.ui.inbox

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.first

private val Context.inboxData by preferencesDataStore("support_inbox")

/** Remembers which project the agent was looking at. An empty value means every project. */
@Singleton
class ProjectPreference @Inject constructor(@ApplicationContext private val context: Context) {
    private val key = stringPreferencesKey("project")
    suspend fun read(): String = context.inboxData.data.first()[key].orEmpty()
    suspend fun write(id: String) { context.inboxData.edit { it[key] = id } }
}
