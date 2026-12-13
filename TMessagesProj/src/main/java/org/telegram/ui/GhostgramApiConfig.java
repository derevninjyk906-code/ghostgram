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

    private GhostgramApiConfig() {
    }

    public static String getBaseUrl() {
        String configured = ApplicationLoader.applicationContext
                .getSharedPreferences(SERVER_PREFS, 0)
                .getString(KEY_URL, "")
                .trim();
        String value = configured.isEmpty() ? DEFAULT_BASE_URL : configured;
        while (value.endsWith("/")) {
            value = value.substring(0, value.length() - 1);
        }
        return value;
    }
}
