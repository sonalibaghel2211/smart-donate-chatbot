package com.galaxyweblinks.smartdonate.support.data.diagnostics

import android.content.Context
import android.os.Build
import com.galaxyweblinks.smartdonate.support.BuildConfig
import dagger.hilt.android.qualifiers.ApplicationContext
import java.io.File
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.util.concurrent.Executors
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

private const val MaxLines = 400
private val secret = Regex("[A-Za-z0-9_\\-.]{32,}")
private val email = Regex("[^\\s@<>]+@[^\\s@<>]+")
private val uuid = Regex("([0-9a-fA-F]{8})-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")

/** Removes anything private before a line is stored, so a shared log is safe to forward. */
internal fun redact(text: String): String = text
    .replace(uuid, "$1…")
    .replace(email, "[email]")
    .replace(secret, "[hidden]")
    .replace('\n', ' ')
    .take(300)

/** Records what the app did, on this phone only. Agents can read and share it from the app. */
@Singleton
class DiagnosticsLog @Inject constructor(@ApplicationContext context: Context) {
    private val file = File(context.filesDir, "debug-log.txt")
    private val writer = Executors.newSingleThreadExecutor()
    private val current = MutableStateFlow(runCatching { file.readLines().takeLast(MaxLines) }.getOrDefault(emptyList()))
    val lines = current.asStateFlow()

    fun add(area: String, message: String) {
        val time = LocalDateTime.now().format(DateTimeFormatter.ofPattern("MM-dd HH:mm:ss.SSS"))
        current.update { (it + "$time  $area  ${redact(message)}").takeLast(MaxLines) }
        writer.execute { save() }
    }

    fun clear() {
        current.value = emptyList()
        writer.execute { save() }
    }

    fun export(): String = buildString {
        appendLine("Support Inbox ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE}, ${BuildConfig.FLAVOR})")
        appendLine("Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}), ${Build.MANUFACTURER} ${Build.MODEL}")
        appendLine("Server: ${BuildConfig.BASE_URL}")
        appendLine()
        current.value.forEach(::appendLine)
    }

    /** Keeps the reason for a crash so it can be read after the app is opened again. */
    fun recordCrashes() {
        val next = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            runCatching {
                val at = error.stackTrace.firstOrNull { "smartdonate" in it.className } ?: error.stackTrace.firstOrNull()
                add("CRASH", "${error.javaClass.simpleName} at ${at?.className?.substringAfterLast('.')}:${at?.lineNumber}")
                save()
            }
            next?.uncaughtException(thread, error)
        }
    }

    @Synchronized
    private fun save() {
        runCatching { file.writeText(current.value.joinToString("\n")) }
    }
}
