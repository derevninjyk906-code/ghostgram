package org.telegram.ui;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.view.View;

import org.json.JSONArray;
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
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class GhostgramChatsActivity extends UniversalFragment {
    private static final ExecutorService NETWORK = Executors.newSingleThreadExecutor(r -> {
        Thread thread = new Thread(r, "GhostgramChats");
        thread.setDaemon(true);
        return thread;
    });
    private static final String ACCOUNT_PREFS = "ghostgram_account";
    private static final String SERVER_PREFS = "ghostgram_server";
    private static final class Chat {
        String id, username, ghostgramId, lastMessage, lastMessageAt, lastMessageSender;
        int unread;
    }
    private final ArrayList<Chat> chats = new ArrayList<>();
    private final Handler refreshHandler = new Handler(Looper.getMainLooper());
    private boolean loading;
    private boolean resumed;
    private boolean silentRefresh;
    private GhostgramRealtimeClient realtimeClient;
    private Set<String> realtimeChatIds = new HashSet<>();
    private final Runnable refreshRunnable = new Runnable() {
        @Override public void run() {
            if (resumed) {
                if (!loading) {
                    silentRefresh = true;
                    loadChats();
                }
                refreshHandler.postDelayed(this, 30000);
            }
        }
    };

    @Override protected boolean useSimpleActionBar() { return true; }
    @Override protected CharSequence getTitle() { return "Ghostgram Chats"; }

    @Override
    public void onResume() {
        super.onResume();
        resumed = true;
        loadChats();
        refreshHandler.removeCallbacks(refreshRunnable);
        refreshHandler.postDelayed(refreshRunnable, 30000);
    }

    @Override
    public void onPause() {
        resumed = false;
        refreshHandler.removeCallbacks(refreshRunnable);
        if (realtimeClient != null) { realtimeClient.close(); realtimeClient = null; }
        realtimeChatIds.clear();
        super.onPause();
    }

    @Override
    protected void fillItems(ArrayList<UItem> items, UniversalAdapter adapter) {
        items.add(UItem.asButton(1, "New chat"));
        items.add(UItem.asButton(2, loading ? "Refreshing…" : "Refresh chats"));
        items.add(UItem.asButton(5, "Check for incoming call"));
        items.add(UItem.asShadow(null));
        items.add(UItem.asHeader("Conversations"));
        if (chats.isEmpty()) {
            items.add(UItem.asButton(3, loading ? "Loading conversations…" : "No chats yet"));
        } else {
            for (int i = 0; i < chats.size(); i++) {
                Chat chat = chats.get(i);
                String subtitle = chat.lastMessage == null || chat.lastMessage.isEmpty()
                        ? chat.ghostgramId : chat.lastMessage;
                if (chat.lastMessage != null && !chat.lastMessage.isEmpty()) {
                    String prefix = chat.lastMessageSender == null || chat.lastMessageSender.isEmpty()
                            ? "" : (chat.lastMessageSender.equalsIgnoreCase(currentUsername()) ? "You: " : "@" + chat.lastMessageSender + ": ");
                    subtitle = prefix + chat.lastMessage;
                    String time = formatTime(chat.lastMessageAt);
                    if (!time.isEmpty()) subtitle = time + " · " + subtitle;
                }
                String title = "@" + chat.username + (chat.unread > 0 ? " · " + chat.unread + " unread" : "");
                items.add(UItem.asButton(100 + i, title + (subtitle == null || subtitle.isEmpty() ? "" : "\n" + subtitle)));
            }
        }
        items.add(UItem.asShadow(null));
        items.add(UItem.asButton(4, "Messages are stored on the Ghostgram server"));
    }

    @Override
    protected void onClick(UItem item, View view, int position, float x, float y) {
        if (item.id == 1) showNewChatDialog();
        else if (item.id == 2) loadChats();
        else if (item.id == 5) checkActiveCall();
        else if (item.id >= 100 && item.id < 100 + chats.size()) {
            Chat chat = chats.get(item.id - 100);
            presentFragment(new GhostgramChatActivity(chat.id, chat.username));
        }
    }

    @Override protected boolean onLongClick(UItem item, View view, int position, float x, float y) { return false; }

    private String baseUrl() {
        return GhostgramApiConfig.getBaseUrl();
    }
    private String token() {
        return ApplicationLoader.applicationContext.getSharedPreferences(ACCOUNT_PREFS, Context.MODE_PRIVATE)
                .getString("access_token", "");
    }

    private String currentUsername() {
        return ApplicationLoader.applicationContext.getSharedPreferences(ACCOUNT_PREFS, Context.MODE_PRIVATE)
                .getString("username", "");
    }

    private String formatTime(String value) {
        if (value == null || value.isEmpty()) return "";
        try {
            java.text.SimpleDateFormat input = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSX", java.util.Locale.US);
            java.util.Date date = input.parse(value);
            if (date != null) {
                return new java.text.SimpleDateFormat("HH:mm", java.util.Locale.getDefault()).format(date);
            }
        } catch (Exception ignore) {
        }
        return value.length() >= 16 ? value.substring(11, 16) : "";
    }

    private void checkActiveCall() {
        request("GET", "/v1/calls/active", null, response -> {
            JSONObject call = response.optJSONObject("call");
            if (call == null) {
                showError("There is no active Ghostgram call.");
                return;
            }
            String me = ApplicationLoader.applicationContext.getSharedPreferences(ACCOUNT_PREFS, Context.MODE_PRIVATE).getString("username", "");
            String caller = call.optString("callerUsername", "");
            String callee = call.optString("calleeUsername", "");
            String callStatus = call.optString("status", "");
            boolean isIncoming = me.equalsIgnoreCase(callee) && "ringing".equals(callStatus);
            String peer = me.equalsIgnoreCase(caller) ? callee : caller;
            presentFragment(new GhostgramCallActivity(call.optString("id", ""), peer, isIncoming));
        });
    }
    private void showNewChatDialog() {
        Context context = getParentActivity();
        if (context == null) return;
        android.widget.EditText input = new android.widget.EditText(context);
        input.setSingleLine(true);
        input.setHint("Username or Ghostgram ID");
        AlertDialog.Builder builder = new AlertDialog.Builder(context, getResourceProvider());
        builder.setTitle("Start a conversation");
        builder.setView(input);
        builder.setNegativeButton("Cancel", null);
        builder.setPositiveButton("Create", (dialog, which) -> createChat(input.getText().toString().trim()));
        showDialog(builder.create());
    }

    private void createChat(String recipient) {
        if (recipient.isEmpty()) return;
        request("POST", "/v1/chats", new JSONObject() {{ try { put("username", recipient); } catch (Exception ignore) {} }},
                response -> {
                    JSONObject chat = response.optJSONObject("chat");
                    if (chat == null) { showError("The server returned an invalid chat response."); return; }
                    presentFragment(new GhostgramChatActivity(chat.optString("id"), chat.optString("username", recipient)));
                });
    }

    private interface JsonCallback { void done(JSONObject json); }
    private void request(String method, String path, JSONObject body, JsonCallback callback) {
        String base = baseUrl(), accessToken = token();
        if (base.isEmpty() || accessToken.isEmpty()) {
            if (!silentRefresh) showError("Set the Ghostgram server address and sign in to your Ghostgram account first.");
            silentRefresh = false;
            return;
        }
        loading = true;
        listView.adapter.update(true);
        NETWORK.execute(() -> {
            JSONObject result = new JSONObject();
            String error = null;
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(base + path).openConnection();
                connection.setRequestMethod(method);
                connection.setConnectTimeout(10000);
                connection.setReadTimeout(10000);
                connection.setRequestProperty("Accept", "application/json");
                connection.setRequestProperty("Authorization", "Bearer " + accessToken);
                if (body != null) {
                    connection.setDoOutput(true);
                    connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    try (java.io.OutputStream out = connection.getOutputStream()) {
                        out.write(body.toString().getBytes(StandardCharsets.UTF_8));
                    }
                }
                int status = connection.getResponseCode();
                InputStream stream = status >= 200 && status < 400 ? connection.getInputStream() : connection.getErrorStream();
                if (stream != null) {
                    StringBuilder text = new StringBuilder();
                    try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                        String line; while ((line = reader.readLine()) != null) text.append(line);
                    }
                    result = text.length() == 0 ? new JSONObject() : new JSONObject(text.toString());
                }
                if (status < 200 || status >= 300) error = "Ghostgram API error: HTTP " + status + " (" + result.optString("error", "unknown") + ").";
            } catch (Exception e) {
                error = "Could not connect to Ghostgram. Check the server address.";
            } finally { if (connection != null) connection.disconnect(); }
            JSONObject finalResult = result;
            String finalError = error;
            AndroidUtilities.runOnUIThread(() -> {
                loading = false;
                listView.adapter.update(true);
                if (finalError != null) {
                    if (!silentRefresh) showError(finalError);
                } else if (callback != null) {
                    callback.done(finalResult);
                }
                silentRefresh = false;
            });
        });
    }

    private void loadChats() {
        if (loading) return;
        request("GET", "/v1/chats", null, response -> {
            chats.clear();
            JSONArray array = response.optJSONArray("chats");
            if (array != null) for (int i = 0; i < array.length(); i++) {
                JSONObject row = array.optJSONObject(i);
                if (row == null) continue;
                Chat chat = new Chat();
                chat.id = row.optString("id", "");
                chat.username = row.optString("username", "unknown");
                chat.ghostgramId = row.optString("ghostgramId", "");
                chat.lastMessage = row.optString("lastMessage", "");
                chat.lastMessageAt = row.optString("lastMessageAt", "");
                chat.lastMessageSender = row.optString("lastMessageSenderUsername", "");
                chat.unread = row.optInt("unreadCount", 0);
                if (!chat.id.isEmpty()) chats.add(chat);
            }
            listView.adapter.update(true);
            startRealtime();
        });
    }

    private void startRealtime() {
        if (!resumed) return;
        Set<String> subscriptions = new HashSet<>();
        for (Chat chat : chats) {
            if (chat.id != null && !chat.id.isEmpty()) subscriptions.add(chat.id);
            if (subscriptions.size() >= 100) break;
        }
        if (subscriptions.equals(realtimeChatIds)) return;
        if (realtimeClient != null) { realtimeClient.close(); realtimeClient = null; }
        realtimeChatIds = new HashSet<>(subscriptions);
        if (subscriptions.isEmpty()) return;
        realtimeClient = new GhostgramRealtimeClient(baseUrl(), token(), subscriptions, changedChatId -> {
            if (resumed && !loading) loadChats();
        });
        realtimeClient.start();
    }

    private void showError(String message) {
        Context context = getParentActivity();
        if (context == null) return;
        AlertDialog.Builder builder = new AlertDialog.Builder(context, getResourceProvider());
        builder.setTitle("Ghostgram");
        builder.setMessage(message);
        builder.setPositiveButton("OK", null);
        showDialog(builder.create());
    }
}
