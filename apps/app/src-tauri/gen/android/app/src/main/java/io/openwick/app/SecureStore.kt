package io.openwick.app

import android.app.Activity
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@InvokeArg
class SecureStoreArgs {
  lateinit var key: String
  lateinit var value: String
}

/**
 * Encrypts sign-in tokens for src/auth.rs with an AES key that stays in the Android Keystore (secure hardware where
 * the phone has it). Only Rust calls it: the page has no permission for this plugin.
 */
@TauriPlugin
class SecureStore(activity: Activity) : Plugin(activity) {
  private fun key(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
    val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .build()
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
      init(spec)
      generateKey()
    }
  }

  private fun answer(invoke: Invoke, work: (SecureStoreArgs) -> String) {
    try {
      val value = work(invoke.parseArgs(SecureStoreArgs::class.java))
      invoke.resolve(JSObject().apply { put("value", value) })
    } catch (e: Exception) {
      invoke.reject("Android Keystore: ${e.javaClass.simpleName}")
    }
  }

  @Command
  fun seal(invoke: Invoke) = answer(invoke) { a ->
    val c = Cipher.getInstance(CIPHER)
    c.init(Cipher.ENCRYPT_MODE, key())
    c.updateAAD(a.key.toByteArray())
    Base64.encodeToString(c.iv + c.doFinal(a.value.toByteArray()), Base64.NO_WRAP)
  }

  @Command
  fun open(invoke: Invoke) = answer(invoke) { a ->
    val data = Base64.decode(a.value, Base64.NO_WRAP)
    val c = Cipher.getInstance(CIPHER)
    c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data, 0, IV))
    c.updateAAD(a.key.toByteArray())
    String(c.doFinal(data, IV, data.size - IV))
  }

  private companion object {
    const val ALIAS = "openwick.auth"
    const val CIPHER = "AES/GCM/NoPadding"
    const val IV = 12
  }
}
