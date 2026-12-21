# Support Inbox for Android

The app is for approved support agents. It uses the same inbox and conversations as the support website, for [every project](../docs/support-projects.md). See the [mobile API contract](../docs/MOBILE_SUPPORT_API.md).

## Build locally

Use JDK 17 and install the Android SDK Platform 37.0, Build Tools 36.0.0, and Platform Tools. Open this directory in Android Studio or point `ANDROID_HOME` to the SDK. A debug build without local configuration shows a setup message. Live sign-in and push require the staging settings below.

```sh
./gradlew testStagingDebugUnitTest
./gradlew assembleStagingDebug
adb install -r app/build/outputs/apk/staging/debug/app-staging-debug.apk
```

The unit tests also draw every screen and save the pictures in `app/build/screens`.

## Find out why something failed

Open **Debug log** from the sign-in page or Settings, then share it. It lists sign-in steps, server calls with their status, live updates and alerts, and keeps the last 400 lines on the phone. Emails, messages and tokens are left out. A refused sign-in shows a reference that also appears in the server log.

With an Android device or emulator connected, run the Compose tests with `./gradlew connectedStagingDebugAndroidTest`.

## Configure staging and production

1. Register the confirmed Android application ID `com.galaxyweblinks.smartdonate.support`. The build reads it from `support.applicationId` in `gradle.properties`.
2. In the staging Firebase project, enable Firebase Cloud Messaging and register an Android app using the confirmed application ID. Run `./gradlew signingReport` and add the debug SHA-1 and SHA-256 fingerprints to the staging app. Add the corresponding release fingerprints when configuring a signed release.
3. Download the registered Android client's `google-services.json` to `app/src/staging/google-services.json`. Put production's file in `app/src/production/google-services.json`. Use `app/google-services.json` only when both flavors intentionally use the same Firebase app. The included example documents the shape. Keep actual config and signing material local.
4. Have the identity-provider administrator register a public/native Android OAuth client at the same issuer as the support web app. Enable authorization code, PKCE S256, and `openid email profile`. Register the exact redirect URI. If the issuer requires a reverse-client-ID scheme, set that scheme and the matching full URI. Leave the client secret on the server's existing confidential web client.
5. On staging, apply the backend migration and configure the allowlist, mobile Android client ID, Firebase service account, and `FCM_ENABLED=true` as described in the [backend README](../README.md).

For Auth0, create a **Native** application with **Token Endpoint Authentication Method** set to **None**. Set **Allowed Callback URLs** to the exact URI used by AppAuth. For the Auth0-style callback, set `support.staging.redirectScheme` to `com.galaxyweblinks.smartdonate.support` and set `support.staging.redirectUri` to `com.galaxyweblinks.smartdonate.support://<staging-auth0-tenant>/android/com.galaxyweblinks.smartdonate.support/callback`, replacing the tenant placeholder with the domain of the staging issuer. Enable the same identity connections as the staging support inbox and put the new public client ID in both `support.staging.oidcClientId` and the staging server's `SUPPORT_OIDC_ANDROID_CLIENT_ID`.

Set these properties in the ignored `local.properties` file. Gradle properties can also supply the settings. Repeat with `support.production.` for production.

| Property | Value |
| --- | --- |
| `sdk.dir` | Absolute path to the local Android SDK, when `ANDROID_HOME` is absent |
| `support.staging.baseUrl` | HTTPS origin of the staging Smart Donate server, with a trailing slash |
| `support.staging.oidcIssuer` | HTTPS issuer URL used by the staging web inbox |
| `support.staging.oidcClientId` | Public native client ID registered at that issuer |
| `support.staging.oidcGoogleConnection` | Optional Auth0 name of the Google connection. Defaults to `google-oauth2` |
| `support.staging.redirectScheme` | Registered Android callback scheme |
| `support.staging.redirectUri` | Optional full redirect URI. Defaults to the configured scheme followed by `:/oauth2redirect` |
| `SUPPORT_SIGNING_STORE_FILE` | Absolute path to your release keystore |
| `SUPPORT_SIGNING_STORE_PASSWORD` | Release keystore password |
| `SUPPORT_SIGNING_KEY_ALIAS` | Release key alias |
| `SUPPORT_SIGNING_KEY_PASSWORD` | Release key password |

The signing settings can also be provided as environment variables. For Play App Signing, use the app-signing certificate fingerprints in Firebase for builds installed through Play.

## Verify a real staging phone

- Install the staging build and sign in as an approved agent. Allow notifications and put the app in the background or lock the screen.
- In the staging merchant widget, choose **Report a problem**, enter the details, and select **Send report**. On versions with **Talk to a human**, use that action and send a message. Check for **Smart Donate — New support message** with no merchant details showing.
- Tap the alert from a cold start and again with the app already open. Confirm the conversation opens and loads the message. Also test selecting an alert while signed out and completing sign-in.
- Reply from Android and verify the reply in the merchant widget. After at least 30 seconds, send a follow-up with two agents signed in and verify only the assigned agent receives the alert.
- Sign out on one device, wait out the throttle window, and verify later messages do not alert that device.
- Deny the Android notification permission and check that the inbox still works and offers system notification settings.
- Expire an access token and verify it refreshes in the foreground. Remove an agent from the server allowlist and verify requests and new alerts stop.
- Assign the conversation to someone else or expire it before tapping an old notification. Verify the app returns to Inbox with a message and the list refreshes.
