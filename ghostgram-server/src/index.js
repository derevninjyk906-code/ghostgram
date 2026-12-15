import pg from "pg";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { attachRealtime } from "./realtime.js";
import { createApp } from "./app.js";
import { startMaintenance } from "./maintenance.js";

const { Pool } = pg;
const port = Number(process.env.PORT ?? 8080);
const databaseUrl = process.env.DATABASE_URL;
const jwtSecret = process.env.JWT_SECRET;
const adminApiKey = process.env.ADMIN_API_KEY;

if (!databaseUrl) throw new Error("DATABASE_URL is required");
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be a valid TCP port");
if (!jwtSecret || jwtSecret.length < 32) throw new Error("JWT_SECRET must contain at least 32 characters");
if (!adminApiKey || adminApiKey.length < 32) throw new Error("ADMIN_API_KEY must contain at least 32 characters");

const pool = new Pool({
  connectionString: databaseUrl,
  ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: true } : false,
  max: Number(process.env.DB_POOL_MAX ?? 10),
  connectionTimeoutMillis: 10000,
  idleTimeoutMillis: 30000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
  statement_timeout: 15000,
  query_timeout: 20000
});

// An idle Postgres connection can fail after a database restart. Always handle
// pool-level errors so node-postgres does not emit an unhandled EventEmitter error.
pool.on("error", error => {
  console.error("Ghostgram idle database connection failed", error.code ?? error.name ?? "unknown_error");
});

const migrationFiles = [
  "../db/schema.sql",
  "../db/migrations/002_ghostgram_stars.sql",
  "../db/migrations/003_ghostgram_messaging.sql",
  "../db/migrations/004_ghostgram_premium_calls.sql",
  "../db/migrations/005_gift_crafting.sql",
  "../db/migrations/006_nft_visual_metadata.sql",
  "../db/migrations/007_nft_collections_expansion.sql",
  "../db/migrations/008_chat_controls.sql",
  "../db/migrations/009_call_maintenance_indexes.sql",
  "../db/migrations/010_session_revocation.sql",
  "../db/migrations/011_e2ee_message_storage.sql",
  "../db/migrations/012_e2ee_device_keys.sql"
];

async function acquireDatabaseClient() {
  let lastError;
  for (let attempt = 1; attempt <= 8; attempt++) {
    try {
      const client = await pool.connect();
      try {
        await client.query("SELECT 1");
        return client;
      } catch (error) {
        client.release(error);
        throw error;
      }
    } catch (error) {
      lastError = error;
      if (attempt === 8) break;
      const delayMs = Math.min(1000 * (2 ** (attempt - 1)), 10000);
      console.warn(`Database is not ready (attempt ${attempt}/8); retrying in ${delayMs}ms`);
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }
  throw new Error("Could not connect to PostgreSQL after 8 attempts", { cause: lastError });
}

async function applyMigrations() {
  const client = await acquireDatabaseClient();
  let lockAcquired = false;
  try {
    // Serialize deploys so two instances cannot run DDL at the same time.
    await client.query("SELECT pg_advisory_lock($1)", [7241902601]);
    lockAcquired = true;
    await client.query("BEGIN");
    await client.query(`
      CREATE TABLE IF NOT EXISTS ghostgram_schema_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    for (const file of migrationFiles) {
      const applied = await client.query(
        "SELECT 1 FROM ghostgram_schema_migrations WHERE filename = $1",
        [file]
      );
      if (applied.rows[0]) {
        console.log(`Database migration already applied: ${file}`);
        continue;
      }
      const sql = await readFile(new URL(file, import.meta.url), "utf8");
      await client.query(sql);
      await client.query(
        "INSERT INTO ghostgram_schema_migrations (filename) VALUES ($1)",
        [file]
      );
      console.log(`Database migration applied: ${file}`);
    }
    await client.query("COMMIT");
    console.log("Ghostgram database schema is ready");
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch (rollbackError) {
      console.error("Database migration rollback failed", rollbackError.code ?? rollbackError.name ?? "unknown_error");
    }
    throw error;
  } finally {
    if (lockAcquired) {
      try {
        await client.query("SELECT pg_advisory_unlock($1)", [7241902601]);
      } catch (unlockError) {
        console.error("Could not release database migration lock", unlockError.code ?? unlockError.name ?? "unknown_error");
      }
    }
    client.release();
  }
}

let realtime;
let stopMaintenance;
let shuttingDown = false;
let forceShutdownTimer;

try {
  await applyMigrations();

  const server = createServer();
  server.requestTimeout = 30000;
  server.headersTimeout = 35000;
  server.keepAliveTimeout = 5000;
  server.maxRequestsPerSocket = 1000;

  realtime = attachRealtime(server, { pool, jwtSecret });
  stopMaintenance = startMaintenance(pool);
  const app = createApp({ pool, env: process.env, onMessage: realtime.publishMessage, onAccountDeleted: realtime.revokeUser });
  server.on("request", app);

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "0.0.0.0", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  console.log(`Ghostgram API listening on port ${port}`);

  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}; gracefully shutting down Ghostgram API`);

    forceShutdownTimer = setTimeout(() => {
      console.error("Graceful shutdown timed out; forcing open connections closed");
      server.closeAllConnections?.();
      realtime?.terminate();
    }, 10000);
    forceShutdownTimer.unref?.();

    stopMaintenance?.();
    const httpClosed = new Promise(resolve => server.close(resolve));
    const realtimeClosed = realtime?.close?.() ?? Promise.resolve();
    await Promise.allSettled([httpClosed, realtimeClosed]);
    await pool.end();
    clearTimeout(forceShutdownTimer);
    process.exitCode = 0;
  }

  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
} catch (error) {
  console.error("Ghostgram startup failed; server was not opened", error.code ?? error.name ?? "unknown_error");
  try { stopMaintenance?.(); } catch {}
  try { realtime?.terminate(); } catch {}
  await pool.end().catch(() => {});
  process.exitCode = 1;
}
