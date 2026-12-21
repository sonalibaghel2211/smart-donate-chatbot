package com.galaxyweblinks.smartdonate.support

import android.app.Application
import com.galaxyweblinks.smartdonate.support.data.auth.AuthRepository
import com.galaxyweblinks.smartdonate.support.di.ApplicationScope
import com.galaxyweblinks.smartdonate.support.push.NotificationChannels
import com.galaxyweblinks.smartdonate.support.push.PushRegistrar
import com.galaxyweblinks.smartdonate.support.data.diagnostics.DiagnosticsLog
import dagger.hilt.android.HiltAndroidApp
import javax.inject.Inject
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

@HiltAndroidApp
class SupportApplication : Application() {
    @Inject lateinit var auth: AuthRepository
    @Inject lateinit var log: DiagnosticsLog
    @Inject lateinit var registrar: PushRegistrar
    @Inject @ApplicationScope lateinit var scope: CoroutineScope

    override fun onCreate() {
        super.onCreate()
        log.recordCrashes()
        log.add("APP", "Started version ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})")
        NotificationChannels.create(this)
        registrar.start()
        scope.launch { auth.restore() }
    }
}
