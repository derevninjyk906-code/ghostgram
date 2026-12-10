import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app.js";

const JWT_SECRET = "test-jwt-secret-that-is-at-least-32-chars";
const ADMIN_API_KEY = "test-admin-key-that-is-at-least-32-chars";
const caller = { id: "11111111-1111-4111-8111-111111111111", username: "caller", ghostgram_id: "+1 1111 1111", created_at: "2026-12-10T00:00:00.000Z" };
const callee = { id: "22222222-2222-4222-8222-222222222222", username: "callee", ghostgram_id: "+1 2222 2222", created_at: "2026-12-10T00:00:00.000Z" };
const outsider = { id: "44444444-4444-4444-8444-444444444444", username: "outsider", ghostgram_id: "+1 4444 4444", created_at: "2026-12-10T00:00:00.000Z" };
const callId = "33333333-3333-4333-8333-333333333333";

function fixture() {
  const calls = [];
  let premiumExpiry = null;
  let callStatus = "ringing";
  let signalId = 0;
  const pool = {
    query: async (sql, params = []) => {
      calls.push({ scope: "pool", sql, params });
      if (sql.includes("FROM users WHERE id = $1")) {
        const user = [caller, callee, outsider].find(item => item.id === params[0]);
        return { rows: user ? [user] : [] };
      }
      if (sql.includes("FROM users WHERE lower(username) = $1")) {
        const user = [caller, callee, outsider].find(item => item.username === params[0] || item.ghostgram_id.toLowerCase() === params[0]);
        return { rows: user ? [user] : [] };
      }
      if (sql.includes("FROM users WHERE username = $1")) {
        const user = [caller, callee, outsider].find(item => item.username === params[0]);
        return { rows: user ? [user] : [] };
      }
      if (sql.includes("DELETE FROM premium_entitlements")) {
        const existed = !!premiumExpiry;
        premiumExpiry = null;
        return { rows: existed ? [{ user_id: caller.id }] : [], rowCount: existed ? 1 : 0 };
      }
      if (sql.includes("FROM premium_entitlements WHERE user_id = $1")) {
        return { rows: premiumExpiry ? [{ expiresAt: premiumExpiry }] : [] };
      }
      if (sql.includes("UPDATE calls SET status = 'missed'")) return { rows: [], rowCount: 0 };
      if (sql.includes("SELECT id FROM calls WHERE status IN")) return { rows: [] };
      if (sql.includes("UPDATE calls SET status = 'accepted'")) {
        callStatus = "accepted";
        return { rows: [{ id: callId, status: callStatus, answeredAt: "2026-12-10T00:00:00.000Z" }] };
      }
      if (sql.includes("INSERT INTO calls")) {
        return { rows: [{ id: callId, mediaType: params[2], status: "ringing", createdAt: "2026-12-10T00:00:00.000Z" }] };
      }
      if (sql.includes("SELECT c.id, c.media_type")) {
        return { rows: [{ id: callId, mediaType: "audio", status: callStatus, callerUserId: caller.id, calleeUserId: callee.id, callerUsername: caller.username, calleeUsername: callee.username }] };
      }
      if (sql.includes("INSERT INTO call_signals")) return { rows: [{ id: ++signalId }] };
      if (sql.includes("SELECT id FROM calls") && sql.includes("status IN") && sql.includes("$3 = 'offer'")) {
        return { rows: params[1] === outsider.id ? [] : [{ id: callId }] };
      }
      if (sql.includes("SELECT id FROM calls") && sql.includes("status IN")) return { rows: [{ id: callId }] };
      if (sql.includes("SELECT id FROM calls WHERE id = $1 AND (caller_user_id = $2 OR callee_user_id = $2)")) {
        return { rows: [{ id: callId }] };
      }
      if (sql.includes("SELECT id, kind, payload")) return { rows: [{ id: 1, kind: "offer", payload: { sdp: "test-sdp" } }] };
      throw new Error("Unexpected pool query: " + sql);
    },
    connect: async () => ({
      query: async (sql, params = []) => {
        calls.push({ scope: "client", sql, params });
        if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) return { rows: [] };
        if (sql.includes("SELECT id, username FROM users WHERE username")) {
          const user = [caller, callee, outsider].find(item => item.username === params[0]);
          return { rows: user ? [user] : [] };
        }
        if (sql.includes("INSERT INTO premium_entitlements")) {
          const days = params[1];
          const current = premiumExpiry && new Date(premiumExpiry).getTime() > Date.now() ? new Date(premiumExpiry).getTime() : Date.now();
          premiumExpiry = new Date(current + days * 86400000).toISOString();
          return { rows: [{ expiresAt: premiumExpiry }] };
        }
        throw new Error("Unexpected client query: " + sql);
      },
      release: () => calls.push({ scope: "client", sql: "RELEASE" })
    })
  };
  const app = createApp({ pool, env: { JWT_SECRET, ADMIN_API_KEY } });
  const server = app.listen(0);
  return {
    calls, server,
    url: new Promise(resolve => server.once("listening", () => resolve("http://127.0.0.1:" + server.address().port))),
    token: user => jwt.sign({ sub: user.id }, JWT_SECRET, { expiresIn: "1h", issuer: "ghostgram" }),
    setPremium: value => { premiumExpiry = value; },
    setCallStatus: value => { callStatus = value; }
  };
}

async function request(url, path, { method = "GET", token, admin, body } = {}) {
  const headers = {};
  if (token) headers.authorization = "Bearer " + token;
  if (admin) headers["x-admin-key"] = ADMIN_API_KEY;
  if (body !== undefined) headers["content-type"] = "application/json";
  return fetch(url + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

test("Ghostgram Premium status is private and reports active expiry", async t => {
  const f = fixture(); t.after(() => f.server.close());
  const url = await f.url;
  const denied = await request(url, "/v1/me/premium");
  assert.equal(denied.status, 401);
  const inactive = await request(url, "/v1/me/premium", { token: f.token(caller) });
  assert.equal(inactive.status, 200);
  assert.deepEqual(await inactive.json(), { active: false, expiresAt: null });
  f.setPremium(new Date(Date.now() + 86400000).toISOString());
  const active = await request(url, "/v1/me/premium", { token: f.token(caller) });
  assert.equal((await active.json()).active, true);
});

test("admin can grant Ghostgram Premium with bounded duration", async t => {
  const f = fixture(); t.after(() => f.server.close());
  const url = await f.url;
  const denied = await request(url, "/v1/admin/premium/grant", { method: "POST", body: { username: "caller", days: 30 } });
  assert.equal(denied.status, 403);
  const invalid = await request(url, "/v1/admin/premium/grant", { method: "POST", admin: true, body: { username: "caller", days: 0 } });
  assert.equal(invalid.status, 400);
  const granted = await request(url, "/v1/admin/premium/grant", { method: "POST", admin: true, body: { username: "caller", days: 30 } });
  assert.equal(granted.status, 201);
  const result = await granted.json();
  assert.equal(result.granted, true);
  assert.equal(result.days, 30);
  assert.ok(new Date(result.expiresAt).getTime() > Date.now());
});

test("admin can revoke Ghostgram Premium", async t => {
  const f = fixture(); t.after(() => f.server.close());
  f.setPremium(new Date(Date.now() + 86400000).toISOString());
  const response = await request(await f.url, "/v1/admin/premium/revoke", { method: "POST", admin: true, body: { username: "caller" } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { revoked: true, username: "caller" });
});

test("authenticated user can create a private audio call and recipient can accept", async t => {
  const f = fixture(); t.after(() => f.server.close());
  const url = await f.url;
  const created = await request(url, "/v1/calls", { method: "POST", token: f.token(caller), body: { recipient: "callee", mediaType: "audio" } });
  assert.equal(created.status, 201);
  assert.equal((await created.json()).call.id, callId);
  const self = await request(url, "/v1/calls", { method: "POST", token: f.token(caller), body: { recipient: "caller" } });
  assert.equal(self.status, 400);
  const accepted = await request(url, "/v1/calls/" + callId + "/accept", { method: "POST", token: f.token(callee), body: {} });
  assert.equal(accepted.status, 200);
});

test("call signaling is limited to authenticated call participants", async t => {
  const f = fixture(); t.after(() => f.server.close());
  const url = await f.url;
  const body = { kind: "offer", payload: { sdp: "v=0 test" } };
  const sent = await request(url, "/v1/calls/" + callId + "/signals", { method: "POST", token: f.token(caller), body });
  assert.equal(sent.status, 201);
  const received = await request(url, "/v1/calls/" + callId + "/signals?after=0", { token: f.token(callee) });
  assert.equal(received.status, 200);
  assert.equal((await received.json()).signals[0].kind, "offer");
  const validIce = { kind: "ice", payload: { candidate: "candidate:1 1 UDP 1 192.0.2.1 1234 typ host", sdpMLineIndex: 0, sdpMid: "0" } };
  const callerIce = await request(url, "/v1/calls/" + callId + "/signals", { method: "POST", token: f.token(caller), body: validIce });
  assert.equal(callerIce.status, 201);
  const calleeIce = await request(url, "/v1/calls/" + callId + "/signals", { method: "POST", token: f.token(callee), body: validIce });
  assert.equal(calleeIce.status, 201);
  const outsiderIce = await request(url, "/v1/calls/" + callId + "/signals", { method: "POST", token: f.token(outsider), body: validIce });
  assert.equal(outsiderIce.status, 404);
  const invalid = await request(url, "/v1/calls/" + callId + "/signals", { method: "POST", token: f.token(caller), body: { kind: "ice", payload: { candidate: "x".repeat(5000), sdpMLineIndex: 0 } } });
  assert.equal(invalid.status, 400);
});
