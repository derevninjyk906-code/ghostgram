package org.telegram.ui;

import android.content.Context;
import android.content.SharedPreferences;
import android.text.InputType;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;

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
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Ghostgram's own account session. This is separate from Telegram authorization:
 * it authenticates against the Ghostgram API and stores only the short-lived JWT.
 */
public class GhostgramAccountActivity extends UniversalFragment {
    private static final String PREFS = "ghostgram_account";
    private static final String KEY_TOKEN = "access_token";
    private static final String KEY_USERNAME = "username";
    private static final String KEY_ID = "ghostgram_id";
    private static final String KEY_SERVER_URL = "server_base_url";
    private static final ExecutorService NETWORK = Executors.newSingleThreadExecutor(r -> {
        Thread thread = new Thread(r, "GhostgramAccount");
        thread.setDaemon(true);
        return thread;
    });

    @Override
    protected boolean useSimpleActionBar() {
        return true;
    }

    @Override
    protected CharSequence getTitle() {
        return "Ghostgram Account";
    }

    @Override
    protected void fillItems(ArrayList<UItem> items, UniversalAdapter adapter) {
        SharedPreferences prefs = preferences();
        String token = prefs.getString(KEY_TOKEN, "");
        String username = prefs.getString(KEY_USERNAME, "");
        String ghostgramId = prefs.getString(KEY_ID, "");

        items.add(UItem.asHeader("Ghostgram identity"));
        if (!token.isEmpty()) {
            items.add(UItem.asButton(1, "Signed in as @" + username));
            if (!ghostgramId.isEmpty()) {
                items.add(UItem.asButton(6, "Ghostgram ID · " + ghostgramId));
            }
            items.add(UItem.asButton(4, "Refresh account and Stars balance"));
            items.add(UItem.asButton(9, "Open Ghostgram Chats"));
            items.add(UItem.asButton(10, "Ghostgram Premium"));
            items.add(UItem.asButton(11, "Open collectible gift gallery"));
            items.add(UItem.asButton(13, "My gifts and NFTs"));
            items.add(UItem.asButton(12, "Ghostgram administration"));
            items.add(UItem.asButton(5, "Sign out on this device"));
        } else {
            items.add(UItem.asButton(2, "Create Ghostgram account"));
            items.add(UItem.asButton(3, "Sign in to Ghostgram"));
        }
        items.add(UItem.asShadow(null));
        items.add(UItem.asHeader("Important"));
        items.add(UItem.asButton(7, "This account is separate from Telegram authorization"));
        items.add(UItem.asButton(8, "Sign in to use Ghostgram Chats"));
    }

    @Override
    protected void onClick(UItem item, View view, int position, float x, float y) {
        if (item.id == 2) {
            showCredentialsDialog(true);
        } else if (item.id == 3) {
            showCredentialsDialog(false);
        } else if (item.id == 4 || item.id == 1) {
            refreshAccount();
        } else if (item.id == 9) {
            presentFragment(new GhostgramChatsActivity());
        } else if (item.id == 10) {
            presentFragment(new GhostgramPremiumActivity());
        } else if (item.id == 11) {
            presentFragment(new GhostgramGiftGalleryActivity());
        } else if (item.id == 12) {
            presentFragment(new GhostgramAdminActivity());
        } else if (item.id == 13) {
            presentFragment(new GhostgramCollectiblesActivity());
        } else if (item.id == 5) {
            SharedPreferences prefs = preferences();
            String token = prefs.getString(KEY_TOKEN, "");
            String serverUrl = prefs.getString(KEY_SERVER_URL, "");
            prefs.edit().remove(KEY_TOKEN).remove(KEY_USERNAME).remove(KEY_ID)
                    .remove("user_uuid").remove(KEY_SERVER_URL).apply();
            // Clear local state immediately; revoke the server token asynchronously.
            if (!token.isEmpty() && !serverUrl.isEmpty()) {
                NETWORK.execute(() -> revokeServerSession(serverUrl, token));
            }
            if (listView != null) listView.adapter.update(true);
            showMessage("Signed out", "The Ghostgram session was removed from this device. Server revocation was requested when the server was reachable.");
        }
    }

    @Override
    protected boolean onLongClick(UItem item, View view, int position, float x, float y) {
        return false;
    }

    private SharedPreferences preferences() {
        return ApplicationLoader.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private String baseUrl() {
        return GhostgramApiConfig.getBaseUrl();
    }

    private void showCredentialsDialog(boolean register) {
        Context context = getParentActivity();
        if (context == null) return;
        if (baseUrl().isEmpty()) {
            showMessage("Server not configured", "Open Settings → Ghostgram Server and save the HTTPS API address first.");
            return;
        }

        LinearLayout form = new LinearLayout(context);
        form.setOrientation(LinearLayout.VERTICAL);
        int horizontal = AndroidUtilities.dp(24);
        form.setPadding(horizontal, AndroidUtilities.dp(8), horizontal, 0);

        EditText login = new EditText(context);
        login.setSingleLine(true);
        login.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD);
        login.setHint(register ? "Username (3–32 characters)" : "Username or Ghostgram ID");
        form.addView(login, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, AndroidUtilities.dp(52)));

        EditText password = new EditText(context);
        password.setSingleLine(true);
        password.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        password.setHint("Password");
        form.addView(password, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, AndroidUtilities.dp(52)));

        AlertDialog.Builder builder = new AlertDialog.Builder(context, getResourceProvider());
        builder.setTitle(register ? "Create Ghostgram account" : "Sign in");
        builder.setMessage(register
                ? "Choose a username and a password of at least 10 characters."
                : "Use your username or Ghostgram ID and password.");
        builder.setView(form);
        builder.setNegativeButton("Cancel", null);
        builder.setPositiveButton(register ? "Create account" : "Sign in",
                (dialog, which) -> authenticate(register, login.getText().toString().trim(),
                        password.getText().toString()));
        showDialog(builder.create());
    }

    private void authenticate(boolean register, String login, String password) {
        if (login.isEmpty() || password.isEmpty()) {
            showMessage("Missing details", "Enter both your username and password.");
            return;
        }
        Context context = getParentActivity();
        if (context == null) return;

        AlertDialog progress = new AlertDialog.Builder(context, getResourceProvider())
                .setTitle("Ghostgram")
                .setMessage(register ? "Creating account…" : "Signing in…")
                .create();
        progress.setCancelable(false);
        showDialog(progress);

        String authenticationBaseUrl = GhostgramApiConfig.getConfiguredBaseUrl();
        NETWORK.execute(() -> {
            String message;
            boolean success = false;
            HttpURLConnection connection = null;
            try {
                String endpoint = authenticationBaseUrl + (register ? "/v1/auth/register" : "/v1/auth/login");
                connection = (HttpURLConnection) new URL(endpoint).openConnection();
                connection.setRequestMethod("POST");
                connection.setConnectTimeout(10000);
                connection.setReadTimeout(10000);
                connection.setUseCaches(false);
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                connection.setRequestProperty("Accept", "application/json");

                JSONObject request = new JSONObject();
                if (register) request.put("username", login);
                else request.put("login", login);
                request.put("password", password);
                byte[] payload = request.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream output = connection.getOutputStream()) {
                    output.write(payload);
                }

                int status = connection.getResponseCode();
                JSONObject response = readJson(connection, status);
                if (status >= 200 && status < 300 && response.has("token") && response.has("user")) {
                    JSONObject user = response.getJSONObject("user");
                    String token = response.getString("token");
                    preferences().edit()
                            .putString(KEY_TOKEN, token)
                            .putString(KEY_USERNAME, user.optString("username", login))
                            .putString("user_uuid", user.optString("id", ""))
                            .putString(KEY_ID, user.optString("ghostgramId", ""))
                            .putString(KEY_SERVER_URL, authenticationBaseUrl)
                            .apply();
                    success = true;
                    message = "Signed in as @" + user.optString("username", login)
                            + "\nGhostgram ID: " + user.optString("ghostgramId", "not assigned")
                            + "\nThe account is ready. Open Ghostgram Chats to start a conversation.";
                } else {
                    message = authError(status, response);
                }
            } catch (Exception e) {
                message = "Could not reach Ghostgram. Check the server address and try again.";
            } finally {
                if (connection != null) connection.disconnect();
            }
            final String result = message;
            final boolean completed = success;
            AndroidUtilities.runOnUIThread(() -> {
                try { progress.dismiss(); } catch (Exception ignore) {}
                if (getParentActivity() != null) {
                    if (completed && listView != null) listView.adapter.update(true);
                    showMessage(completed ? "Welcome to Ghostgram" : "Sign-in failed", result);
                }
            });
        });
    }

    private void refreshAccount() {
        String token = preferences().getString(KEY_TOKEN, "");
        if (token.isEmpty()) {
            showMessage("Not signed in", "Create an account or sign in first.");
            return;
        }
        if (baseUrl().isEmpty()) {
            showMessage("Server not configured", "Set the Ghostgram API address in Settings → Ghostgram Server.");
            return;
        }
        Context context = getParentActivity();
        if (context == null) return;

        AlertDialog progress = new AlertDialog.Builder(context, getResourceProvider())
                .setTitle("Ghostgram")
                .setMessage("Refreshing account…")
                .create();
        progress.setCancelable(false);
        showDialog(progress);

        NETWORK.execute(() -> {
            String message;
            boolean unauthorized = false;
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(baseUrl() + "/v1/me").openConnection();
                connection.setRequestMethod("GET");
                connection.setConnectTimeout(10000);
                connection.setReadTimeout(10000);
                connection.setRequestProperty("Accept", "application/json");
                connection.setRequestProperty("Authorization", "Bearer " + token);
                int status = connection.getResponseCode();
                JSONObject response = readJson(connection, status);
                if (status == 200 && response.has("user")) {
                    JSONObject user = response.getJSONObject("user");
                    preferences().edit()
                            .putString(KEY_USERNAME, user.optString("username", ""))
                            .putString("user_uuid", user.optString("id", ""))
                            .putString(KEY_ID, user.optString("ghostgramId", ""))
                            .apply();
                    String balanceText = "Stars balance: not loaded";
                    HttpURLConnection starsConnection = null;
                    try {
                        starsConnection = (HttpURLConnection) new URL(baseUrl() + "/v1/me/stars").openConnection();
                        starsConnection.setRequestMethod("GET");
                        starsConnection.setConnectTimeout(10000);
                        starsConnection.setReadTimeout(10000);
                        starsConnection.setRequestProperty("Authorization", "Bearer " + token);
                        int starsStatus = starsConnection.getResponseCode();
                        JSONObject stars = readJson(starsConnection, starsStatus);
                        if (starsStatus == 200) {
                            balanceText = "Ghostgram Stars: " + stars.optLong("balance", 0);
                        }
                    } finally {
                        if (starsConnection != null) starsConnection.disconnect();
                    }
                    message = "Account: @" + user.optString("username", "")
                            + "\nGhostgram ID: " + user.optString("ghostgramId", "")
                            + "\n" + balanceText;
                } else {
                    unauthorized = status == 401;
                    message = unauthorized
                            ? "Your session expired. Sign in again."
                            : "The server returned HTTP " + status + ".";
                }
            } catch (Exception e) {
                message = "Could not refresh the account. Check the server connection.";
            } finally {
                if (connection != null) connection.disconnect();
            }
            final String result = message;
            final boolean clearSession = unauthorized;
            AndroidUtilities.runOnUIThread(() -> {
                try { progress.dismiss(); } catch (Exception ignore) {}
                if (clearSession) {
                    preferences().edit().remove(KEY_TOKEN).remove(KEY_USERNAME).remove(KEY_ID)
                            .remove("user_uuid").remove(KEY_SERVER_URL).apply();
                }
                if (getParentActivity() != null) showMessage("Ghostgram account", result);
            });
        });
    }

    private void revokeServerSession(String serverUrl, String token) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(serverUrl + "/v1/auth/logout").openConnection();
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(10000);
            connection.setUseCaches(false);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("Authorization", "Bearer " + token);
            connection.getResponseCode();
        } catch (Exception ignored) {
            // Local logout must still complete if the server is offline.
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private JSONObject readJson(HttpURLConnection connection, int status) throws Exception {
        InputStream stream = status >= 200 && status < 400
                ? connection.getInputStream() : connection.getErrorStream();
        if (stream == null) return new JSONObject();
        StringBuilder body = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) body.append(line);
        }
        return body.length() == 0 ? new JSONObject() : new JSONObject(body.toString());
    }

    private String authError(int status, JSONObject response) {
        String error = response.optString("error", "");
        if ("username_taken".equals(error)) return "That username is already taken. Choose another one.";
        if ("invalid_username".equals(error)) return "Username must be 3–32 letters, digits or underscores.";
        if ("invalid_password".equals(error)) return "Password must be at least 10 characters.";
        if ("invalid_credentials".equals(error)) return "Username or password is incorrect.";
        if (status == 429) return "Too many attempts. Wait a little and try again.";
        return "The server returned HTTP " + status + ".";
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
