package org.telegram.ui;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.widget.EditText;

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

public class GhostgramChatActivity extends UniversalFragment {
    private static final ExecutorService NETWORK = Executors.newSingleThreadExecutor(r -> {
        Thread thread = new Thread(r, "GhostgramChat");
        thread.setDaemon(true);
        return thread;
    });
    private final String chatId;
    private final String username;
    private static final class Message {
        String id, body, senderUsername, createdAt, readAt, deliveredAt, editedAt, deletedAt, replyToMessageId, forwardedFromMessageId, reactionsText;
        boolean mine, likedByMe;
    }
    private final ArrayList<Message> messages = new ArrayList<>();
    private final Handler refreshHandler = new Handler(Looper.getMainLooper());
    private boolean loading;
    private boolean resumed;
    private boolean silentRefresh;
    private boolean hasMoreMessages;
    private boolean loadingOlder;
    private String nextCursor;
    private String replyToMessageId;
    private GhostgramRealtimeClient realtimeClient;
    private final Runnable refreshRunnable = new Runnable() {
        @Override public void run() {
            if (resumed) {
                silentRefresh = true;
                loadMessages();
                refreshHandler.postDelayed(this, 30000);
            }
        }
    };

    public GhostgramChatActivity(String chatId, String username) {
        this.chatId = chatId;
        this.username = username;
    }
    @Override protected boolean useSimpleActionBar() { return true; }
    @Override protected CharSequence getTitle() { return "@" + username; }
    @Override public void onResume() {
        super.onResume();
        resumed = true;
        loadMessages();
        startRealtime();
        refreshHandler.removeCallbacks(refreshRunnable);
        refreshHandler.postDelayed(refreshRunnable, 30000);
    }

    @Override public void onPause() {
        resumed = false;
        refreshHandler.removeCallbacks(refreshRunnable);
        if (realtimeClient != null) { realtimeClient.close(); realtimeClient = null; }
        super.onPause();
    }

    @Override
    protected void fillItems(ArrayList<UItem> items, UniversalAdapter adapter) {
        items.add(UItem.asButton(1, "Send message"));
        items.add(UItem.asButton(2, loading ? "Updating…" : "Refresh messages"));
        if (hasMoreMessages) items.add(UItem.asButton(5, loadingOlder ? "Loading older messages…" : "Load older messages"));
        items.add(UItem.asButton(4, "Start audio call"));
        items.add(UItem.asButton(6, "Block / unblock @" + username));
        items.add(UItem.asButton(7, "Read receipts settings"));
        items.add(UItem.asShadow(null));
        items.add(UItem.asHeader("Conversation"));
        if (messages.isEmpty()) items.add(UItem.asButton(3, loading ? "Loading messages…" : "No messages yet"));
        else for (int i = 0; i < messages.size(); i++) {
            Message message = messages.get(i);
            String sender = message.mine ? "You" : (message.senderUsername.isEmpty() ? "@" + username : "@" + message.senderUsername);
            String time = formatTime(message.createdAt);
            String receipt = "";
            if (message.mine) {
                if (message.readAt != null && !message.readAt.isEmpty()) receipt = " · Read ✓✓";
                else if (message.deliveredAt != null && !message.deliveredAt.isEmpty()) receipt = " · Delivered ✓";
                else receipt = " · Sent ✓";
            }
            String edited = message.editedAt == null || message.editedAt.isEmpty() ? "" : " · edited";
            String heading = sender + (time.isEmpty() ? "" : " · " + time) + edited + receipt;
            String body = message.replyToMessageId == null || message.replyToMessageId.isEmpty()
                    ? message.body : "↳ Reply\n" + message.body;
            if (message.forwardedFromMessageId != null && !message.forwardedFromMessageId.isEmpty()) body = "Forwarded\n" + body;
            if (message.reactionsText != null && !message.reactionsText.isEmpty()) body += "\n" + message.reactionsText;
            items.add(UItem.asButton(100 + i, heading + "\n" + body));
        }
    }
    @Override protected void onClick(UItem item, View view, int position, float x, float y) {
        if (item.id == 1) showComposer();
        else if (item.id == 2) loadMessages();
        else if (item.id == 5) loadOlderMessages();
        else if (item.id == 4) presentFragment(new GhostgramCallActivity(username));
        else if (item.id == 6) confirmBlock();
        else if (item.id == 7) toggleReadReceipts();
    }
    @Override protected boolean onLongClick(UItem item, View view, int position, float x, float y) {
        if (item.id < 100 || item.id >= 100 + messages.size()) return false;
        showMessageActions(messages.get(item.id - 100));
        return true;
    }

    private void startRealtime() {
        if (chatId == null || chatId.isEmpty()) return;
        Set<String> subscriptions = new HashSet<>();
        subscriptions.add(chatId);
        realtimeClient = new GhostgramRealtimeClient(baseUrl(), token(), subscriptions, changedChatId -> {
            if (resumed && chatId.equals(changedChatId) && !loading) loadMessages();
        });
        realtimeClient.start();
    }

    private String baseUrl() {
        return GhostgramApiConfig.getBaseUrl();
    }
    private String token() {
        return ApplicationLoader.applicationContext.getSharedPreferences("ghostgram_account", Context.MODE_PRIVATE).getString("access_token", "");
    }
    private String currentUserId() {
        return ApplicationLoader.applicationContext.getSharedPreferences("ghostgram_account", Context.MODE_PRIVATE).getString("user_uuid", "");
    }
    private String currentUsername() {
        return ApplicationLoader.applicationContext.getSharedPreferences("ghostgram_account", Context.MODE_PRIVATE).getString("username", "");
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
    private void showComposer() {
        Context context = getParentActivity();
        if (context == null) return;
        EditText input = new EditText(context);
        input.setMinLines(2);
        input.setMaxLines(5);
        input.setHint("Write a message");
        AlertDialog.Builder builder = new AlertDialog.Builder(context, getResourceProvider());
        builder.setTitle("Message to @" + username);
        builder.setView(input);
        builder.setNegativeButton("Cancel", null);
        builder.setPositiveButton("Send", (dialog, which) -> sendMessage(input.getText().toString()));
        showDialog(builder.create());
    }
    private void sendMessage(String body) {
        String clean = body.trim();
        if (clean.isEmpty() || clean.length() > 4000) {
            showError("A message must contain between 1 and 4000 characters.");
            return;
        }
        JSONObject payload = new JSONObject();
        try {
            payload.put("body", clean);
            if (replyToMessageId != null && !replyToMessageId.isEmpty()) payload.put("replyToMessageId", replyToMessageId);
        } catch (Exception ignore) {}
        replyToMessageId = null;
        request("POST", payload, response -> loadMessages());
    }
    private Message parseMessage(JSONObject row) {
        String body = row.optString("body", "");
        if (body.isEmpty()) return null;
        Message message = new Message();
        message.id = row.optString("id", "");
        message.body = body;
        message.deliveredAt = row.isNull("deliveredAt") ? "" : row.optString("deliveredAt", "");
        message.editedAt = row.isNull("editedAt") ? "" : row.optString("editedAt", "");
        message.deletedAt = row.isNull("deletedAt") ? "" : row.optString("deletedAt", "");
        message.replyToMessageId = row.isNull("replyToMessageId") ? "" : row.optString("replyToMessageId", "");
        message.forwardedFromMessageId = row.isNull("forwardedFromMessageId") ? "" : row.optString("forwardedFromMessageId", "");
        JSONArray reactions = row.optJSONArray("reactions");
        if (reactions != null) {
            StringBuilder summary = new StringBuilder();
            for (int i = 0; i < reactions.length(); i++) {
                JSONObject reaction = reactions.optJSONObject(i);
                if (reaction == null) continue;
                if (summary.length() > 0) summary.append("  ");
                String emoji = reaction.optString("emoji", "👍");
                summary.append(emoji).append(" ").append(reaction.optInt("count", 0));
                if ("👍".equals(emoji) && reaction.optBoolean("reactedByMe", false)) message.likedByMe = true;
            }
            message.reactionsText = summary.toString();
        }
        message.senderUsername = row.optString("senderUsername", "");
        message.createdAt = row.optString("createdAt", "");
        message.readAt = row.isNull("readAt") ? "" : row.optString("readAt", "");
        String senderId = row.optString("senderUserId", "");
        String senderName = row.optString("senderUsername", "");
        message.mine = (!currentUserId().isEmpty() && senderId.equals(currentUserId()))
                || (!currentUsername().isEmpty() && senderName.equalsIgnoreCase(currentUsername()));
        return message;
    }

    private void loadMessages() { request("GET", null, response -> {
        messages.clear();
        JSONArray array = response.optJSONArray("messages");
        if (array != null) for (int i = 0; i < array.length(); i++) {
            JSONObject row = array.optJSONObject(i);
            if (row == null) continue;
            Message message = parseMessage(row);
            if (message != null) messages.add(message);
        }
        hasMoreMessages = response.optBoolean("hasMore", false);
        nextCursor = response.isNull("nextCursor") ? null : response.optString("nextCursor", null);
        listView.adapter.update(true);
    }); }

    private void loadOlderMessages() {
        if (loading || loadingOlder || !hasMoreMessages || nextCursor == null || nextCursor.isEmpty()) return;
        loadingOlder = true;
        listView.adapter.update(true);
        try {
            String cursor = java.net.URLEncoder.encode(nextCursor, "UTF-8");
            request("GET", "/v1/chats/" + chatId + "/messages?before=" + cursor, null, response -> {
                JSONArray array = response.optJSONArray("messages");
                if (array != null) {
                    ArrayList<Message> older = new ArrayList<>();
                    for (int i = 0; i < array.length(); i++) {
                        JSONObject row = array.optJSONObject(i);
                        if (row == null) continue;
                        Message message = parseMessage(row);
                        if (message != null) older.add(message);
                    }
                    messages.addAll(0, older);
                }
                hasMoreMessages = response.optBoolean("hasMore", false);
                nextCursor = response.isNull("nextCursor") ? null : response.optString("nextCursor", null);
                loadingOlder = false;
                listView.adapter.update(true);
            });
        } catch (Exception error) {
            loadingOlder = false;
            listView.adapter.update(true);
        }
    }

    private interface JsonCallback { void done(JSONObject json); }
    private void request(String method, JSONObject payload, JsonCallback callback) {
        request(method, "/v1/chats/" + chatId + "/messages", payload, callback);
    }

    private void request(String method, String path, JSONObject payload, JsonCallback callback) {
        if (loading) return;
        String base = baseUrl(), accessToken = token();
        if (base.isEmpty() || accessToken.isEmpty() || chatId == null || chatId.isEmpty()) {
            showError("Configure the server, sign in, and open a valid chat.");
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
                if (payload != null) {
                    connection.setDoOutput(true);
                    connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    try (java.io.OutputStream out = connection.getOutputStream()) { out.write(payload.toString().getBytes(StandardCharsets.UTF_8)); }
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
                    loadingOlder = false;
                    if (!silentRefresh) showError(finalError);
                } else if (callback != null) {
                    callback.done(finalResult);
                }
                silentRefresh = false;
            });
        });
    }

    private void showMessageActions(Message message) {
        if (message == null || message.id == null || message.id.isEmpty()) return;
        Context context = getParentActivity();
        if (context == null) return;
        java.util.ArrayList<String> actions = new java.util.ArrayList<>();
        actions.add("Reply");
        actions.add(message.likedByMe ? "Remove 👍" : "React 👍");
        actions.add("Forward");
        if (message.mine && (message.deletedAt == null || message.deletedAt.isEmpty())) {
            actions.add("Edit");
            actions.add("Delete");
        } else {
            actions.add("Report");
        }
        new AlertDialog.Builder(context, getResourceProvider())
                .setTitle("Message")
                .setItems(actions.toArray(new String[0]), (dialog, which) -> {
                    String action = actions.get(which);
                    if ("Reply".equals(action)) {
                        replyToMessageId = message.id;
                        showComposer();
                    } else if ("React 👍".equals(action)) {
                        reactToMessage(message.id);
                    } else if ("Remove 👍".equals(action)) {
                        removeReaction(message.id);
                    } else if ("Forward".equals(action)) {
                        showForwardDialog(message.id);
                    } else if ("Edit".equals(action)) {
                        showEditDialog(message);
                    } else if ("Delete".equals(action)) {
                        confirmDelete(message.id);
                    } else if ("Report".equals(action)) {
                        reportMessage(message.id);
                    }
                }).setNegativeButton("Cancel", null).show();
    }

    private void showEditDialog(Message message) {
        Context context = getParentActivity();
        if (context == null) return;
        EditText input = new EditText(context);
        input.setMinLines(2);
        input.setMaxLines(5);
        input.setText(message.body);
        new AlertDialog.Builder(context, getResourceProvider())
                .setTitle("Edit message")
                .setView(input)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Save", (dialog, which) -> {
                    String body = input.getText().toString().trim();
                    if (body.isEmpty() || body.length() > 4000) {
                        showError("A message must contain between 1 and 4000 characters.");
                        return;
                    }
                    JSONObject payload = new JSONObject();
                    try { payload.put("body", body); } catch (Exception ignore) {}
                    request("POST", "/v1/chats/" + chatId + "/messages/" + message.id + "/edit", payload, response -> loadMessages());
                }).show();
    }

    private void confirmDelete(String messageId) {
        Context context = getParentActivity();
        if (context == null) return;
        new AlertDialog.Builder(context, getResourceProvider())
                .setTitle("Delete message?")
                .setMessage("The message will be replaced with a deleted-message notice for both participants.")
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Delete", (dialog, which) ->
                        request("DELETE", "/v1/chats/" + chatId + "/messages/" + messageId, null, response -> loadMessages()))
                .show();
    }

    private void reactToMessage(String messageId) {
        JSONObject payload = new JSONObject();
        try { payload.put("emoji", "👍"); } catch (Exception ignore) {}
        request("POST", "/v1/chats/" + chatId + "/messages/" + messageId + "/reactions", payload, response -> loadMessages());
    }


    private void removeReaction(String messageId) {
        JSONObject payload = new JSONObject();
        try { payload.put("emoji", "👍"); } catch (Exception ignore) {}
        request("POST", "/v1/chats/" + chatId + "/messages/" + messageId + "/reactions/remove",
                payload, response -> loadMessages());
    }

    private void reportMessage(String messageId) {
        Context context = getParentActivity();
        if (context == null) return;
        String[] reasons = new String[] { "spam", "harassment", "impersonation", "other" };
        new AlertDialog.Builder(context, getResourceProvider())
                .setTitle("Report message")
                .setItems(reasons, (dialog, which) -> {
                    JSONObject payload = new JSONObject();
                    try { payload.put("reason", reasons[which]); } catch (Exception ignore) {}
                    request("POST", "/v1/chats/" + chatId + "/messages/" + messageId + "/report", payload,
                            response -> showError("Report submitted."));
                }).setNegativeButton("Cancel", null).show();
    }


    private void showForwardDialog(String messageId) {
        Context context = getParentActivity();
        if (context == null) return;
        EditText input = new EditText(context);
        input.setSingleLine(true);
        input.setHint("Recipient username");
        new AlertDialog.Builder(context, getResourceProvider())
                .setTitle("Forward message")
                .setView(input)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Continue", (dialog, which) -> {
                    String recipient = input.getText().toString().trim();
                    if (!recipient.matches("[A-Za-z0-9_]{3,32}")) {
                        showError("Enter a valid Ghostgram username.");
                        return;
                    }
                    JSONObject createPayload = new JSONObject();
                    try { createPayload.put("username", recipient); } catch (Exception ignore) {}
                    request("POST", "/v1/chats", createPayload, created -> {
                        JSONObject chat = created.optJSONObject("chat");
                        if (chat == null) {
                            showError("Could not open the destination chat.");
                            return;
                        }
                        String targetChatId = chat.optString("id", "");
                        JSONObject forwardPayload = new JSONObject();
                        try { forwardPayload.put("targetChatId", targetChatId); } catch (Exception ignore) {}
                        request("POST", "/v1/chats/" + chatId + "/messages/" + messageId + "/forward",
                                forwardPayload, response -> showError("Message forwarded to @" + recipient + "."));
                    });
                }).show();
    }

    private void toggleReadReceipts() {
        request("GET", "/v1/me/privacy/read-receipts", null, current -> {
            boolean enabled = current.optBoolean("enabled", true);
            JSONObject payload = new JSONObject();
            try { payload.put("enabled", !enabled); } catch (Exception ignore) {}
            request("PUT", "/v1/me/privacy/read-receipts", payload,
                    updated -> showError("Read receipts " + (!enabled ? "enabled." : "disabled.")));
        });
    }

    private void confirmBlock() {
        Context context = getParentActivity();
        if (context == null) return;
        request("GET", "/v1/users/" + username + "/block", null, status -> {
            boolean blocked = status.optBoolean("blocked", false);
            new AlertDialog.Builder(context, getResourceProvider())
                    .setTitle((blocked ? "Unblock @" : "Block @") + username + "?")
                    .setMessage(blocked
                            ? "This will allow messages from this account again."
                            : "This prevents messages from being sent in this conversation.")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton(blocked ? "Unblock" : "Block", (dialog, which) ->
                            request(blocked ? "DELETE" : "POST", "/v1/users/" + username + "/block", null,
                                    response -> showError(blocked ? "User unblocked." : "User blocked.")))
                    .show();
        });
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
