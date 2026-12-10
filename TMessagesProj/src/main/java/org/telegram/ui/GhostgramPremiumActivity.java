package org.telegram.ui;

import android.content.Context;
import android.content.SharedPreferences;
import android.view.View;

import org.json.JSONObject;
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
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Ghostgram's independent Premium entitlement screen. No purchases are processed here. */
public class GhostgramPremiumActivity extends UniversalFragment {
    private static final String ACCOUNT_PREFS = "ghostgram_account";
    private static final String SERVER_PREFS = "ghostgram_server";
    private static final String PREMIUM_PREFS = "ghostgram_premium";
    private static final ExecutorService NETWORK = Executors.newSingleThreadExecutor(r -> {
        Thread thread = new Thread(r, "GhostgramPremium");
        thread.setDaemon(true);
        return thread;
    });

    @Override protected boolean useSimpleActionBar() { return true; }
    @Override protected CharSequence getTitle() { return "Ghostgram Premium"; }

    @Override
    protected void fillItems(ArrayList<UItem> items, UniversalAdapter adapter) {
        SharedPreferences premium = ApplicationLoader.applicationContext.getSharedPreferences(PREMIUM_PREFS, Context.MODE_PRIVATE);
        boolean active = premium.getBoolean("active", false);
        String expiry = premium.getString("expires_at", "");
        items.add(UItem.asHeader("Membership"));
        items.add(UItem.asButton(1, active ? "Ghostgram Premium · Active" : "Ghostgram Premium · Inactive"));
        if (active && !expiry.isEmpty()) items.add(UItem.asButton(2, "Valid until · " + expiry));
        items.add(UItem.asButton(3, "Refresh membership status"));
        items.add(UItem.asShadow(null));
        items.add(UItem.asHeader("Premium features"));
        items.add(UItem.asButton(4, "Premium profile badge · planned"));
        items.add(UItem.asButton(5, "Exclusive themes · planned"));
        items.add(UItem.asButton(6, "Expanded profile customization · planned"));
        items.add(UItem.asShadow(null));
        items.add(UItem.asHeader("About"));
        items.add(UItem.asButton(7, "Ghostgram Premium is separate from Telegram Premium"));
        items.add(UItem.asButton(8, "Test access is granted by a Ghostgram administrator"));
        items.add(UItem.asButton(9, "Purchases are not available yet"));
    }

    @Override
    protected void onClick(UItem item, View view, int position, float x, float y) {
        if (item.id == 1 || item.id == 3) refreshStatus();
    }

    @Override protected boolean onLongClick(UItem item, View view, int position, float x, float y) { return false; }

    private String baseUrl() {
        return ApplicationLoader.applicationContext.getSharedPreferences(SERVER_PREFS, Context.MODE_PRIVATE)
                .getString("base_url", "").trim();
    }

    private void refreshStatus() {
        Context context = getParentActivity();
        if (context == null) return;
        String token = ApplicationLoader.applicationContext.getSharedPreferences(ACCOUNT_PREFS, Context.MODE_PRIVATE)
                .getString("access_token", "");
        String base = baseUrl();
        if (token.isEmpty() || base.isEmpty()) {
            showMessage("Sign in required", "Configure the Ghostgram server and sign in to your Ghostgram account first.");
            return;
        }
        AlertDialog progress = new AlertDialog.Builder(context, getResourceProvider())
                .setTitle("Ghostgram Premium").setMessage("Checking membership…").create();
        progress.setCancelable(false);
        showDialog(progress);
        NETWORK.execute(() -> {
            String title;
            String message;
            boolean ok = false;
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(base + "/v1/me/premium").openConnection();
                connection.setRequestMethod("GET");
                connection.setConnectTimeout(10000);
                connection.setReadTimeout(10000);
                connection.setUseCaches(false);
                connection.setRequestProperty("Authorization", "Bearer " + token);
                connection.setRequestProperty("Accept", "application/json");
                int status = connection.getResponseCode();
                JSONObject response = readJson(connection, status);
                if (status == 200) {
                    boolean active = response.optBoolean("active", false);
                    String expiry = response.isNull("expiresAt") ? "" : response.optString("expiresAt", "");
                    ApplicationLoader.applicationContext.getSharedPreferences(PREMIUM_PREFS, Context.MODE_PRIVATE)
                            .edit().putBoolean("active", active).putString("expires_at", expiry).apply();
                    title = active ? "Premium active" : "No active membership";
                    message = active ? "Your Ghostgram Premium access is active until:\n" + expiry
                            : "There is no active Ghostgram Premium entitlement on this account.";
                    ok = true;
                } else {
                    title = "Could not check Premium";
                    message = "The server returned HTTP " + status + ". Sign in again if your session has expired.";
                }
            } catch (Exception e) {
                title = "Connection failed";
                message = "Could not reach the Ghostgram server. Check the server address and try again.";
            } finally {
                if (connection != null) connection.disconnect();
            }
            final String resultTitle = title;
            final String resultMessage = message;
            final boolean completed = ok;
            AndroidUtilities.runOnUIThread(() -> {
                try { progress.dismiss(); } catch (Exception ignore) {}
                if (getParentActivity() != null) {
                    showMessage(resultTitle, resultMessage);
                    if (completed) {
                        SharedPreferences premium = ApplicationLoader.applicationContext.getSharedPreferences(PREMIUM_PREFS, Context.MODE_PRIVATE);
                        getAdapter().update(true);
                    }
                }
            });
        });
    }

    private JSONObject readJson(HttpURLConnection connection, int status) throws Exception {
        InputStream stream = status >= 200 && status < 400 ? connection.getInputStream() : connection.getErrorStream();
        if (stream == null) return new JSONObject();
        StringBuilder body = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) body.append(line);
        }
        return body.length() == 0 ? new JSONObject() : new JSONObject(body.toString());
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
