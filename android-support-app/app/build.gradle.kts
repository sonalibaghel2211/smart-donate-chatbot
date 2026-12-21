import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
    alias(libs.plugins.hilt)
    alias(libs.plugins.google.services) apply false
}

val local = Properties().apply {
    rootProject.file("local.properties").takeIf { it.exists() }?.inputStream()?.use(::load)
}
fun setting(name: String) = providers.gradleProperty(name).orNull ?: local.getProperty(name)
fun quoted(value: String) = "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n") + "\""
val supportApplicationId = providers.gradleProperty("support.applicationId").get()
fun signingValue(name: String) = providers.environmentVariable(name).orNull ?: setting(name)
val signingFile = signingValue("SUPPORT_SIGNING_STORE_FILE")
val signingPassword = signingValue("SUPPORT_SIGNING_STORE_PASSWORD")
val signingAlias = signingValue("SUPPORT_SIGNING_KEY_ALIAS")
val signingKeyPassword = signingValue("SUPPORT_SIGNING_KEY_PASSWORD")

android {
    namespace = "com.galaxyweblinks.smartdonate.support"
    compileSdk = 37

    defaultConfig {
        applicationId = supportApplicationId
        minSdk = 26
        targetSdk = 37
        versionCode = 4
        versionName = "2.2.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    flavorDimensions += "environment"
    productFlavors {
        listOf("staging", "production").forEach { environment ->
            create(environment) {
                dimension = "environment"
                val prefix = "support.$environment"
                val base = setting("$prefix.baseUrl") ?: "https://support.invalid/"
                val issuer = setting("$prefix.oidcIssuer").orEmpty()
                val scheme = setting("$prefix.redirectScheme") ?: supportApplicationId
                val redirectUri = setting("$prefix.redirectUri") ?: "$scheme:/oauth2redirect"
                require(base.startsWith("https://") && (issuer.isEmpty() || issuer.startsWith("https://"))) {
                    "Support and OIDC URLs must use HTTPS."
                }
                require(redirectUri.substringBefore(':') == scheme) { "OIDC redirect URI and scheme must match." }
                manifestPlaceholders["appAuthRedirectScheme"] = scheme
                buildConfigField("String", "BASE_URL", quoted(base.trimEnd('/') + "/"))
                buildConfigField("String", "OIDC_ISSUER", quoted(issuer))
                buildConfigField("String", "OIDC_CLIENT_ID", quoted(setting("$prefix.oidcClientId").orEmpty()))
                buildConfigField("String", "OIDC_GOOGLE_CONNECTION", quoted(setting("$prefix.oidcGoogleConnection") ?: "google-oauth2"))
                buildConfigField("String", "OIDC_REDIRECT_URI", quoted(redirectUri))
            }
        }
    }

    signingConfigs {
        if (signingFile != null && signingPassword != null && signingAlias != null && signingKeyPassword != null) {
            create("supportRelease") {
                storeFile = rootProject.file(signingFile)
                storePassword = signingPassword
                keyAlias = signingAlias
                keyPassword = signingKeyPassword
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            signingConfig = signingConfigs.findByName("supportRelease")
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    testOptions.unitTests.isIncludeAndroidResources = true
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

val firebaseConfig = listOf("google-services.json", "src/staging/google-services.json", "src/production/google-services.json")
if (firebaseConfig.any { file(it).isFile }) {
    apply(plugin = "com.google.gms.google-services")
    tasks.matching { it.name.startsWith("process") && it.name.endsWith("GoogleServices") }.configureEach {
        onlyIf {
            val flavor = if (name.startsWith("processStaging")) "staging" else "production"
            file("google-services.json").isFile || file("src/$flavor/google-services.json").isFile
        }
    }
}

dependencies {
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.activity.compose)
    implementation(libs.lifecycle.viewmodel)
    implementation(libs.lifecycle.runtime.compose)
    implementation(libs.lifecycle.process)
    implementation(libs.navigation.compose)
    implementation(libs.datastore)
    implementation(libs.hilt.android)
    ksp(libs.hilt.compiler)
    implementation(libs.retrofit)
    implementation(libs.retrofit.serialization)
    implementation(libs.okhttp)
    implementation(libs.okhttp.sse)
    implementation(libs.serialization)
    implementation(libs.coroutines)
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.messaging)
    implementation(libs.appauth)
    implementation(libs.browser)
    implementation(libs.tink)

    testImplementation(libs.junit)
    testImplementation(libs.mockwebserver)
    testImplementation(libs.coroutines.test)
    testImplementation(libs.turbine)
    testImplementation(libs.robolectric)
    testImplementation(platform(libs.compose.bom))
    testImplementation(libs.compose.test)
    androidTestImplementation(platform(libs.compose.bom))
    androidTestImplementation(libs.compose.test)
    androidTestImplementation(libs.androidx.runner)
    debugImplementation(libs.compose.test.manifest)
}
