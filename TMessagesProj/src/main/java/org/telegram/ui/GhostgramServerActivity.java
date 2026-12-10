package org.telegram.ui;

import android.content.Context;
import android.content.SharedPreferences;
import android.text.InputType;
import android.view.View;
import android.widget.EditText;

import org.telegram.messenger.AndroidUtilities;
import org.telegram.messenger.ApplicationLoader;
import org.telegram.ui.ActionBar.AlertDialog;
import org.telegram.ui.Components.UItem;
import org.telegram.ui.Components.UniversalAdapter;
import org.telegram.ui.Components.UniversalFragment;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Stores the user's Ghostgram API endpoint and offers a lightweight health check.
 * No server URL or credentials are hard-coded into the APK.
 */
public class GhostgramServerActivity extends UniversalFragment {
    private static final String PREFS = "ghostgram_server";
    private static final String KEY_URL = "base_url";
    private static final ExecutorService NETWORK = Executors.newSingleThreadExecutor(r -> {
        Thread thread = new Thread(r, "GhostgramServerCheck");
        thread.setDaemon(true);
        return thread;
    });

    @Override
    protected boolean useSimpleActionBar() {
        return true;
    }

    @Override
    protected CharSequence getTitle() {
        return "Ghostgram Server";
    }

    @Override
    protected void fillItems(ArrayList<UItem> items, UniversalAdapter adapter) {
        String baseUrl = getBaseUrl();
        items.add(UItem.asHeader("Connection"));
        items.add(UItem.asButton(1, baseUrl.isEmpty()
                ? "Server address · Not configured"
                : "Server address · " + baseUrl));
        items.add(UItem.asButton(2, "Test server connection"));
        items.add(UItem.asShadow(null));
        items.add(UItem.asHeader("About"));
        items.add(UItem.asButton(3, "The server is separate from Telegram's network"));
        items.add(UItem.asButton(4, "Use an HTTPS address for public servers"));
        items.add(UItem.asButton(5, "No server address is built into this APK"));
    }

    @Override
    protected void onClick(UItem item, View view, int position, float x, float y) {
        if (item.id == 1) {
            showAddressEditor();
        } else if (item.id == 2) {
            checkServer();
        }
    }

    @Override
    protected boolean onLongClick(UItem item, View view, int position, float x, float y) {
        return false;
    }

    private SharedPreferences preferences() {
        return ApplicationLoader.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private String getBaseUrl() {
        return preferences().getString(KEY_URL, "").trim();
    }

    private void showAddressEditor() {
        Context context = getParentActivity();
        if (context == null) return;

        EditText input = new EditText(context);
        input.setSingleLine(true);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setHint("https://api.example.com");
        input.setText(getBaseUrl());
        input.setSelection(input.length());

        AlertDialog.Builder builder = new AlertDialog.Builder(context, getResourceProvider());
        builder.setTitle("Ghostgram API address");
        builder.setMessage("Enter the base URL of your deployed Ghostgram server. Do not add /health or /v1.");
        builder.setView(input);
        builder.setNegativeButton("Cancel", null);
        builder.setPositiveButton("Save", (dialog, which) -> {
            String value = input.getText().toString().trim();
            if (value.endsWith("/")) value = value.substring(0, value.length() - 1);
            if (!isAllowedBaseUrl(value)) {
                showMessage("Invalid address", "Use a valid HTTPS URL. HTTP is allowed only for localhost during development.");
                return;
            }
            preferences().edit().putString(KEY_URL, value).apply();
            showMessage("Saved", "The Ghostgram server address was saved on this device.");
        });
        showDialog(builder.create());
    }

    private boolean isAllowedBaseUrl(String value) {
        if (value.isEmpty()) return true;
        try {
            URI uri = URI.create(value);
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (host == null || uri.getUserInfo() != null || uri.getQuery() != null || uri.getFragment() != null) return false;
            if ("https".equalsIgnoreCase(scheme)) return true;
            return "http".equalsIgnoreCase(scheme)
                    && ("localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host) || "::1".equals(host));
        } catch (Exception e) {
            return false;
        }
    }

    private void checkServer() {
        String baseUrl = getBaseUrl();
        if (baseUrl.isEmpty()) {
            showMessage("Server not configured", "Set the server address first. A public server must use HTTPS.");
            return;
        }

        Context context = getParentActivity();
        if (context == null) return;
        AlertDialog.Builder progressBuilder = new AlertDialog.Builder(context, getResourceProvider());
        progressBuilder.setTitle("Ghostgram Server");
        progressBuilder.setMessage("Checking server connection…");
        AlertDialog progress = progressBuilder.create();
        progress.setCancelable(false);
        showDialog(progress);

        NETWORK.execute(() -> {
            String result;
            HttpURLConnection connection = null;
            try {
                URL url = new URL(baseUrl + "/health");
                connection = (HttpURLConnection) url.openConnection();
                connection.setRequestMethod("GET");
                connection.setConnectTimeout(8000);
                connection.setReadTimeout(8000);
                connection.setUseCaches(false);
                int status = connection.getResponseCode();
                InputStream stream = status >= 200 && status < 400 ? connection.getInputStream() : connection.getErrorStream();
                StringBuilder body = new StringBuilder();
                if (stream != null) {
                    try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                        String line;
                        while ((line = reader.readLine()) != null) body.append(line);
                    }
                }
                if (status == 200 && body.toString().contains("\"ok\":true")) {
                    result = "Connection successful. Ghostgram API and database are responding.";
                } else {
                    result = "The server responded with HTTP " + status + ". Check its deployment and database.";
                }
            } catch (Exception e) {
                result = "Could not reach the server. Check the URL, HTTPS certificate, and server status.";
            } finally {
                if (connection != null) connection.disconnect();
            }
            final String message = result;
            AndroidUtilities.runOnUIThread(() -> {
                try {
                    progress.dismiss();
                } catch (Exception ignore) {
                }
                if (getParentActivity() != null) showMessage("Server check", message);
            });
        });
    }

    private void showMessage(String title, String message) {
        Context context = getParentActivity();
        if (context == null) return;
        AlertDialog.Builder builder = new AlertDialog.Builder(context, getResourceProvider());
        builder.setTitle(title);
        builder.setMessage(message);
        builder.setPositiveButton("OK", null);
        showDialog(builder.create());
    }
}
