package com.galaxyweblinks.smartdonate.support.data.auth

import android.content.Context
import android.content.Intent
import android.net.Uri
import com.galaxyweblinks.smartdonate.support.BuildConfig
import dagger.hilt.android.qualifiers.ApplicationContext
import java.security.SecureRandom
import android.util.Base64
import javax.inject.Inject
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.suspendCancellableCoroutine
import net.openid.appauth.AuthorizationException
import net.openid.appauth.AuthorizationRequest
import net.openid.appauth.AuthorizationResponse
import net.openid.appauth.AuthorizationService
import net.openid.appauth.AuthorizationServiceConfiguration
import net.openid.appauth.CodeVerifierUtil
import net.openid.appauth.ResponseTypeValues

/** Every method asks which account to use. The browser would otherwise reuse the last one. */
enum class SignInMethod { Google, Email }

class AppAuthClient @Inject constructor(@ApplicationContext private val context: Context) {
    val configured = BuildConfig.OIDC_ISSUER.isNotBlank() &&
        BuildConfig.OIDC_CLIENT_ID.isNotBlank() && BuildConfig.BASE_URL != "https://support.invalid/"

    /** A private window ignores accounts already signed in to the browser. Not every browser has it. */
    val privateWindowAvailable: Boolean by lazy {
        val browser = CustomTabsClient.getPackageName(context, emptyList())
        browser != null && CustomTabsClient.isEphemeralBrowsingSupported(context, browser)
    }

    suspend fun authorizationIntent(method: SignInMethod, privateWindow: Boolean): Intent {
        check(configured)
        val discovery = suspendCancellableCoroutine { continuation ->
            AuthorizationServiceConfiguration.fetchFromIssuer(Uri.parse(BuildConfig.OIDC_ISSUER)) { config, error ->
                if (config == null) continuation.resumeWithException(error ?: IllegalStateException("OIDC unavailable"))
                else continuation.resume(config)
            }
        }
        val random = ByteArray(32).also { SecureRandom().nextBytes(it) }
        val nonce = Base64.encodeToString(random, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
        val request = AuthorizationRequest.Builder(
            discovery, BuildConfig.OIDC_CLIENT_ID, ResponseTypeValues.CODE, Uri.parse(BuildConfig.OIDC_REDIRECT_URI)
        ).setScope("openid email profile")
            .setNonce(nonce)
            .setCodeVerifier(CodeVerifierUtil.generateRandomCodeVerifier())
            .apply {
                if (method == SignInMethod.Google) {
                    setPrompt(AuthorizationRequest.Prompt.SELECT_ACCOUNT)
                    setAdditionalParameters(mapOf("connection" to BuildConfig.OIDC_GOOGLE_CONNECTION))
                } else {
                    setPrompt(AuthorizationRequest.Prompt.LOGIN)
                }
            }
            .build()
        check(request.codeVerifierChallengeMethod == "S256")
        val service = AuthorizationService(context)
        return try {
            val tab = CustomTabsIntent.Builder()
                .setEphemeralBrowsingEnabled(privateWindow && privateWindowAvailable)
                .setShowTitle(true)
                .build()
            service.getAuthorizationRequestIntent(request, tab)
        } finally {
            service.dispose()
        }
    }

    /** Closing the page is a choice, not a failure, so it shows no error. */
    fun wasCancelled(intent: Intent) =
        AuthorizationException.fromIntent(intent) == AuthorizationException.GeneralErrors.USER_CANCELED_AUTH_FLOW

    suspend fun idToken(intent: Intent): Pair<String, String> {
        AuthorizationException.fromIntent(intent)?.let { throw SignInFailure(SignInStep.Callback, it) }
        val response = AuthorizationResponse.fromIntent(intent) ?: throw SignInFailure(SignInStep.Callback)
        val nonce = response.request.nonce ?: throw SignInFailure(SignInStep.Callback)
        val service = AuthorizationService(context)
        return try {
            suspendCancellableCoroutine { continuation ->
                service.performTokenRequest(response.createTokenExchangeRequest()) { tokens, error ->
                    val idToken = tokens?.idToken
                    if (idToken == null) continuation.resumeWithException(SignInFailure(SignInStep.Token, error))
                    else continuation.resume(idToken to nonce)
                }
            }
        } finally {
            service.dispose()
        }
    }
}
