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
