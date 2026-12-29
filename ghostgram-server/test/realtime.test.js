import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import jwt from "jsonwebtoken";
import WebSocket from "ws";
import { attachRealtime } from "../src/realtime.js";

const SECRET = "test-jwt-secret-that-is-at-least-32-chars";
const CHAT_ID = "11111111-1111-4111-8111-111111111111";

function fixture() {
  const pool = {
    query: async (sql, params = []) => {
      if (sql.includes("SELECT id FROM users")) return { rows: [{ id: params[0] }] };
      if (sql.includes("SELECT id FROM conversations")) {
        return { rows: params[1] === "user-1" || params[1] === "user-2" ? [{ id: CHAT_ID }] : [] };
      }
      if (sql.includes("SELECT user_low, user_high FROM conversations")) {
        return { rows: [{ user_low: "user-1", user_high: "user-2" }] };
      }
      if (sql.includes("UPDATE messages SET delivered_at")) return { rows: [], rowCount: 1 };
      throw new Error("Unexpected query: " + sql);
    }
  };
  const server = createServer();
  const realtime = attachRealtime(server, { pool, jwtSecret: SECRET });
  server.listen(0, "127.0.0.1");
  const url = once(server, "listening").then(() => `ws://127.0.0.1:${server.address().port}/v1/ws`);
  return { server, realtime, url };
}

function token(userId) {
  return jwt.sign({ sub: userId }, SECRET, { expiresIn: "5m", issuer: "ghostgram" });
}

async function connect(url, userId) {
  const socket = new WebSocket(url, { headers: { Authorization: "Bearer " + token(userId) } });
  await once(socket, "open");
  const [ready] = await once(socket, "message");
  assert.deepEqual(JSON.parse(ready.toString()), { type: "ready" });
  return socket;
}

test("realtime chat events require a valid authenticated WebSocket", async t => {
  const f = fixture();
  t.after(() => f.server.close());
  const socket = new WebSocket(await f.url);
  await once(socket, "error");
  assert.equal(socket.readyState, WebSocket.CLOSED);
});

test("realtime publishes message notifications only to subscribed chat members", async t => {
  const f = fixture();
  const sockets = [];
  t.after(() => {
    for (const socket of sockets) socket.close();
    f.server.close();
  });
  const url = await f.url;
  const first = await connect(url, "user-1");
  const second = await connect(url, "user-2");
  const third = await connect(url, "user-2");
  sockets.push(first, second, third);

  for (const socket of [first, second]) {
    const subscribed = once(socket, "message");
    socket.send(JSON.stringify({ type: "subscribe", chatId: CHAT_ID }));
    const [raw] = await subscribed;
    assert.deepEqual(JSON.parse(raw.toString()), { type: "subscribed", chatId: CHAT_ID });
  }

  f.realtime.publishMessage({
    chatId: CHAT_ID,
    message: { id: "message-1", senderUserId: "user-1", createdAt: "2026-12-13T10:00:00.000Z" }
  });
  const [raw] = await once(second, "message");
  assert.deepEqual(JSON.parse(raw.toString()), {
    type: "new_message",
    chatId: CHAT_ID,
    messageId: "message-1",
    senderUserId: "user-1",
    createdAt: "2026-12-13T10:00:00.000Z"
  });
  assert.equal(third.readyState, WebSocket.OPEN);
});


test("logout revokes already-open realtime sockets for that user", async t => {
  const f = fixture();
  const sockets = [];
  t.after(async () => {
    for (const socket of sockets) {
      if (socket.readyState === WebSocket.OPEN) socket.close();
    }
    await f.realtime.close();
    await new Promise(resolve => f.server.close(resolve));
  });
  const socket = await connect(await f.url, "user-1");
  sockets.push(socket);

  const closed = once(socket, "close");
  f.realtime.revokeUserSessions("user-1");
  const [code, reason] = await closed;
  assert.equal(code, 1008);
  assert.equal(reason.toString(), "Session revoked");
});
