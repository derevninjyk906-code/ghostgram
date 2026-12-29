import jwt from "jsonwebtoken";
import { WebSocket, WebSocketServer } from "ws";

const CHAT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_CONNECTIONS_PER_USER = 5;
const MAX_SUBSCRIPTIONS_PER_SOCKET = 100;
const MAX_BUFFERED_BYTES = 1024 * 1024;

function rejectUpgrade(socket, status = 401, message = "Unauthorized") {
  if (socket.destroyed) return;
  try {
    socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
  } finally {
    socket.destroy();
  }
}

function safeSend(ws, value) {
  if (ws.readyState !== WebSocket.OPEN) return false;
  if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
    ws.close(1013, "Client is too slow");
    return false;
  }
  try {
    ws.send(typeof value === "string" ? value : JSON.stringify(value), error => {
      if (error) console.warn("Ghostgram WebSocket send failed", error.code ?? error.name ?? "unknown_error");
    });
    return true;
  } catch (error) {
    console.warn("Ghostgram WebSocket send threw", error.code ?? error.name ?? "unknown_error");
    return false;
  }
}

export function attachRealtime(server, { pool, jwtSecret }) {
  if (!jwtSecret || jwtSecret.length < 32) throw new Error("Realtime requires a valid JWT_SECRET");

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 4096,
    perMessageDeflate: false,
    clientTracking: true
  });
  const clientsByUser = new Map();
  // Include upgrades that are still checking their session in the per-user limit.
  // This reservation is made synchronously before the first database await.
  const pendingConnectionsByUser = new Map();
  let stopped = false;

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try { ws.ping(); } catch { ws.terminate(); }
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
    if (stopped || socket.destroyed) return rejectUpgrade(socket, 503, "Service Unavailable");

    let releaseReservation = () => {};
    try {
      const authorization = request.headers.authorization ?? "";
      const match = authorization.match(/^Bearer (.+)$/i);
      if (!match) return rejectUpgrade(socket);
      const payload = jwt.verify(match[1], jwtSecret, { issuer: "ghostgram" });
      const reservationUserId = payload.sub;
      if ((typeof reservationUserId !== "string" && typeof reservationUserId !== "number") ||
          String(reservationUserId).length === 0) {
        return rejectUpgrade(socket);
      }

      // Reserve a slot before awaiting PostgreSQL. Without this, concurrent upgrades
      // can all observe the same socket count and exceed the configured maximum.
      const pending = pendingConnectionsByUser.get(reservationUserId) ?? 0;
      const active = clientsByUser.get(reservationUserId)?.size ?? 0;
      if (active + pending >= MAX_CONNECTIONS_PER_USER) {
        return rejectUpgrade(socket, 429, "Too Many Connections");
      }
      pendingConnectionsByUser.set(reservationUserId, pending + 1);
      let reservationHeld = true;
      releaseReservation = () => {
        if (!reservationHeld) return;
        reservationHeld = false;
        const remaining = (pendingConnectionsByUser.get(reservationUserId) ?? 1) - 1;
        if (remaining > 0) pendingConnectionsByUser.set(reservationUserId, remaining);
        else pendingConnectionsByUser.delete(reservationUserId);
      };

      const result = await pool.query("SELECT id, token_version FROM users WHERE id = $1", [reservationUserId]);
      const userId = result.rows[0]?.id;
      const tokenVersion = Number(result.rows[0]?.token_version ?? 0);
      if (!userId || userId !== reservationUserId ||
          Number(payload.ver ?? 0) !== tokenVersion || socket.destroyed || stopped) {
        releaseReservation();
        return rejectUpgrade(socket);
      }

      wss.handleUpgrade(request, socket, head, ws => {
        try {
          if (stopped) {
            ws.close(1001, "Server shutting down");
            return;
          }
          ws.userId = userId;
          ws.isAlive = true;
          ws.subscriptions = new Set();
          ws.messageWindowStarted = Date.now();
          ws.messageCount = 0;
          ws.on("pong", () => { ws.isAlive = true; });

          let userSockets = clientsByUser.get(userId);
          if (!userSockets) {
            userSockets = new Set();
            clientsByUser.set(userId, userSockets);
          }
          userSockets.add(ws);
          safeSend(ws, { type: "ready" });

          ws.on("message", async raw => {
            const now = Date.now();
            if (now - ws.messageWindowStarted >= 60000) {
              ws.messageWindowStarted = now;
              ws.messageCount = 0;
            }
            ws.messageCount += 1;
            if (ws.messageCount > 120) {
              ws.close(1008, "Message rate limit exceeded");
              return;
            }

            let event;
            try {
              event = JSON.parse(raw.toString());
            } catch {
              ws.close(1007, "Invalid JSON");
              return;
            }
            if ((event?.type !== "subscribe" && event?.type !== "unsubscribe") ||
                typeof event.chatId !== "string" || !CHAT_ID_PATTERN.test(event.chatId)) {
              safeSend(ws, { type: "error", error: "invalid_event" });
              return;
            }
            if (event.type === "unsubscribe") {
              ws.subscriptions.delete(event.chatId);
              safeSend(ws, { type: "unsubscribed", chatId: event.chatId });
              return;
            }
            if (ws.subscriptions.size >= MAX_SUBSCRIPTIONS_PER_SOCKET && !ws.subscriptions.has(event.chatId)) {
              safeSend(ws, { type: "error", error: "subscription_limit" });
              return;
            }
            try {
              const membership = await pool.query(
                "SELECT id FROM conversations WHERE id = $1 AND (user_low = $2 OR user_high = $2)",
                [event.chatId, userId]
              );
              if (ws.readyState !== WebSocket.OPEN) return;
              if (!membership.rows[0]) {
                safeSend(ws, { type: "error", error: "chat_not_found", chatId: event.chatId });
                return;
              }
              ws.subscriptions.add(event.chatId);
              safeSend(ws, { type: "subscribed", chatId: event.chatId });
            } catch (error) {
              console.error("Ghostgram WebSocket subscription query failed", error.code ?? error.name ?? "unknown_error");
              safeSend(ws, { type: "error", error: "subscription_failed", chatId: event.chatId });
            }
          });

          ws.on("close", () => {
            const sockets = clientsByUser.get(userId);
            if (!sockets) return;
            sockets.delete(ws);
            if (sockets.size === 0) clientsByUser.delete(userId);
          });
          ws.on("error", error => {
            console.warn("Ghostgram WebSocket client error", error.code ?? error.name ?? "unknown_error");
          });

        } finally {
          // The active socket is now counted, or the upgrade was rejected during shutdown.
          releaseReservation();
        }
      });
    } catch (error) {
      releaseReservation();
      if (!socket.destroyed) {
        console.warn("Ghostgram WebSocket upgrade rejected", error.code ?? error.name ?? "unknown_error");
        rejectUpgrade(socket);
      }
    }
  });

  function publishMessage({ chatId, message, eventType = "new_message" }) {
    if (stopped || !CHAT_ID_PATTERN.test(chatId) || !message?.id) return;
    void pool.query(
      "SELECT user_low, user_high FROM conversations WHERE id = $1",
      [chatId]
    ).then(result => {
      const conversation = result.rows[0];
      if (!conversation || stopped) return;
      const event = {
        type: eventType === "message_updated" ? "message_updated" : "new_message",
        chatId,
        messageId: message.id,
        senderUserId: message.senderUserId ?? null,
        createdAt: message.createdAt ?? null
      };
      let deliveredToRecipient = false;
      for (const userId of [conversation.user_low, conversation.user_high]) {
        const sockets = clientsByUser.get(userId);
        if (!sockets) continue;
        for (const ws of sockets) {
          if (ws.subscriptions.has(chatId) && safeSend(ws, event) && userId !== message.senderUserId) {
            deliveredToRecipient = true;
          }
        }
      }
      if (deliveredToRecipient && eventType === "new_message") {
        void pool.query(
          "UPDATE messages SET delivered_at = COALESCE(delivered_at, NOW()) WHERE id = $1",
          [message.id]
        ).then(() => {
          const senderSockets = clientsByUser.get(message.senderUserId);
          if (!senderSockets) return;
          const receipt = { type: "message_updated", chatId, messageId: message.id };
          for (const ws of senderSockets) {
            if (ws.subscriptions.has(chatId)) safeSend(ws, receipt);
          }
        }).catch(error => console.error("Ghostgram delivery receipt update failed", error.code ?? error.name ?? "unknown_error"));
      }
    }).catch(error => console.error("Ghostgram realtime lookup failed", error.code ?? error.name ?? "unknown_error"));
  }

  function revokeUser(userId) {
    const sockets = clientsByUser.get(userId);
    if (!sockets) return;
    clientsByUser.delete(userId);
    for (const ws of sockets) {
      try { ws.close(1008, "Account deleted"); } catch { ws.terminate(); }
    }
  }

  function terminate() {
    if (stopped) return;
    stopped = true;
    clearInterval(heartbeat);
    for (const ws of wss.clients) ws.terminate();
    try { wss.close(); } catch {}
  }

  function close() {
    if (stopped) return Promise.resolve();
    stopped = true;
    clearInterval(heartbeat);
    return new Promise(resolve => {
      let finished = false;
      let forceTimer;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(forceTimer);
        resolve();
      };
      forceTimer = setTimeout(() => {
        for (const ws of wss.clients) ws.terminate();
        finish();
      }, 2500);
      forceTimer.unref?.();
      try { wss.close(finish); } catch { finish(); }
      for (const ws of wss.clients) {
        try { ws.close(1001, "Server shutting down"); } catch { ws.terminate(); }
      }
      if (wss.clients.size === 0) finish();
    });
  }

  return { publishMessage, close, terminate, revokeUser };
}
