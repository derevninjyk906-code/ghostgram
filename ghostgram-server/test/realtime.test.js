import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import jwt from "jsonwebtoken";
import WebSocket from "ws";
import { attachRealtime } from "../src/realtime.js";

const SECRET = "test-jwt-secret-that-is-at-least-32-chars";
const CHAT_ID = "11111111-1111-4111-8111-111111111111";

function fixture({ delayUserLookup = false, failFirstUserLookup = false } = {}) {
  let shouldFailUserLookup = failFirstUserLookup;
  const pool = {
    query: async (sql, params = []) => {
      if (sql.includes("SELECT id, token_version FROM users")) {
        if (delayUserLookup) await new Promise(resolve => setTimeout(resolve, 40));
        if (shouldFailUserLookup) {
          shouldFailUserLookup = false;
          throw new Error("temporary database failure");
        }
        return { rows: [{ id: params[0], token_version: 0 }] };
      }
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
  const readyMessage = once(socket, "message");
  await once(socket, "open");
  const [ready] = await readyMessage;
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


test("realtime sockets can unsubscribe from a chat and stop receiving its events", async t => {
  const f = fixture();
  const sockets = [];
  t.after(() => {
    for (const socket of sockets) socket.close();
    f.server.close();
  });
  const url = await f.url;
  const first = await connect(url, "user-1");
  const second = await connect(url, "user-2");
  sockets.push(first, second);

  const subscribed = once(second, "message");
  second.send(JSON.stringify({ type: "subscribe", chatId: CHAT_ID }));
  assert.deepEqual(JSON.parse((await subscribed)[0].toString()), {
    type: "subscribed", chatId: CHAT_ID
  });

  const unsubscribed = once(second, "message");
  second.send(JSON.stringify({ type: "unsubscribe", chatId: CHAT_ID }));
  assert.deepEqual(JSON.parse((await unsubscribed)[0].toString()), {
    type: "unsubscribed", chatId: CHAT_ID
  });

  let receivedAfterUnsubscribe = 0;
  const countUnexpectedEvent = () => { receivedAfterUnsubscribe += 1; };
  second.on("message", countUnexpectedEvent);
  f.realtime.publishMessage({
    chatId: CHAT_ID,
    message: { id: "message-after-unsubscribe", senderUserId: "user-1" }
  });
  await new Promise(resolve => setTimeout(resolve, 50));
  second.off("message", countUnexpectedEvent);
  assert.equal(receivedAfterUnsubscribe, 0);
  assert.equal(second.readyState, WebSocket.OPEN);
});


test("concurrent realtime upgrades cannot exceed the per-user connection limit", async t => {
  const f = fixture({ delayUserLookup: true });
  const sockets = [];
  t.after(async () => {
    for (const socket of sockets) {
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.terminate();
    }
    await new Promise(resolve => f.server.close(resolve));
  });

  const url = await f.url;
  const attempts = Array.from({ length: 6 }, () => {
    const socket = new WebSocket(url, {
      headers: { Authorization: "Bearer " + token("same-user") }
    });
    sockets.push(socket);
    return new Promise(resolve => {
      socket.once("open", () => resolve({ accepted: true, socket }));
      socket.once("unexpected-response", (_request, response) => {
        response.resume();
        resolve({ accepted: false, status: response.statusCode, socket });
      });
      socket.once("error", () => {
        if (socket.readyState === WebSocket.CLOSED) resolve({ accepted: false, socket });
      });
    });
  });

  const results = await Promise.all(attempts);
  assert.equal(results.filter(result => result.accepted).length, 5);
  assert.equal(results.filter(result => result.status === 429).length, 1);
});


test("failed WebSocket authentication lookup releases its reserved connection slot", async t => {
  const f = fixture({ failFirstUserLookup: true });
  t.after(async () => {
    await new Promise(resolve => f.server.close(resolve));
  });
  const url = await f.url;
  const failed = new WebSocket(url, {
    headers: { Authorization: "Bearer " + token("same-user") }
  });
  failed.on("error", () => {});
  const [response] = await once(failed, "unexpected-response");
  assert.equal(response.statusCode, 401);
  response.resume();

  const recovered = await connect(url, "same-user");
  recovered.terminate();
});

test("closing a WebSocket releases its slot for a new connection", async t => {
  const f = fixture();
  const sockets = [];
  t.after(async () => {
    for (const socket of sockets) {
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.terminate();
    }
    await new Promise(resolve => f.server.close(resolve));
  });
  const url = await f.url;
  for (let index = 0; index < 5; index++) {
    sockets.push(await connect(url, "same-user"));
  }

  const firstClosed = once(sockets[0], "close");
  sockets[0].close();
  await firstClosed;

  const replacement = await connect(url, "same-user");
  sockets.push(replacement);
  assert.equal(replacement.readyState, WebSocket.OPEN);
});
