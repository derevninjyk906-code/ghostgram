/*
 * Ghostgram secure key vault.
 *
 * Stores non-exportable AES keys in Android Keystore and provides an
 * authenticated-encryption envelope for application-managed secret material.
 * The returned envelope is ciphertext and must be persisted by the caller.
 *
 * This class does not encrypt the legacy Telegram SQLite database and must
 * not be described as doing so. It is intended for E2EE private-key material
 * and other small secrets only.
 */
package org.telegram.messenger;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.Key;
import java.security.KeyStore;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

public final class SecureKeyVault {

    private static final String KEYSTORE_PROVIDER = "AndroidKeyStore";
    private static final String KEY_ALIAS_PREFIX = "org.ghostgram.e2ee.account.";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final byte ENVELOPE_VERSION = 1;
    private static final int GCM_IV_LENGTH_BYTES = 12;
    private static final int GCM_TAG_LENGTH_BITS = 128;
    private static final int GCM_TAG_LENGTH_BYTES = GCM_TAG_LENGTH_BITS / 8;
    private static final int MAX_PURPOSE_LENGTH = 128;

    private SecureKeyVault() {
    }

    /**
     * Encrypts a small secret using an account-specific, non-exportable
     * Android Keystore key. The purpose is authenticated as additional data,
     * so ciphertext cannot be silently reused in another key context.
     *
     * Persist the returned envelope in app-private storage. Never log it
     * together with plaintext or secret metadata.
     */
    public static byte[] encrypt(int account, String purpose, byte[] plaintext)
            throws GeneralSecurityException {
        validateInput(account, purpose, plaintext);

        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey(account));
        cipher.updateAAD(buildAad(account, purpose));

        byte[] iv = cipher.getIV();
        if (iv == null || iv.length != GCM_IV_LENGTH_BYTES) {
            throw new GeneralSecurityException("Unexpected AES-GCM IV length");
        }

        byte[] ciphertext = cipher.doFinal(plaintext);
        ByteArrayOutputStream output = new ByteArrayOutputStream(
                2 + iv.length + ciphertext.length);
        output.write(ENVELOPE_VERSION);
        output.write(iv.length);
        output.write(iv, 0, iv.length);
        output.write(ciphertext, 0, ciphertext.length);
        return output.toByteArray();
    }

    /**
     * Decrypts an envelope created by encrypt(). Authentication failures,
     * malformed envelopes, missing keys and invalidated keys are surfaced
     * to the caller. There is deliberately no plaintext fallback.
     */
    public static byte[] decrypt(int account, String purpose, byte[] envelope)
            throws GeneralSecurityException {
        validateInput(account, purpose, envelope);

        if (envelope.length < 2 + GCM_IV_LENGTH_BYTES + GCM_TAG_LENGTH_BYTES) {
            throw new GeneralSecurityException("Encrypted secret envelope is truncated");
        }
        if (envelope[0] != ENVELOPE_VERSION) {
            throw new GeneralSecurityException("Unsupported encrypted secret version");
        }

        int ivLength = envelope[1] & 0xff;
        if (ivLength != GCM_IV_LENGTH_BYTES
                || envelope.length < 2 + ivLength + GCM_TAG_LENGTH_BYTES) {
            throw new GeneralSecurityException("Invalid encrypted secret envelope");
        }

        byte[] iv = Arrays.copyOfRange(envelope, 2, 2 + ivLength);
        byte[] ciphertext = Arrays.copyOfRange(envelope, 2 + ivLength, envelope.length);

        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.DECRYPT_MODE, getExistingKey(account),
                new GCMParameterSpec(GCM_TAG_LENGTH_BITS, iv));
        cipher.updateAAD(buildAad(account, purpose));
        return cipher.doFinal(ciphertext);
    }

    /**
     * Deletes the account's wrapping key. Any ciphertext encrypted with that
     * key becomes permanently unreadable. Call only during an explicit
     * account/key reset after the user-facing consequences are handled.
     */
    public static void deleteAccountKey(int account) throws GeneralSecurityException {
        validateAccount(account);
        KeyStore keyStore = getKeyStore();
        String alias = getAlias(account);
        if (keyStore.containsAlias(alias)) {
            keyStore.deleteEntry(alias);
        }
    }

    private static SecretKey getOrCreateKey(int account) throws GeneralSecurityException {
        KeyStore keyStore = getKeyStore();
        String alias = getAlias(account);
        Key existing = keyStore.getKey(alias, null);
        if (existing instanceof SecretKey) {
            return (SecretKey) existing;
        }
        if (existing != null) {
            throw new GeneralSecurityException("Unexpected key type in Android Keystore");
        }

        KeyGenerator generator = KeyGenerator.getInstance(
                KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER);
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                alias,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build();
        generator.init(spec);
        return generator.generateKey();
    }

    private static SecretKey getExistingKey(int account) throws GeneralSecurityException {
        Key key = getKeyStore().getKey(getAlias(account), null);
        if (!(key instanceof SecretKey)) {
            throw new GeneralSecurityException("Account encryption key is unavailable");
        }
        return (SecretKey) key;
    }

    private static KeyStore getKeyStore() throws GeneralSecurityException {
        KeyStore keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER);
        try {
            keyStore.load(null);
        } catch (java.io.IOException e) {
            throw new GeneralSecurityException("Unable to load Android Keystore", e);
        } catch (java.security.cert.CertificateException e) {
            throw new GeneralSecurityException("Unable to load Android Keystore", e);
        }
        return keyStore;
    }

    private static byte[] buildAad(int account, String purpose) {
        return ("Ghostgram:SecureKeyVault:v1:account=" + account + ":purpose=" + purpose)
                .getBytes(StandardCharsets.UTF_8);
    }

    private static String getAlias(int account) {
        return KEY_ALIAS_PREFIX + account;
    }

    private static void validateInput(int account, String purpose, byte[] data) {
        validateAccount(account);
        if (purpose == null || purpose.length() == 0 || purpose.length() > MAX_PURPOSE_LENGTH) {
            throw new IllegalArgumentException("Purpose must contain 1 to 128 characters");
        }
        if (data == null) {
            throw new IllegalArgumentException("Secret data must not be null");
        }
    }

    private static void validateAccount(int account) {
        if (account < 0 || account >= UserConfig.MAX_ACCOUNT_COUNT) {
            throw new IllegalArgumentException("Invalid Ghostgram account index");
        }
    }
}
