import jwt from "jsonwebtoken";
import { WebSocket, WebSocketServer } from "ws";

const CHAT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function rejectUpgrade(socket, status = 401, message = "Unauthorized") {
  socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

export function attachRealtime(server, { pool, jwtSecret }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
  const clientsByUser = new Map();
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30000);
  heartbeat.unref?.();

  server.on("upgrade", async (request, socket, head) => {
    let pathname;
    try {
      pathname = new URL(request.url, "http://localhost").pathname;
    } catch {
      return rejectUpgrade(socket, 400, "Bad Request");
    }
    if (pathname !== "/v1/ws") return rejectUpgrade(socket, 404, "Not Found");

    try {
      const authorization = request.headers.authorization ?? "";
      const match = authorization.match(/^Bearer (.+)$/i);
      if (!match) return rejectUpgrade(socket);
      const payload = jwt.verify(match[1], jwtSecret, { issuer: "ghostgram" });
      const result = await pool.query("SELECT id FROM users WHERE id = $1", [payload.sub]);
      const userId = result.rows[0]?.id;
      if (!userId) return rejectUpgrade(socket);

      wss.handleUpgrade(request, socket, head, ws => {
        ws.userId = userId;
        ws.isAlive = true;
        ws.on("pong", () => { ws.isAlive = true; });
        ws.subscriptions = new Set();
        let userSockets = clientsByUser.get(userId);
        if (!userSockets) {
          userSockets = new Set();
          clientsByUser.set(userId, userSockets);
        }
        userSockets.add(ws);
        ws.send(JSON.stringify({ type: "ready" }));

        ws.on("message", async raw => {
          let event;
          try {
            event = JSON.parse(raw.toString());
          } catch {
            ws.close(1007, "Invalid JSON");
            return;
          }
          if (event?.type !== "subscribe" || typeof event.chatId !== "string" ||
              !CHAT_ID_PATTERN.test(event.chatId)) {
            ws.send(JSON.stringify({ type: "error", error: "invalid_event" }));
            return;
          }
          if (ws.subscriptions.size >= 100 && !ws.subscriptions.has(event.chatId)) {
            ws.send(JSON.stringify({ type: "error", error: "subscription_limit" }));
            return;
          }
          try {
            const membership = await pool.query(
              "SELECT id FROM conversations WHERE id = $1 AND (user_low = $2 OR user_high = $2)",
              [event.chatId, userId]
            );
            if (!membership.rows[0]) {
              ws.send(JSON.stringify({ type: "error", error: "chat_not_found", chatId: event.chatId }));
              return;
            }
            ws.subscriptions.add(event.chatId);
            ws.send(JSON.stringify({ type: "subscribed", chatId: event.chatId }));
          } catch {
            ws.send(JSON.stringify({ type: "error", error: "subscription_failed", chatId: event.chatId }));
          }
        });

        ws.on("close", () => {
          const sockets = clientsByUser.get(userId);
          if (!sockets) return;
          sockets.delete(ws);
          if (sockets.size === 0) clientsByUser.delete(userId);
        });
        ws.on("error", () => {});
      });
    } catch {
      rejectUpgrade(socket);
    }
  });

  function publishMessage({ chatId, message, eventType = "new_message" }) {
    if (!CHAT_ID_PATTERN.test(chatId) || !message?.id) return;
    void pool.query(
      "SELECT user_low, user_high FROM conversations WHERE id = $1",
      [chatId]
    ).then(result => {
      const conversation = result.rows[0];
      if (!conversation) return;
      const event = JSON.stringify({
        type: eventType === "message_updated" ? "message_updated" : "new_message",
        chatId,
        messageId: message.id,
        senderUserId: message.senderUserId ?? null,
        createdAt: message.createdAt ?? null
      });
      let deliveredToRecipient = false;
      for (const userId of [conversation.user_low, conversation.user_high]) {
        const sockets = clientsByUser.get(userId);
        if (!sockets) continue;
        for (const ws of sockets) {
          if (ws.readyState === WebSocket.OPEN && ws.subscriptions.has(chatId)) {
            ws.send(event);
            if (userId !== message.senderUserId) deliveredToRecipient = true;
          }
        }
      }
      if (deliveredToRecipient && eventType === "new_message") {
        void pool.query("UPDATE messages SET delivered_at = COALESCE(delivered_at, NOW()) WHERE id = $1", [message.id])
          .then(() => {
            const senderSockets = clientsByUser.get(message.senderUserId);
            if (senderSockets) {
              const receipt = JSON.stringify({ type: "message_updated", chatId, messageId: message.id });
              for (const ws of senderSockets) {
                if (ws.readyState === WebSocket.OPEN && ws.subscriptions.has(chatId)) ws.send(receipt);
              }
            }
          });
      }
    }).catch(error => console.error("Ghostgram realtime lookup failed", error));
  }

  return {
    publishMessage,
    close() {
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.close(1001, "Server shutting down");
      wss.close();
    }
  };
}
