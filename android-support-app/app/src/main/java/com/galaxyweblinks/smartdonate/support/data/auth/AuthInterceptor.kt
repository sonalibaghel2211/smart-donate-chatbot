package com.galaxyweblinks.smartdonate.support.data.auth

import javax.inject.Inject
import kotlinx.coroutines.runBlocking
import okhttp3.Authenticator
import okhttp3.Interceptor
import okhttp3.Response
import okhttp3.Route

class AuthInterceptor @Inject constructor(private val auth: AuthRepository) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val token = auth.accessToken() ?: return chain.proceed(request)
        return chain.proceed(request.newBuilder().header("Authorization", "Bearer $token").build())
    }
}

class SupportAuthenticator @Inject constructor(private val auth: AuthRepository) : Authenticator {
    override fun authenticate(route: Route?, response: Response): okhttp3.Request? {
        if (response.priorResponse?.code == 401) return null
        val authorization = response.request.header("Authorization") ?: return null
        val previous = authorization.removePrefix("Bearer ")
        if (previous == authorization) return null
        val replacement = runBlocking { auth.refreshAfterUnauthorized(previous) } ?: return null
        return response.request.newBuilder().header("Authorization", "Bearer $replacement").build()
    }
}
