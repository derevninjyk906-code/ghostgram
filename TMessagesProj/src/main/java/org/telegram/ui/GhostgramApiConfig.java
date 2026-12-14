package org.telegram.ui;

import org.telegram.messenger.ApplicationLoader;

/**
 * Shared endpoint configuration for Ghostgram's independent API.
 * The deployed test server is the default; a user-supplied HTTPS endpoint
 * stored in Ghostgram Server settings takes precedence.
 */
public final class GhostgramApiConfig {
    public static final String DEFAULT_BASE_URL = "https://ghostgram-api-test.onrender.com";
    private static final String SERVER_PREFS = "ghostgram_server";
    private static final String KEY_URL = "base_url";
    private static final String ACCOUNT_PREFS = "ghostgram_account";
    private static final String KEY_TOKEN = "access_token";
    private static final String KEY_ACCOUNT_SERVER_URL = "server_base_url";

    private GhostgramApiConfig() {
    }

    /**
     * Returns the endpoint bound to the current Ghostgram JWT. A saved token
     * must never be sent to a different server just because the user changed
     * the configured endpoint later.
     */
    public static String getBaseUrl() {
        android.content.SharedPreferences account = ApplicationLoader.applicationContext
                .getSharedPreferences(ACCOUNT_PREFS, 0);
        String token = account.getString(KEY_TOKEN, "");
        String bound = account.getString(KEY_ACCOUNT_SERVER_URL, "").trim();
        if (!token.isEmpty()) {
            // Legacy sessions without an origin binding fail closed; the user
            // must sign out and sign in again before the token is sent anywhere.
            return bound.isEmpty() ? "" : normalize(bound);
        }
        return getConfiguredBaseUrl();
    }

    /** Returns the currently configured server, for a new sign-in only. */
    public static String getConfiguredBaseUrl() {
        String configured = ApplicationLoader.applicationContext
                .getSharedPreferences(SERVER_PREFS, 0)
                .getString(KEY_URL, "")
                .trim();
        return normalize(configured.isEmpty() ? DEFAULT_BASE_URL : configured);
    }

    private static String normalize(String value) {
        while (value.endsWith("/")) {
            value = value.substring(0, value.length() - 1);
        }
        return value;
    }
}
