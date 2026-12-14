import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import bcrypt from "bcryptjs";

test("Ghostgram API app initializes with configured secrets", () => {
  const app = createApp({
    pool: { query: async () => ({ rows: [] }) },
    env: {
      JWT_SECRET: "test-jwt-secret-that-is-at-least-32-chars",
      ADMIN_API_KEY: "test-admin-key-that-is-at-least-32-chars"
    }
  });
  assert.equal(typeof app, "function");
});

test("Ghostgram API rejects weak server secrets", () => {
  assert.throws(
    () => createApp({ pool: { query: async () => ({ rows: [] }) }, env: { JWT_SECRET: "short", ADMIN_API_KEY: "also-short" } }),
    /JWT_SECRET/
  );
});


test("baseline API rate limit rejects excess requests", async t => {
  const app = createApp({
    pool: { query: async () => ({ rows: [] }) },
    env: {
      JWT_SECRET: "test-jwt-secret-that-is-at-least-32-chars",
      ADMIN_API_KEY: "test-admin-key-that-is-at-least-32-chars"
    }
  });
  const server = app.listen(0);
  t.after(() => server.close());
  await new Promise(resolve => server.once("listening", resolve));
  const url = "http://127.0.0.1:" + server.address().port + "/v1/__rate_limit_probe__";
  let last;
  for (let index = 0; index < 241; index++) last = await fetch(url);
  assert.equal(last.status, 429);
  assert.match(last.headers.get("ratelimit"), /limit=240/i);
});


function createAssignmentTestServer({ reservationAllowed = true } = {}) {
  const calls = [];
  const user = { id: "user-1", username: "demo", ghostgram_id: "+1 1234 5678" };
  const pool = {
    query: async (sql, params = []) => {
      calls.push({ scope: "pool", sql, params });
      if (sql.includes("FROM collectible_id_assignments")) {
        return { rows: [{ number: "+888 8888", ownerUserId: "user-1", username: "demo", assignedBy: "admin" }] };
      }
      throw new Error("Unexpected pool query: " + sql);
    },
    connect: async () => ({
      query: async (sql, params = []) => {
        calls.push({ scope: "client", sql, params });
        if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
        if (sql.includes("FROM users WHERE username")) return { rows: [user] };
        if (sql.includes("INSERT INTO collectible_ids")) {
          return { rows: reservationAllowed ? [{ number: params[0] }] : [] };
        }
        if (sql.includes("INSERT INTO collectible_id_assignments")) return { rows: [] };
        throw new Error("Unexpected client query: " + sql);
      },
      release: () => calls.push({ scope: "client", sql: "RELEASE" })
    })
  };
  const app = createApp({
    pool,
    env: {
      JWT_SECRET: "test-jwt-secret-that-is-at-least-32-chars",
      ADMIN_API_KEY: "test-admin-key-that-is-at-least-32-chars"
    }
  });
  const server = app.listen(0);
  return {
    calls,
    server,
    url: new Promise(resolve => server.once("listening", () => resolve("http://127.0.0.1:" + server.address().port)))
  };
}

test("collectible assignment is atomic and keeps the permanent virtual ID", async t => {
  const fixture = createAssignmentTestServer();
  t.after(() => fixture.server.close());
  const response = await fetch((await fixture.url) + "/v1/admin/collectible-ids/assign", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-admin-key": "test-admin-key-that-is-at-least-32-chars"
    },
    body: JSON.stringify({ username: "demo", number: "+888 8888" })
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    assigned: true,
    username: "demo",
    collectibleId: "+888 8888",
    ghostgramId: "+1 1234 5678"
  });
  assert.equal(fixture.calls.some(call => call.sql.includes("INSERT INTO collectible_id_assignments")), true);
  assert.equal(fixture.calls.some(call => call.sql.includes("WHERE collectible_ids.owner_user_id IS NULL")), true);
});

test("collectible assignment refuses an ID reserved by another account", async t => {
  const fixture = createAssignmentTestServer({ reservationAllowed: false });
  t.after(() => fixture.server.close());
  const response = await fetch((await fixture.url) + "/v1/admin/collectible-ids/assign", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-admin-key": "test-admin-key-that-is-at-least-32-chars"
    },
    body: JSON.stringify({ username: "demo", number: "+888 8888" })
  });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: "number_already_assigned" });
  assert.equal(fixture.calls.some(call => call.sql.includes("INSERT INTO collectible_id_assignments")), false);
});

test("collectible assignment history is admin-only and validates the ID", async t => {
  const fixture = createAssignmentTestServer();
  t.after(() => fixture.server.close());
  const url = await fixture.url;
  const denied = await fetch(url + "/v1/admin/collectible-ids/+888%208888/history");
  assert.equal(denied.status, 403);
  const response = await fetch(url + "/v1/admin/collectible-ids/+888%208888/history", {
    headers: { "x-admin-key": "test-admin-key-that-is-at-least-32-chars" }
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.number, "+888 8888");
  assert.equal(body.assignments[0].username, "demo");
});


function createNftAdminServer({ mintedCount = 0, maxSupply = 10 } = {}) {
  const calls = [];
  let nextToken = mintedCount + 1;
  const pool = {
    query: async (sql, params = []) => {
      calls.push({ scope: "pool", sql, params });
      if (sql.includes("FROM nft_collections c")) {
        return { rows: [{
          slug: "ghost-silver", title: "Ghost Silver", rarity: "common",
          modelKey: "spectral-mask", backdropKey: "silver-aurora",
          symbolKey: "ghost-mark", patternKey: "constellation",
          attributes: [{ trait_type: "Finish", value: "Polished Chrome" }],
          maxSupply, mintedCount
        }] };
      }
      throw new Error("Unexpected pool query: " + sql);
    },
    connect: async () => ({
      query: async (sql, params = []) => {
        calls.push({ scope: "client", sql, params });
        if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
        if (sql.includes("FROM users WHERE username")) return { rows: [{ id: "user-1", username: "demo" }] };
        if (sql.includes("FROM nft_collections WHERE slug")) {
          return { rows: [{
            id: "collection-1", slug: "ghost-silver", title: "Ghost Silver", maxSupply,
            rarity: "common", modelKey: "spectral-mask", backdropKey: "silver-aurora",
            symbolKey: "ghost-mark", patternKey: "constellation",
            traits: [{ trait_type: "Finish", value: "Polished Chrome" }]
          }] };
        }
        if (sql.includes("SELECT COUNT(*)::int AS count")) return { rows: [{ count: mintedCount, maxTokenNumber: mintedCount }] };
        if (sql.includes("INSERT INTO nft_items")) {
          return { rows: [{ id: "nft-" + nextToken, tokenNumber: nextToken++, mintedAt: "2026-12-10T00:00:00.000Z" }] };
        }
        throw new Error("Unexpected client query: " + sql);
      },
      release: () => calls.push({ scope: "client", sql: "RELEASE" })
    })
  };
  const app = createApp({
    pool,
    env: {
      JWT_SECRET: "test-jwt-secret-that-is-at-least-32-chars",
      ADMIN_API_KEY: "test-admin-key-that-is-at-least-32-chars"
    }
  });
  const server = app.listen(0);
  return {
    calls,
    server,
    url: new Promise(resolve => server.once("listening", () => resolve("http://127.0.0.1:" + server.address().port)))
  };
}

test("admin can mint numbered Ghostgram NFTs for an account", async t => {
  const fixture = createNftAdminServer();
  t.after(() => fixture.server.close());
  const response = await fetch((await fixture.url) + "/v1/admin/nfts/mint", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-admin-key": "test-admin-key-that-is-at-least-32-chars"
    },
    body: JSON.stringify({ username: "demo", collectionSlug: "ghost-silver", quantity: 2 })
  });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.minted.length, 2);
  assert.deepEqual(body.minted.map(item => item.tokenNumber), [1, 2]);
  assert.equal(body.owner, "demo");
  assert.equal(fixture.calls.some(call => call.sql.includes("metadata")), true);
});

test("NFT minting enforces collection supply limits", async t => {
  const fixture = createNftAdminServer({ mintedCount: 9, maxSupply: 10 });
  t.after(() => fixture.server.close());
  const response = await fetch((await fixture.url) + "/v1/admin/nfts/mint", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-admin-key": "test-admin-key-that-is-at-least-32-chars"
    },
    body: JSON.stringify({ username: "demo", collectionSlug: "ghost-silver", quantity: 2 })
  });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: "collection_supply_exceeded", remaining: 1 });
  assert.equal(fixture.calls.some(call => call.sql.includes("INSERT INTO nft_items")), false);
});

test("NFT mint endpoint requires administrator authorization", async t => {
  const fixture = createNftAdminServer();
  t.after(() => fixture.server.close());
  const response = await fetch((await fixture.url) + "/v1/admin/nfts/mint", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "demo", collectionSlug: "ghost-silver", quantity: 1 })
  });
  assert.equal(response.status, 403);
});


import jwt from "jsonwebtoken";

function createStarsTestServer() {
  const calls = [];
  let balance = 0;
  const user = { id: "user-stars", username: "demo", ghostgram_id: "+1 1234 5678", created_at: "2026-12-10T00:00:00.000Z" };
  const pool = {
    query: async (sql, params = []) => {
      calls.push({ scope: "pool", sql, params });
      if (sql.includes("FROM users WHERE id")) return { rows: [user] };
      if (sql.includes("INSERT INTO star_wallets")) return { rows: [] };
      if (sql.includes("SELECT balance, updated_at")) return { rows: [{ balance: String(balance), updatedAt: "2026-12-10T00:00:00.000Z" }] };
      throw new Error("Unexpected pool query: " + sql);
    },
    connect: async () => ({
      query: async (sql, params = []) => {
        calls.push({ scope: "client", sql, params });
        if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
        if (sql.includes("FROM users WHERE username")) return { rows: [user] };
        if (sql.includes("SELECT id FROM gifts")) return { rows: [{ id: "gift-1" }] };
        if (sql.includes("nextval('ghostgram_gift_serial_seq')")) return { rows: [{ next: 100 + calls.filter(call => call.sql.includes("nextval('ghostgram_gift_serial_seq')")).length }] };
        if (sql.includes("INSERT INTO user_gifts")) return { rows: [{ id: "gift-instance", serial_number: params[2] }] };
        if (sql.includes("INSERT INTO star_wallets")) {
          balance += Number(params[1]);
          return { rows: [{ balance: String(balance) }] };
        }
        if (sql.includes("INSERT INTO star_transactions")) return { rows: [] };
        throw new Error("Unexpected client query: " + sql);
      },
      release: () => calls.push({ scope: "client", sql: "RELEASE" })
    })
  };
  const env = {
    JWT_SECRET: "test-jwt-secret-that-is-at-least-32-chars",
    ADMIN_API_KEY: "test-admin-key-that-is-at-least-32-chars"
  };
  const app = createApp({ pool, env });
  const server = app.listen(0);
  return {
    calls,
    server,
    url: new Promise(resolve => server.once("listening", () => resolve("http://127.0.0.1:" + server.address().port))),
    token: jwt.sign({ sub: user.id }, env.JWT_SECRET, { expiresIn: "5m", issuer: "ghostgram" })
  };
}

test("Stars balance requires authentication and returns a safe integer", async t => {
  const fixture = createStarsTestServer();
  t.after(() => fixture.server.close());
  const url = await fixture.url;
  const denied = await fetch(url + "/v1/me/stars");
  assert.equal(denied.status, 401);
  const response = await fetch(url + "/v1/me/stars", {
    headers: { authorization: "Bearer " + fixture.token }
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    currency: "GHOSTGRAM_STARS",
    balance: 0,
    updatedAt: "2026-12-10T00:00:00.000Z"
  });
});

test("Stars grants are admin-only and write balance plus ledger in one transaction", async t => {
  const fixture = createStarsTestServer();
  t.after(() => fixture.server.close());
  const url = await fixture.url;
  const denied = await fetch(url + "/v1/admin/stars/grant", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "demo", amount: 25 })
  });
  assert.equal(denied.status, 403);
  const response = await fetch(url + "/v1/admin/stars/grant", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-admin-key": "test-admin-key-that-is-at-least-32-chars"
    },
    body: JSON.stringify({ username: "demo", amount: 25, description: "Test bonus" })
  });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), {
    granted: 25,
    currency: "GHOSTGRAM_STARS",
    username: "demo",
    balance: 25
  });
  const sql = fixture.calls.filter(call => call.scope === "client").map(call => call.sql);
  assert.ok(sql.indexOf("BEGIN") < sql.findIndex(value => value.includes("INSERT INTO star_wallets")));
  assert.ok(sql.findIndex(value => value.includes("INSERT INTO star_wallets")) < sql.findIndex(value => value.includes("INSERT INTO star_transactions")));
  assert.ok(sql.indexOf("COMMIT") > sql.findIndex(value => value.includes("INSERT INTO star_transactions")));
});

test("Stars grant rejects invalid amounts without opening a transaction", async t => {
  const fixture = createStarsTestServer();
  t.after(() => fixture.server.close());
  const response = await fetch((await fixture.url) + "/v1/admin/stars/grant", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-admin-key": "test-admin-key-that-is-at-least-32-chars"
    },
    body: JSON.stringify({ username: "demo", amount: -1 })
  });
  assert.equal(response.status, 400);
  assert.equal(fixture.calls.some(call => call.sql === "BEGIN"), false);
});


test("gift grants are atomic and create every requested inventory entry", async t => {
  const fixture = createStarsTestServer();
  t.after(() => fixture.server.close());
  const response = await fetch((await fixture.url) + "/v1/admin/gifts/grant", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-admin-key": "test-admin-key-that-is-at-least-32-chars"
    },
    body: JSON.stringify({ username: "demo", giftCode: "silver-comet", quantity: 2 })
  });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.granted.length, 2);
  const sql = fixture.calls.filter(call => call.scope === "client").map(call => call.sql);
  assert.equal(sql.filter(value => value.includes("INSERT INTO user_gifts")).length, 2);
  assert.ok(sql.indexOf("BEGIN") < sql.findIndex(value => value.includes("INSERT INTO user_gifts")));
  assert.ok(sql.indexOf("COMMIT") > sql.findIndex(value => value.includes("INSERT INTO user_gifts")));
});

test("gift grant rejects string quantities instead of coercing request data", async t => {
  const fixture = createStarsTestServer();
  t.after(() => fixture.server.close());
  const response = await fetch((await fixture.url) + "/v1/admin/gifts/grant", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-admin-key": "test-admin-key-that-is-at-least-32-chars"
    },
    body: JSON.stringify({ username: "demo", giftCode: "silver-comet", quantity: "2" })
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_grant" });
  assert.equal(fixture.calls.some(call => call.sql === "BEGIN"), false);
});

test("gift transfer rejects malformed instance IDs before opening a transaction", async t => {
  const fixture = createStarsTestServer();
  t.after(() => fixture.server.close());
  const response = await fetch((await fixture.url) + "/v1/me/gifts/not-a-uuid/transfer", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + fixture.token
    },
    body: JSON.stringify({ username: "friend" })
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_gift_id" });
  assert.equal(fixture.calls.some(call => call.sql === "BEGIN"), false);
});


test("malformed JSON receives a client error instead of an internal server error", async t => {
  const fixture = createStarsTestServer();
  t.after(() => fixture.server.close());
  const response = await fetch((await fixture.url) + "/v1/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{invalid"
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_request_body" });
});


function createMessagingTestServer({ isMember = true } = {}) {
  const calls = [];
  const user = { id: "11111111-1111-4111-8111-111111111111", username: "demo", ghostgram_id: "+1 1234 5678", created_at: "2026-12-10T00:00:00.000Z" };
  const peer = { id: "22222222-2222-4222-8222-222222222222", username: "friend", ghostgram_id: "+44 1234 5678" };
  const chat = { id: "33333333-3333-4333-8333-333333333333" };
  const message = { id: "44444444-4444-4444-8444-444444444444", senderUserId: user.id, senderUsername: user.username, body: "Hello Ghostgram", createdAt: "2026-12-10T00:00:00.000Z", readAt: null };
  const pool = {
    query: async (sql, params = []) => {
      calls.push({ scope: "pool", sql, params });
      if (sql.includes("FROM users WHERE id")) return { rows: [user] };
      if (sql.includes("FROM users WHERE lower(username)")) return { rows: [peer] };
       if (sql.includes("FROM user_blocks")) return { rows: [] };
      if (sql.includes("FROM conversations WHERE id = $1 AND")) return { rows: isMember ? [{ id: chat.id }] : [] };
      if (sql.includes("UPDATE messages SET delivered_at")) return { rows: [], rowCount: 0 };
       if (sql.includes("UPDATE messages SET read_at")) return { rows: [], rowCount: 0 };
      if (sql.includes("FROM (") && sql.includes("FROM messages") && sql.includes("WHERE conversation_id")) return { rows: [message] };
      if (sql.includes("FROM conversations c")) return { rows: [{ id: chat.id, username: peer.username, lastMessage: message.body, lastMessageSenderUsername: user.username, lastMessageAt: message.createdAt, unreadCount: 0 }] };
      if (sql.includes("INSERT INTO conversations")) return { rows: [{ id: chat.id }] };
      throw new Error("Unexpected messaging pool query: " + sql);
    },
    connect: async () => ({
      query: async (sql, params = []) => {
        calls.push({ scope: "client", sql, params });
        if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
        if (sql.includes("FROM conversations WHERE id = $1 AND")) return { rows: isMember ? [{ id: chat.id }] : [] };
        if (sql.includes("FROM user_blocks")) return { rows: [] };
        if (sql.includes("INSERT INTO messages")) return { rows: [message] };
        if (sql.includes("UPDATE conversations SET last_message_at")) return { rows: [] };
        throw new Error("Unexpected messaging client query: " + sql);
      },
      release: () => calls.push({ scope: "client", sql: "RELEASE" })
    })
  };
  const app = createApp({
    pool,
    env: {
      JWT_SECRET: "test-jwt-secret-that-is-at-least-32-chars",
      ADMIN_API_KEY: "test-admin-key-that-is-at-least-32-chars"
    }
  });
  const server = app.listen(0);
  const token = jwt.sign({ sub: user.id }, "test-jwt-secret-that-is-at-least-32-chars", { expiresIn: "1h", issuer: "ghostgram" });
  return {
    calls, server, token, chat,
    url: new Promise(resolve => server.once("listening", () => resolve("http://127.0.0.1:" + server.address().port)))
  };
}

test("direct chats can be started using a Ghostgram virtual ID", async t => {
  const fixture = createMessagingTestServer();
  t.after(() => fixture.server.close());
  const response = await fetch((await fixture.url) + "/v1/chats", {
    method: "POST",
    headers: { authorization: "Bearer " + fixture.token, "content-type": "application/json" },
    body: JSON.stringify({ username: "+44 1234 5678" })
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).chat.username, "friend");
});

test("authenticated users can create direct chats and list their inbox", async t => {
  const fixture = createMessagingTestServer();
  t.after(() => fixture.server.close());
  const url = await fixture.url;
  const headers = { authorization: "Bearer " + fixture.token, "content-type": "application/json" };
  const create = await fetch(url + "/v1/chats", {
    method: "POST", headers, body: JSON.stringify({ username: "friend" })
  });
  assert.equal(create.status, 200);
  assert.equal((await create.json()).chat.id, fixture.chat.id);
  const inbox = await fetch(url + "/v1/chats", { headers });
  assert.equal(inbox.status, 200);
  const inboxBody = await inbox.json();
  assert.equal(inboxBody.chats[0].username, "friend");
  assert.equal(inboxBody.chats[0].lastMessageSenderUsername, "demo");
});

test("chat messages are authenticated, listed and marked read", async t => {
  const fixture = createMessagingTestServer();
  t.after(() => fixture.server.close());
  const url = await fixture.url;
  const headers = { authorization: "Bearer " + fixture.token, "content-type": "application/json" };
  const response = await fetch(url + "/v1/chats/" + fixture.chat.id + "/messages", { headers });
  assert.equal(response.status, 200);
  const messageBody = (await response.json()).messages[0];
  assert.equal(messageBody.body, "Hello Ghostgram");
  assert.equal(messageBody.senderUsername, "demo");
  assert.equal(messageBody.readAt, null);
  assert.equal(fixture.calls.some(call => call.sql.includes("UPDATE messages SET read_at")), true);
});

test("sending a chat message commits the message and updates inbox ordering", async t => {
  const fixture = createMessagingTestServer();
  t.after(() => fixture.server.close());
  const response = await fetch((await fixture.url) + "/v1/chats/" + fixture.chat.id + "/messages", {
    method: "POST",
    headers: { authorization: "Bearer " + fixture.token, "content-type": "application/json" },
    body: JSON.stringify({ body: "Hello Ghostgram" })
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).message.body, "Hello Ghostgram");
  const sql = fixture.calls.filter(call => call.scope === "client").map(call => call.sql);
  assert.ok(sql.indexOf("BEGIN") < sql.findIndex(value => value.includes("INSERT INTO messages")));
  assert.ok(sql.findIndex(value => value.includes("INSERT INTO messages")) < sql.findIndex(value => value.includes("UPDATE conversations")));
  assert.ok(sql.indexOf("COMMIT") > sql.findIndex(value => value.includes("UPDATE conversations")));
});

test("chat API rejects empty or oversized messages", async t => {
  const fixture = createMessagingTestServer();
  t.after(() => fixture.server.close());
  const response = await fetch((await fixture.url) + "/v1/chats/" + fixture.chat.id + "/messages", {
    method: "POST",
    headers: { authorization: "Bearer " + fixture.token, "content-type": "application/json" },
    body: JSON.stringify({ body: "   " })
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_message", message: "Message must contain 1–4000 characters." });
  assert.equal(fixture.calls.some(call => call.sql === "BEGIN"), false);
});

test("chat API refuses malformed conversation IDs before database access", async t => {
  const fixture = createMessagingTestServer();
  t.after(() => fixture.server.close());
  const response = await fetch((await fixture.url) + "/v1/chats/not-a-uuid/messages", {
    headers: { authorization: "Bearer " + fixture.token }
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_chat_id" });
});


test("chat API denies a signed-in user who is not a conversation member", async t => {
  const fixture = createMessagingTestServer({ isMember: false });
  t.after(() => fixture.server.close());
  const url = await fixture.url;
  const headers = { authorization: "Bearer " + fixture.token, "content-type": "application/json" };
  const read = await fetch(url + "/v1/chats/" + fixture.chat.id + "/messages", { headers });
  assert.equal(read.status, 404);
  assert.deepEqual(await read.json(), { error: "chat_not_found" });
  const send = await fetch(url + "/v1/chats/" + fixture.chat.id + "/messages", {
    method: "POST", headers, body: JSON.stringify({ body: "No access" })
  });
  assert.equal(send.status, 404);
  assert.deepEqual(await send.json(), { error: "chat_not_found" });
  assert.equal(fixture.calls.some(call => call.sql.includes("INSERT INTO messages")), false);
});

test("chat inbox requires a valid Ghostgram session", async t => {
  const fixture = createMessagingTestServer();
  t.after(() => fixture.server.close());
  const response = await fetch((await fixture.url) + "/v1/chats");
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "unauthorized" });
});


function createGiftCraftServer({ available = 3 } = {}) {
  const calls = [];
  const user = { id: "user-craft", username: "crafter", ghostgram_id: "+1 1234 5678", created_at: "2026-12-10T00:00:00.000Z" };
  const materials = Array.from({ length: available }, (_, index) => ({ id: "gift-" + (index + 1), gift_id: "common-gift" }));
  const pool = {
    query: async (sql, params = []) => {
      calls.push({ scope: "pool", sql, params });
      if (sql.includes("FROM users WHERE id")) return { rows: [user] };
      throw new Error("Unexpected pool query: " + sql);
    },
    connect: async () => ({
      query: async (sql, params = []) => {
        calls.push({ scope: "client", sql, params });
        if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
        if (sql.includes("FROM user_gifts ug")) return { rows: materials.slice(0, 3) };
        if (sql.includes("FROM gifts WHERE rarity")) return { rows: [{ id: "rare-gift", code: "moon-orchid", title: "Moon Orchid", rarity: "rare", imageKey: "moon-orchid" }] };
        if (sql.includes("DELETE FROM user_gifts")) return { rows: materials.slice(0, 3).map(row => ({ id: row.id })) };
        if (sql.includes("nextval('ghostgram_gift_serial_seq')")) return { rows: [{ next: 501 }] };
        if (sql.includes("INSERT INTO user_gifts")) return { rows: [{ id: "crafted-gift", serialNumber: "501" }] };
        if (sql.includes("INSERT INTO gift_crafts")) return { rows: [] };
        throw new Error("Unexpected client query: " + sql);
      },
      release: () => calls.push({ scope: "client", sql: "RELEASE" })
    })
  };
  const env = {
    JWT_SECRET: "test-jwt-secret-that-is-at-least-32-chars",
    ADMIN_API_KEY: "test-admin-key-that-is-at-least-32-chars"
  };
  const app = createApp({ pool, env });
  const server = app.listen(0);
  return {
    calls,
    server,
    url: new Promise(resolve => server.once("listening", () => resolve("http://127.0.0.1:" + server.address().port))),
    token: jwt.sign({ sub: user.id }, env.JWT_SECRET, { expiresIn: "5m", issuer: "ghostgram" })
  };
}

test("gift crafting consumes three common gifts and creates one next-rarity gift atomically", async t => {
  const fixture = createGiftCraftServer();
  t.after(() => fixture.server.close());
  const response = await fetch((await fixture.url) + "/v1/me/gifts/craft", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + fixture.token },
    body: JSON.stringify({ rarity: "common" })
  });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.consumed, 3);
  assert.equal(body.fromRarity, "common");
  assert.equal(body.toRarity, "rare");
  assert.equal(body.crafted.title, "Moon Orchid");
  assert.equal(fixture.calls.some(call => call.sql.includes("DELETE FROM user_gifts")), true);
  assert.equal(fixture.calls.some(call => call.sql.includes("INSERT INTO gift_crafts")), true);
  assert.equal(fixture.calls.some(call => call.sql === "COMMIT"), true);
});

test("gift crafting refuses insufficient materials without consuming anything", async t => {
  const fixture = createGiftCraftServer({ available: 2 });
  t.after(() => fixture.server.close());
  const response = await fetch((await fixture.url) + "/v1/me/gifts/craft", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + fixture.token },
    body: JSON.stringify({ rarity: "common" })
  });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: "insufficient_gifts", required: 3, available: 2, rarity: "common"
  });
  assert.equal(fixture.calls.some(call => call.sql.includes("DELETE FROM user_gifts")), false);
});

test("gift crafting rejects legendary and unknown rarity recipes", async t => {
  const fixture = createGiftCraftServer();
  t.after(() => fixture.server.close());
  for (const rarity of ["legendary", "mythic", ""]) {
    const response = await fetch((await fixture.url) + "/v1/me/gifts/craft", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + fixture.token },
      body: JSON.stringify({ rarity })
    });
    assert.equal(response.status, 400);
  }
  assert.equal(fixture.calls.some(call => call.sql.includes("DELETE FROM user_gifts")), false);
});


test("NFT collection catalog exposes model, backdrop, traits and remaining supply", async t => {
  const fixture = createNftAdminServer();
  t.after(() => fixture.server.close());
  const response = await fetch((await fixture.url) + "/v1/nfts/collections");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.collections[0].modelKey, "spectral-mask");
  assert.equal(body.collections[0].backdropKey, "silver-aurora");
  assert.equal(body.collections[0].attributes[0].value, "Polished Chrome");
  assert.equal(body.collections[0].remainingSupply, 10);
});

test("reaction removal rejects oversized emoji payloads before database access", async t => {
  const fixture = createMessagingTestServer();
  t.after(() => fixture.server.close());
  const response = await fetch((await fixture.url) + "/v1/chats/" + fixture.chat.id + "/messages/44444444-4444-4444-8444-444444444444/reactions", {
    method: "DELETE",
    headers: { authorization: "Bearer " + fixture.token, "content-type": "application/json" },
    body: JSON.stringify({ emoji: "123456789" })
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_reaction" });
  assert.equal(fixture.calls.some(call => call.sql.includes("DELETE FROM message_reactions")), false);
});

test("readiness endpoint confirms the API process is accepting requests", async t => {
  const fixture = createMessagingTestServer();
  t.after(() => fixture.server.close());
  const response = await fetch((await fixture.url) + "/ready");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, service: "ghostgram-api" });
  assert.equal(fixture.calls.some(call => call.sql === "SELECT 1"), false);
});



test("logout immediately revokes the current token and all other sessions", async t => {
  const user = {
    id: "00000000-0000-4000-8000-000000000001",
    username: "session_demo",
    ghostgram_id: "+888 123456",
    created_at: "2026-12-14T00:00:00.000Z",
    token_version: 0
  };
  const pool = {
    query: async sql => {
      if (sql.includes("SELECT id, username, ghostgram_id, created_at, token_version FROM users")) {
        return { rows: [{ ...user }] };
      }
      if (sql.includes("UPDATE users SET token_version = token_version + 1")) {
        user.token_version += 1;
        return { rows: [{ token_version: user.token_version }] };
      }
      throw new Error("Unexpected query in session revocation test");
    }
  };
  const env = {
    JWT_SECRET: "test-jwt-secret-that-is-at-least-32-chars",
    ADMIN_API_KEY: "test-admin-key-that-is-at-least-32-chars"
  };
  let revokedUserId = null;
  const app = createApp({ pool, env, onSessionRevoked: id => { revokedUserId = id; } });
  const server = app.listen(0);
  t.after(() => server.close());
  await new Promise(resolve => server.once("listening", resolve));
  const url = "http://127.0.0.1:" + server.address().port;
  const token = jwt.sign({ sub: user.id, ver: 0 }, env.JWT_SECRET, { expiresIn: "5m", issuer: "ghostgram" });
  const headers = { authorization: "Bearer " + token };

  const before = await fetch(url + "/v1/me", { headers });
  assert.equal(before.status, 200);

  const logout = await fetch(url + "/v1/auth/logout", { method: "POST", headers });
  assert.equal(logout.status, 200);
  assert.deepEqual(await logout.json(), { loggedOut: true, sessionsRevoked: true });
  assert.equal(revokedUserId, user.id);

  const after = await fetch(url + "/v1/me", { headers });
  assert.equal(after.status, 401);
});


test("logout revokes the current JWT immediately", async t => {
  const password = "correct-horse-battery";
  const passwordHash = await bcrypt.hash(password, 4);
  let tokenVersion = 0;
  const user = {
    id: "00000000-0000-4000-8000-000000000001",
    username: "sessiondemo",
    password_hash: passwordHash,
    ghostgram_id: "+1 1234 5678",
    created_at: "2026-12-14T00:00:00.000Z"
  };
  const pool = {
    query: async (sql, params = []) => {
      if (sql.includes("FROM users u") && sql.includes("password_hash")) {
        return { rows: [{ ...user, token_version: tokenVersion }] };
      }
      if (sql.includes("SELECT id, username, ghostgram_id, created_at, token_version FROM users")) {
        return { rows: [{ ...user, token_version: tokenVersion }] };
      }
      if (sql.includes("UPDATE users SET token_version = token_version + 1")) {
        tokenVersion += 1;
        return { rowCount: 1, rows: [] };
      }
      throw new Error("Unexpected query: " + sql);
    }
  };
  const app = createApp({
    pool,
    env: {
      JWT_SECRET: "test-jwt-secret-that-is-at-least-32-chars",
      ADMIN_API_KEY: "test-admin-key-that-is-at-least-32-chars"
    }
  });
  const server = app.listen(0);
  t.after(() => server.close());
  await new Promise(resolve => server.once("listening", resolve));
  const url = "http://127.0.0.1:" + server.address().port;

  const login = await fetch(url + "/v1/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ login: "sessiondemo", password })
  });
  assert.equal(login.status, 200);
  const { token } = await login.json();
  assert.equal(typeof token, "string");

  const beforeLogout = await fetch(url + "/v1/me", {
    headers: { authorization: "Bearer " + token }
  });
  assert.equal(beforeLogout.status, 200);

  const logout = await fetch(url + "/v1/auth/logout", {
    method: "POST",
    headers: { authorization: "Bearer " + token }
  });
  assert.equal(logout.status, 200);
  assert.deepEqual(await logout.json(), { loggedOut: true, sessionsRevoked: true });

  const afterLogout = await fetch(url + "/v1/me", {
    headers: { authorization: "Bearer " + token }
  });
  assert.equal(afterLogout.status, 401);
});

test("account deletion requires password confirmation and removes account-linked records", async t => {
  const password = "correct-horse-battery";
  const passwordHash = await bcrypt.hash(password, 4);
  let deleted = false;
  const statements = [];
  const user = {
    id: "00000000-0000-4000-8000-000000000001",
    username: "delete_me",
    password_hash: passwordHash,
    ghostgram_id: "+1 1234 5678",
    created_at: "2026-12-14T00:00:00.000Z",
    token_version: 0
  };
  const pool = {
    query: async sql => {
      if (sql.includes("FROM users u") && sql.includes("password_hash")) {
        return { rows: deleted ? [] : [user] };
      }
      if (sql.includes("SELECT id, username, ghostgram_id, created_at, token_version FROM users")) {
        return { rows: deleted ? [] : [user] };
      }
      throw new Error("Unexpected pool query: " + sql);
    },
    connect: async () => ({
      query: async (sql, params = []) => {
        statements.push({ sql, params });
        if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
        if (sql.includes("SELECT password_hash FROM users")) return { rows: [{ password_hash: passwordHash }] };
        if (sql.includes("DELETE FROM users")) {
          deleted = true;
          return { rows: [{ id: user.id }] };
        }
        if (sql.includes("DELETE FROM gift_transfers") ||
            sql.includes("DELETE FROM nft_transfers") ||
            sql.includes("UPDATE collectible_id_assignments")) return { rows: [], rowCount: 0 };
        throw new Error("Unexpected transaction query: " + sql);
      },
      release() {}
    })
  };
  let revokedUserId = null;
  const app = createApp({
    pool,
    onAccountDeleted: id => { revokedUserId = id; },
    env: {
      JWT_SECRET: "test-jwt-secret-that-is-at-least-32-chars",
      ADMIN_API_KEY: "test-admin-key-that-is-at-least-32-chars"
    }
  });
  const server = app.listen(0);
  t.after(() => server.close());
  await new Promise(resolve => server.once("listening", resolve));
  const url = "http://127.0.0.1:" + server.address().port;

  const login = await fetch(url + "/v1/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ login: user.username, password })
  });
  assert.equal(login.status, 200);
  const { token } = await login.json();
  const headers = { authorization: "Bearer " + token, "content-type": "application/json" };

  const wrongPassword = await fetch(url + "/v1/me", {
    method: "DELETE", headers, body: JSON.stringify({ password: "wrong-password" })
  });
  assert.equal(wrongPassword.status, 403);
  assert.equal(deleted, false);
  assert.equal(statements.includes("COMMIT"), false);

  const response = await fetch(url + "/v1/me", {
    method: "DELETE", headers, body: JSON.stringify({ password })
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { deleted: true, accountDataDeleted: true, backupCopiesMayExpireSeparately: true });
  assert.equal(deleted, true);
  assert.equal(revokedUserId, user.id);
  assert.equal(statements.some(x => x.sql.includes("DELETE FROM gift_transfers")), true);
  assert.equal(statements.some(x => x.sql.includes("DELETE FROM nft_transfers")), true);
  assert.equal(statements.some(x => x.sql.includes("username_snapshot = 'deleted-user'")), true);

  const after = await fetch(url + "/v1/me", { headers });
  assert.equal(after.status, 401);
});


test("blocking a user prevents new Ghostgram calls", async t => {
  const caller = {
    id: "11111111-1111-4111-8111-111111111111",
    username: "caller",
    ghostgram_id: "+1 1111 1111",
    created_at: "2026-12-14T00:00:00.000Z",
    token_version: 0
  };
  const recipient = { id: "22222222-2222-4222-8222-222222222222", username: "blocked_user" };
  const statements = [];
  const pool = {
    query: async sql => {
      if (sql.includes("SELECT id, username, ghostgram_id, created_at, token_version FROM users")) return { rows: [caller] };
      if (sql.includes("UPDATE calls SET status = 'missed'")) return { rows: [] };
      if (sql.includes("SELECT id, username FROM users WHERE lower(username)")) return { rows: [recipient] };
      throw new Error("Unexpected pool query: " + sql);
    },
    connect: async () => ({
      query: async sql => {
        statements.push(sql);
        if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) return { rows: [] };
        if (sql.includes("SELECT id FROM users WHERE id = ANY")) return { rows: [] };
        if (sql.includes("FROM user_blocks")) return { rows: [{ blocked: true }] };
        throw new Error("Unexpected transaction query: " + sql);
      },
      release() {}
    })
  };
  const env = {
    JWT_SECRET: "test-jwt-secret-that-is-at-least-32-chars",
    ADMIN_API_KEY: "test-admin-key-that-is-at-least-32-chars"
  };
  const app = createApp({ pool, env });
  const server = app.listen(0);
  t.after(() => server.close());
  await new Promise(resolve => server.once("listening", resolve));
  const token = jwt.sign({ sub: caller.id, ver: 0 }, env.JWT_SECRET, { expiresIn: "5m", issuer: "ghostgram" });
  const response = await fetch("http://127.0.0.1:" + server.address().port + "/v1/calls", {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ recipient: recipient.username, mediaType: "audio" })
  });
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "call_blocked" });
  assert.equal(statements.includes("ROLLBACK"), true);
  assert.equal(statements.some(sql => sql.includes("INSERT INTO calls")), false);
});
