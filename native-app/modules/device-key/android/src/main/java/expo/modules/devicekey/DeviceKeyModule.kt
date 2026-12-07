package expo.modules.devicekey

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import io.github.expo.modules.v2.ExpoModule
import io.github.expo.modules.v2.JS
import io.github.expo.modules.v2.Module
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec

/**
 * The phone's signing key for Attendance Desk, kept in the Android Keystore: inside the phone's
 * StrongBox chip when it has one, else its secure area (TEE). The private key can never be read
 * out, so copying the app's tokens to another device or a script is useless without this phone.
 *
 * createKeyAsync makes a new key for each sign-in, with the server's one-time challenge built
 * into the hardware's certificate (key attestation), and returns the public key and that
 * certificate chain. signAsync signs one request.
 */
@ExpoModule("DeviceKey")
class DeviceKeyModule : Module() {
  private val alias = "attendance-desk-device-key"

  private fun keyStore(): KeyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

  private fun b64(bytes: ByteArray): String = Base64.encodeToString(bytes, Base64.NO_WRAP)

  private fun generate(challenge: ByteArray?, strongBox: Boolean) {
    val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
      .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
      .setDigests(KeyProperties.DIGEST_SHA256)
      .apply {
        if (challenge != null) setAttestationChallenge(challenge)
        if (strongBox && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) setIsStrongBoxBacked(true)
      }
      .build()
    KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore").apply { initialize(spec) }.generateKeyPair()
  }

  /** A new key for this sign-in. Returns JSON: { publicKey: base64 SPKI, chain: [base64 DER, leaf first] }. */
  @JS
  suspend fun createKeyAsync(challengeBase64Url: String): String = withContext(Dispatchers.IO) {
    val store = keyStore()
    val challenge = Base64.decode(challengeBase64Url, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    val attempts = listOf<Pair<ByteArray?, Boolean>>(
      challenge to true, // StrongBox chip
      challenge to false, // secure area (TEE)
      null to false, // phones that can't certify keys: still a hardware key, without a certificate
    )
    var made = false
    for ((c, strongBox) in attempts) {
      if (strongBox && Build.VERSION.SDK_INT < Build.VERSION_CODES.P) continue
      try {
        if (store.containsAlias(alias)) store.deleteEntry(alias)
        generate(c, strongBox)
        made = true
        break
      } catch (_: Exception) {
        // try the next kind of key
      }
    }
    if (!made) throw IllegalStateException("This phone couldn't make a secure key.")

    val chain = JSONArray()
    store.getCertificateChain(alias)?.forEach { chain.put(b64(it.encoded)) }
    JSONObject()
      .put("publicKey", b64(store.getCertificate(alias).publicKey.encoded))
      .put("chain", chain)
      .toString()
  }

  /** Signs the text (UTF-8) with the key: base64 DER ECDSA over SHA-256. */
  @JS
  suspend fun signAsync(payload: String): String = withContext(Dispatchers.IO) {
    val key = keyStore().getKey(alias, null) as? PrivateKey ?: throw IllegalStateException("no-key")
    val signature = Signature.getInstance("SHA256withECDSA")
    signature.initSign(key)
    signature.update(payload.toByteArray(Charsets.UTF_8))
    b64(signature.sign())
  }

  @JS
  suspend fun hasKeyAsync(): Boolean = withContext(Dispatchers.IO) { keyStore().containsAlias(alias) }

  @JS
  suspend fun deleteKeyAsync() {
    withContext(Dispatchers.IO) {
      val store = keyStore()
      if (store.containsAlias(alias)) store.deleteEntry(alias)
    }
  }
}
