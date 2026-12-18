package com.galaxyweblinks.smartdonate.support.data.auth

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.galaxyweblinks.smartdonate.support.BuildConfig
import com.google.crypto.tink.integration.android.AndroidKeystoreKmsClient
import dagger.hilt.android.qualifiers.ApplicationContext
import java.security.KeyStore
import javax.crypto.KeyGenerator
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext

interface TokenStore {
    suspend fun read(): String?
    suspend fun write(refreshToken: String)
    suspend fun clear()
}

private val Context.authData by preferencesDataStore("support_auth")

@Singleton
class EncryptedTokenStore @Inject constructor(@ApplicationContext private val context: Context) : TokenStore {
    private val key = stringPreferencesKey("encrypted_refresh")
    private val associatedData =
        "smart-donate-support:refresh:v1:${context.packageName}:${BuildConfig.BASE_URL}".encodeToByteArray()
    private val aead by lazy {
        val alias = "support-refresh-v1"
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        if (!keyStore.containsAlias(alias)) {
            KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
                init(
                    KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                        .setKeySize(256)
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .build()
                )
                generateKey()
            }
        }
        AndroidKeystoreKmsClient().getAead("android-keystore://$alias")
    }

    override suspend fun read(): String? = withContext(Dispatchers.IO) {
        context.authData.data.first()[key]?.let {
            aead.decrypt(Base64.decode(it, Base64.NO_WRAP), associatedData).decodeToString()
        }
    }

    override suspend fun write(refreshToken: String) {
        withContext(Dispatchers.IO) {
            val ciphertext = aead.encrypt(refreshToken.encodeToByteArray(), associatedData)
            context.authData.edit { it[key] = Base64.encodeToString(ciphertext, Base64.NO_WRAP) }
        }
    }

    override suspend fun clear() {
        context.authData.edit { it.remove(key) }
    }
}
