package com.galaxyweblinks.smartdonate.support.data.auth

import android.content.ActivityNotFoundException
import net.openid.appauth.AuthorizationException
import retrofit2.HttpException

internal enum class SignInStep(val message: String) {
    Browser("Could not open Auth0 sign-in."),
    Callback("Auth0 could not return a completed sign-in to the app."),
    Token("The app could not finish exchanging the sign-in code with Auth0."),
    SupportServer("The app could not complete sign-in with the Smart Donate server."),
    SecureStorage("The phone could not securely save the support session."),
}

internal class SignInFailure(val step: SignInStep, cause: Exception? = null) : Exception(cause)

internal fun signInError(error: Exception, defaultStep: SignInStep): String {
    val step = (error as? SignInFailure)?.step ?: defaultStep
    val cause = if (error is SignInFailure) error.cause else error
    if (step == SignInStep.SecureStorage) return step.message
    if (cause is ActivityNotFoundException) return "Enable a browser on this phone, then try signing in."
    if (cause is HttpException && step == SignInStep.SupportServer) {
        val status = cause.code()
        return when (status) {
            401, 403 -> "The support server could not approve this account (HTTP $status)."
            404 -> "Mobile sign-in is unavailable on the configured support server (HTTP 404)."
            429 -> "Too many sign-in attempts. Wait a minute and try again (HTTP 429)."
            in 500..599 -> "The support server ran into a problem completing sign-in (HTTP $status)."
            else -> "${step.message} HTTP $status."
        }
    }
    if (cause is AuthorizationException) {
        val detail = when (cause) {
            AuthorizationException.GeneralErrors.ID_TOKEN_VALIDATION_ERROR ->
                "The app could not validate the Auth0 sign-in token."
            AuthorizationException.TokenRequestErrors.INVALID_CLIENT,
            AuthorizationException.TokenRequestErrors.UNAUTHORIZED_CLIENT ->
                "Auth0 rejected the Android sign-in client."
            else -> step.message
        }
        return "$detail Auth0 code ${cause.type}.${cause.code}."
    }
    return step.message
}
