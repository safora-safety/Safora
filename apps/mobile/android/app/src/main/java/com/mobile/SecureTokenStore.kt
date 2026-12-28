package com.mobile

import android.content.Context
import android.net.Uri
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import java.security.InvalidKeyException
import java.security.KeyStore
import java.security.UnrecoverableKeyException
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * TRG-1: Android Keystore-backed AES-256-GCM encrypted store for native SOS dispatch
 * when the React Native JS engine is not running (locked screen / swiped-away app).
 * Single source of truth for native auth token (replaces plaintext SharedPreferences).
 */
object SecureTokenStore {
    private const val TAG = "SecureTokenStore"
    private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
    private const val KEY_ALIAS = "safora_native_sos_master_key"
    private const val PREFS_NAME = "safora_native_sos_secure_prefs"
    private const val KEY_TOKEN = "enc_auth_token"
    private const val KEY_REFRESH_TOKEN = "enc_refresh_token"
    private const val KEY_API_URL = "api_base_url"
    private const val KEY_USER_NAME = "enc_user_name"
    private const val KEY_CONTACTS_JSON = "enc_contacts_json"
    private const val KEY_SMS_SUB_ID = "sms_sub_id"
    private const val KEY_GUARD_ENABLED = "guard_enabled"
    private const val KEY_SHAKE_ENABLED = "shake_enabled"
    private const val DEFAULT_API_URL = "https://safora-backend.onrender.com/api"
    private const val GCM_TAG_BITS = 128
    private const val GCM_TAG_BYTES = 16

    private val ALLOWED_HOSTS = setOf(
        "safora-backend.onrender.com",
    )
    private val DEBUG_HOSTS = setOf(
        "localhost",
        "127.0.0.1",
        "10.0.2.2",
    )

    private fun isAllowedApiUrl(url: String): Boolean {
        return try {
            val uri = Uri.parse(url)
            val scheme = uri.scheme?.lowercase() ?: return false
            val host = uri.host?.lowercase() ?: return false
            if (scheme == "https") {
                host in ALLOWED_HOSTS
            } else if (scheme == "http" && BuildConfig.DEBUG) {
                host in DEBUG_HOSTS
            } else {
                false
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun getOrCreateKeyLocked(forceRecreate: Boolean = false): SecretKey {
        val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
        if (forceRecreate && ks.containsAlias(KEY_ALIAS)) {
            try {
                ks.deleteEntry(KEY_ALIAS)
            } catch (e: Exception) {
                Log.w(TAG, "Failed deleting invalidated Keystore alias: ${e.message}")
            }
        }
        val existing = ks.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry
        if (existing != null) return existing.secretKey

        val keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
        val spec = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        keyGen.init(spec)
        return keyGen.generateKey()
    }

    private fun encryptLocked(plain: String, context: Context): String {
        return try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKeyLocked())
            encodeCipher(cipher, plain)
        } catch (e: Exception) {
            val isPermanentInvalidation = e is KeyPermanentlyInvalidatedException ||
                e is UnrecoverableKeyException ||
                e is InvalidKeyException
            if (!isPermanentInvalidation) {
                Log.w(TAG, "Transient Keystore encrypt failure; preserving stored credentials: ${e.message}")
                throw e
            }
            Log.w(TAG, "Keystore key permanently invalidated, regenerating key once: ${e.message}")
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
                .remove(KEY_TOKEN)
                .remove(KEY_REFRESH_TOKEN)
                .remove(KEY_USER_NAME)
                .remove(KEY_CONTACTS_JSON)
                .commit()
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKeyLocked(forceRecreate = true))
            encodeCipher(cipher, plain)
        }
    }

    private fun encodeCipher(cipher: Cipher, plain: String): String {
        val iv = cipher.iv
        val ciphertext = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        val combined = ByteArray(1 + iv.size + ciphertext.size)
        combined[0] = iv.size.toByte()
        System.arraycopy(iv, 0, combined, 1, iv.size)
        System.arraycopy(ciphertext, 0, combined, 1 + iv.size, ciphertext.size)
        return Base64.encodeToString(combined, Base64.NO_WRAP)
    }

    private fun decryptLocked(encoded: String, context: Context, prefKey: String): String {
        val combined = try {
            Base64.decode(encoded, Base64.NO_WRAP)
        } catch (_: IllegalArgumentException) {
            Log.w(TAG, "Invalid base64 ciphertext for $prefKey, removing entry")
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
                .remove(prefKey)
                .commit()
            return ""
        }
        if (combined.size < 2) return ""
        val ivLen = combined[0].toInt() and 0xFF
        if (ivLen <= 0 || combined.size < 1 + ivLen + GCM_TAG_BYTES) return ""
        val iv = combined.copyOfRange(1, 1 + ivLen)
        val ciphertext = combined.copyOfRange(1 + ivLen, combined.size)
        return try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKeyLocked(), GCMParameterSpec(GCM_TAG_BITS, iv))
            String(cipher.doFinal(ciphertext), Charsets.UTF_8)
        } catch (e: AEADBadTagException) {
            Log.w(TAG, "Corrupted ciphertext for $prefKey, removing entry")
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
                .remove(prefKey)
                .commit()
            ""
        } catch (e: KeyPermanentlyInvalidatedException) {
            Log.w(TAG, "Keystore invalidated for $prefKey, removing entry")
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
                .remove(prefKey)
                .commit()
            ""
        } catch (e: IllegalArgumentException) {
            Log.w(TAG, "Malformed GCM parameters for $prefKey, removing entry")
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
                .remove(prefKey)
                .commit()
            ""
        } catch (e: Exception) {
            Log.w(TAG, "Failed decrypting $prefKey: ${e.message}")
            ""
        }
    }

    @Synchronized
    fun saveConfig(
        context: Context,
        token: String?,
        apiBaseUrl: String?,
        userName: String?,
        contactsJson: String?,
    ): Boolean {
        return try {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            if (!token.isNullOrBlank()) {
                prefs.putString(KEY_TOKEN, encryptLocked(token.trim(), context))
            }
            if (!apiBaseUrl.isNullOrBlank()) {
                val cleaned = apiBaseUrl.trim().trimEnd('/')
                if (isAllowedApiUrl(cleaned)) {
                    prefs.putString(KEY_API_URL, cleaned)
                } else {
                    Log.w(TAG, "Rejected disallowed apiBaseUrl; keeping default")
                    prefs.putString(KEY_API_URL, DEFAULT_API_URL)
                }
            }
            if (!userName.isNullOrBlank()) {
                prefs.putString(KEY_USER_NAME, encryptLocked(userName.trim().take(60), context))
            }
            if (contactsJson != null) {
                val normalized = if (contactsJson.isBlank()) "[]" else contactsJson
                prefs.putString(KEY_CONTACTS_JSON, encryptLocked(normalized, context))
            }
            prefs.commit()
        } catch (e: Exception) {
            Log.w(TAG, "Failed saving native SOS secure config: ${e.message}")
            false
        }
    }

    @Synchronized
    fun saveTokenPair(context: Context, accessToken: String, refreshToken: String): Boolean {
        return try {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            if (accessToken.isBlank()) {
                prefs.remove(KEY_TOKEN)
            } else {
                prefs.putString(KEY_TOKEN, encryptLocked(accessToken.trim(), context))
            }
            if (refreshToken.isBlank()) {
                prefs.remove(KEY_REFRESH_TOKEN)
            } else {
                prefs.putString(KEY_REFRESH_TOKEN, encryptLocked(refreshToken.trim(), context))
            }
            prefs.commit()
        } catch (e: Exception) {
            Log.w(TAG, "Failed saving native SOS token pair: ${e.message}")
            false
        }
    }

    @Synchronized
    fun clearTokensIfRefreshMatches(context: Context, refreshToken: String, failedAccessToken: String): Boolean {
        if (refreshToken.isBlank() || getRefreshToken(context) != refreshToken) return false
        val editor = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
        editor.remove(KEY_REFRESH_TOKEN)
        if (failedAccessToken.isNotBlank() && getToken(context) == failedAccessToken) {
            editor.remove(KEY_TOKEN)
        }
        return editor.commit()
    }

    @Synchronized
    fun saveTokenOnly(context: Context, token: String): Boolean {
        return try {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            if (token.isBlank()) {
                prefs.remove(KEY_TOKEN)
            } else {
                prefs.putString(KEY_TOKEN, encryptLocked(token.trim(), context))
            }
            prefs.commit()
        } catch (e: Exception) {
            Log.w(TAG, "Failed saving native SOS token: ${e.message}")
            false
        }
    }

    @Synchronized
    fun clearTokenIfMatches(context: Context, failedToken: String) {
        if (failedToken.isBlank()) return
        if (getToken(context) == failedToken) {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .remove(KEY_TOKEN)
                .commit()
        }
    }

    @Synchronized
    fun saveRefreshToken(context: Context, refreshToken: String): Boolean {
        return try {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            if (refreshToken.isBlank()) {
                prefs.remove(KEY_REFRESH_TOKEN)
            } else {
                prefs.putString(KEY_REFRESH_TOKEN, encryptLocked(refreshToken.trim(), context))
            }
            prefs.commit()
        } catch (e: Exception) {
            Log.w(TAG, "Failed saving native SOS refresh token: ${e.message}")
            false
        }
    }

    @Synchronized
    fun getRefreshToken(context: Context): String {
        return try {
            val enc = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_REFRESH_TOKEN, null) ?: return ""
            decryptLocked(enc, context, KEY_REFRESH_TOKEN)
        } catch (e: Exception) {
            Log.w(TAG, "Failed decrypting native SOS refresh token: ${e.message}")
            ""
        }
    }

    @Synchronized
    fun clearRefreshToken(context: Context): Boolean {
        return try {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .remove(KEY_REFRESH_TOKEN)
                .commit()
        } catch (e: Exception) {
            Log.w(TAG, "Failed clearing native SOS refresh token: ${e.message}")
            false
        }
    }

    @Synchronized
    fun setSmsSubscriptionId(context: Context, subId: Int) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putInt(KEY_SMS_SUB_ID, subId)
            .commit()
    }

    fun getSmsSubscriptionId(context: Context): Int {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getInt(KEY_SMS_SUB_ID, -1)
    }

    @Synchronized
    fun setGuardEnabled(context: Context, enabled: Boolean) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_GUARD_ENABLED, enabled)
            .commit()
    }

    fun isGuardEnabled(context: Context): Boolean {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getBoolean(KEY_GUARD_ENABLED, false)
    }

    @Synchronized
    fun setShakeEnabled(context: Context, enabled: Boolean) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_SHAKE_ENABLED, enabled)
            .commit()
    }

    fun isShakeEnabled(context: Context): Boolean {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getBoolean(KEY_SHAKE_ENABLED, false)
    }

    @Synchronized
    fun getToken(context: Context): String {
        return try {
            val enc = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_TOKEN, null) ?: return ""
            decryptLocked(enc, context, KEY_TOKEN)
        } catch (e: Exception) {
            Log.w(TAG, "Failed decrypting native SOS token: ${e.message}")
            ""
        }
    }

    fun getApiBaseUrl(context: Context): String {
        val stored = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_API_URL, DEFAULT_API_URL) ?: DEFAULT_API_URL
        return if (isAllowedApiUrl(stored)) stored else DEFAULT_API_URL
    }

    @Synchronized
    fun getUserName(context: Context): String {
        return try {
            val enc = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_USER_NAME, null) ?: return "Safora user"
            decryptLocked(enc, context, KEY_USER_NAME).ifBlank { "Safora user" }
        } catch (_: Exception) {
            "Safora user"
        }
    }

    @Synchronized
    fun getContactsJson(context: Context): String {
        return try {
            val enc = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_CONTACTS_JSON, null) ?: return "[]"
            decryptLocked(enc, context, KEY_CONTACTS_JSON).ifBlank { "[]" }
        } catch (e: Exception) {
            Log.w(TAG, "Failed decrypting contacts: ${e.message}")
            "[]"
        }
    }

    @Synchronized
    fun clear(context: Context): Boolean {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .clear()
            .commit()
    }
}
