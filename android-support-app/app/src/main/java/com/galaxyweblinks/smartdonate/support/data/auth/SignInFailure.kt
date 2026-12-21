package com.galaxyweblinks.smartdonate.support.data.auth

import android.content.ActivityNotFoundException
import java.io.IOException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import net.openid.appauth.AuthorizationException
import retrofit2.HttpException

internal enum class SignInStep(val message: String) {
    Browser("The sign-in page could not be opened."),
    Callback("The sign-in page did not return to the app correctly."),
    Token("The sign-in provider did not confirm the sign-in."),
    SupportServer("The support server could not complete the sign-in."),
    SecureStorage("This phone could not save the sign-in securely."),
}

internal class SignInFailure(val step: SignInStep, cause: Exception? = null) : Exception(cause)

/** What the agent sees after a failed sign-in, and the safe summary written to the debug log. */
data class SignInError(
    val title: String,
    val detail: String,
    val reference: String? = null,
    val log: String = title,
)

@Serializable
private data class ServerRefusal(val code: String? = null, val reference: String? = null, val email: String? = null)

private val json = Json { ignoreUnknownKeys = true }

internal fun signInError(error: Exception, defaultStep: SignInStep): SignInError {
    val step = (error as? SignInFailure)?.step ?: defaultStep
    val cause = if (error is SignInFailure) error.cause else error
    return when {
        step == SignInStep.SecureStorage -> SignInError(step.message, "Restart the phone, then try again.")
        cause is ActivityNotFoundException -> SignInError("No browser found", "Install or enable a browser, then try again.")
        cause is HttpException && step == SignInStep.SupportServer -> serverError(cause)
        cause is AuthorizationException && cause != AuthorizationException.GeneralErrors.NETWORK_ERROR -> SignInError(
            step.message,
            when (cause) {
                AuthorizationException.TokenRequestErrors.INVALID_CLIENT,
                AuthorizationException.TokenRequestErrors.UNAUTHORIZED_CLIENT ->
                    "The provider does not accept this version of the app. Tell your administrator."
                AuthorizationException.GeneralErrors.ID_TOKEN_VALIDATION_ERROR ->
                    "Check that this phone's date and time are set automatically, then try again."
                else -> "Try again. If it keeps failing, share the debug log with your administrator."
            },
            log = "${step.name}: provider code ${cause.type}.${cause.code} ${cause.error.orEmpty()}",
        )
        cause is IOException || cause is AuthorizationException ->
            SignInError("Can't connect", "Check your internet connection, then try again.", log = "${step.name}: network error")
        else -> SignInError(
            step.message, "Try again. If it keeps failing, share the debug log with your administrator.",
            log = "${step.name}: ${cause?.javaClass?.simpleName ?: "no result"}",
        )
    }
}

private fun serverError(cause: HttpException): SignInError {
    val status = cause.code()
    val refusal = runCatching {
        json.decodeFromString<ServerRefusal>(cause.response()?.errorBody()?.string().orEmpty())
    }.getOrNull() ?: ServerRefusal()
    val (title, detail) = when (refusal.code) {
        "account_not_approved" -> "This account isn't on the support team" to
            "${refusal.email ?: "This email"} is not on the approved list. Choose a different account, or ask your administrator to add it."
        "email_not_verified" -> "Email not verified" to
            "Verify this account's email address, or choose a different account."
        "already_used" -> "Sign-in expired" to "Start the sign-in again."
        "token_rejected" -> "Sign-in not accepted" to
            "Check that this phone's date and time are set automatically, then try again."
        "not_configured" -> "The server isn't ready" to "Mobile sign-in is not set up on the support server. Tell your administrator."
        else -> when (status) {
            401, 403 -> "This account was not accepted" to
                "It may not be on the approved support list. Choose a different account, or ask your administrator to add it."
            404 -> "The server isn't ready" to "This support server does not have mobile sign-in yet."
            429 -> "Too many attempts" to "Wait a minute, then try again."
            in 500..599 -> "The support server has a problem" to "Try again in a few minutes."
            else -> SignInStep.SupportServer.message to "Try again."
        }
    }
    return SignInError(
        title, detail, refusal.reference,
        "Server refused sign-in: HTTP $status ${refusal.code ?: "no reason given"} ref ${refusal.reference ?: "none"}",
    )
}
