package com.adena.biometric

import android.os.Build
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.bridge.Callback
import com.facebook.react.bridge.PromiseImpl
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

// Needs a device with an enrolled fingerprint; skipped otherwise.
@RunWith(AndroidJUnit4::class)
class AdenaBiometricVaultTest {

  private val context = InstrumentationRegistry.getInstrumentation().targetContext
  private val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

  @After fun cleanUp() = keyStore.deleteEntry(ALIAS)

  @Test
  fun sealsWithoutPromptUnderKeyThatNeedsBiometricsOnEveryUse() {
    assumeTrue(
        BiometricManager.from(context).canAuthenticate(BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS)
    var sealed: Any? = null
    var failure: Any? = null
    AdenaBiometricVaultModule(BridgeReactContext(context))
        .sealWithoutPrompt(
            ALIAS, "token", PromiseImpl(Callback { sealed = it[0] }, Callback { failure = it[0] }))

    assertEquals(null, failure)
    assertNotNull(sealed)

    val key = keyStore.getKey(ALIAS, null) as SecretKey
    val info = SecretKeyFactory.getInstance(key.algorithm, "AndroidKeyStore").getKeySpec(key, KeyInfo::class.java) as KeyInfo
    assertTrue(info.isUserAuthenticationRequired)
    assertTrue(info.isInvalidatedByBiometricEnrollment)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      assertEquals(KeyProperties.AUTH_BIOMETRIC_STRONG, info.userAuthenticationType)
    }
    assertTrue(info.userAuthenticationValidityDurationSeconds <= 0)

    // Initializing works (isKeyValid relies on it); using the key without a prompt does not.
    val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key) }
    assertThrows(Exception::class.java) { cipher.doFinal(ByteArray(1)) }
  }

  private companion object {
    const val ALIAS = "adena.test-biometric"
  }
}
