package com.galaxyweblinks.smartdonate.support.di

import android.util.Log
import com.galaxyweblinks.smartdonate.support.BuildConfig
import com.galaxyweblinks.smartdonate.support.data.api.AuthApi
import com.galaxyweblinks.smartdonate.support.data.api.SupportApi
import com.galaxyweblinks.smartdonate.support.data.auth.AuthInterceptor
import com.galaxyweblinks.smartdonate.support.data.auth.EncryptedTokenStore
import com.galaxyweblinks.smartdonate.support.data.auth.SupportAuthenticator
import com.galaxyweblinks.smartdonate.support.data.auth.TokenStore
import com.galaxyweblinks.smartdonate.support.push.FirebaseTokenSource
import com.galaxyweblinks.smartdonate.support.push.PushTokenSource
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import java.util.concurrent.TimeUnit
import javax.inject.Qualifier
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory

@Qualifier
@Retention(AnnotationRetention.BINARY)
annotation class Authorized

@Qualifier
@Retention(AnnotationRetention.BINARY)
annotation class ApplicationScope

@Module
@InstallIn(SingletonComponent::class)
abstract class StorageModule {
    @Binds abstract fun tokenStore(store: EncryptedTokenStore): TokenStore
    @Binds abstract fun pushTokenSource(source: FirebaseTokenSource): PushTokenSource
}

@Module
@InstallIn(SingletonComponent::class)
object SupportModule {
    @Provides @Singleton
    fun json(): Json = Json { ignoreUnknownKeys = true }

    @Provides @Singleton @ApplicationScope
    fun applicationScope() = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private fun http() = OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .callTimeout(20, TimeUnit.SECONDS)
        .apply {
            if (BuildConfig.DEBUG) addInterceptor { chain ->
                chain.proceed(chain.request()).also { response ->
                    Log.d("SupportHttp", "${response.request.method} ${response.code}")
                }
            }
        }

    @Provides @Singleton
    fun authApi(json: Json): AuthApi = retrofit(http().build(), json).create(AuthApi::class.java)

    @Provides @Singleton @Authorized
    fun authorizedClient(interceptor: AuthInterceptor, authenticator: SupportAuthenticator): OkHttpClient =
        http().addInterceptor(interceptor).authenticator(authenticator).build()

    @Provides @Singleton
    fun supportApi(@Authorized client: OkHttpClient, json: Json): SupportApi =
        retrofit(client, json).create(SupportApi::class.java)

    private fun retrofit(client: OkHttpClient, json: Json): Retrofit = Retrofit.Builder()
        .baseUrl(BuildConfig.BASE_URL)
        .client(client)
        .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
        .build()
}
