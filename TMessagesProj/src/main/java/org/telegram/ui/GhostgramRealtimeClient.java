package org.telegram.ui;

import android.os.Handler;
import android.os.Looper;

import com.neovisionaries.ws.client.WebSocket;
import com.neovisionaries.ws.client.WebSocketAdapter;
import com.neovisionaries.ws.client.WebSocketException;
import com.neovisionaries.ws.client.WebSocketFactory;

import org.json.JSONObject;

import java.util.Set;

final class GhostgramRealtimeClient {
    interface Listener {
        void onNewMessage(String chatId);
    }

    private final String url;
    private final String token;
    private final Set<String> chatIds;
    private final Listener listener;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private volatile boolean closed;
    private WebSocket socket;
    private long reconnectDelayMs = 1000;

    GhostgramRealtimeClient(String baseUrl, String token, Set<String> chatIds, Listener listener) {
        String normalized = baseUrl == null ? "" : baseUrl.trim().replaceAll("/+$", "");
        this.url = normalized.replaceFirst("^https://", "wss://").replaceFirst("^http://", "ws://") + "/v1/ws";
        this.token = token;
        this.chatIds = chatIds;
        this.listener = listener;
    }

    void start() {
        closed = false;
        connect();
    }

    private synchronized void connect() {
        if (closed || token == null || token.isEmpty() || chatIds.isEmpty()) return;
        try {
            WebSocket next = new WebSocketFactory()
                    .createSocket(url, 10000)
                    .addHeader("Authorization", "Bearer " + token)
                    .addListener(new WebSocketAdapter() {
                        @Override
                        public void onConnected(WebSocket ws, java.util.Map<String, java.util.List<String>> headers) {
                            handler.removeCallbacks(reconnectRunnable);
                            reconnectDelayMs = 1000;
                            for (String chatId : chatIds) {
                                try {
                                    JSONObject subscribe = new JSONObject();
                                    subscribe.put("type", "subscribe");
                                    subscribe.put("chatId", chatId);
                                    ws.sendText(subscribe.toString());
                                } catch (Exception ignore) {
                                }
                            }
                        }

                        @Override
                        public void onTextMessage(WebSocket ws, String text) {
                            try {
                                JSONObject event = new JSONObject(text);
                                if ("new_message".equals(event.optString("type")) || "message_updated".equals(event.optString("type"))) {
                                    String chatId = event.optString("chatId", "");
                                    if (chatIds.contains(chatId) && listener != null) {
                                        handler.post(() -> listener.onNewMessage(chatId));
                                    }
                                }
                            } catch (Exception ignore) {
                            }
                        }

                        @Override
                        public void onDisconnected(WebSocket ws, com.neovisionaries.ws.client.WebSocketFrame serverCloseFrame,
                                                   com.neovisionaries.ws.client.WebSocketFrame clientCloseFrame, boolean closedByServer) {
                            scheduleReconnect();
                        }

                        @Override
                        public void onError(WebSocket ws, WebSocketException cause) {
                            scheduleReconnect();
                        }
                    });
            socket = next;
            next.connectAsynchronously();
        } catch (Exception error) {
            scheduleReconnect();
        }
    }

    private void scheduleReconnect() {
        if (!closed) {
            handler.removeCallbacks(reconnectRunnable);
            handler.postDelayed(reconnectRunnable, reconnectDelayMs);
            reconnectDelayMs = Math.min(reconnectDelayMs * 2, 30000);
        }
    }

    private final Runnable reconnectRunnable = this::connect;

    void close() {
        closed = true;
        handler.removeCallbacks(reconnectRunnable);
        WebSocket current = socket;
        socket = null;
        if (current != null) current.disconnect();
    }
}
