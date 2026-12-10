import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";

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
