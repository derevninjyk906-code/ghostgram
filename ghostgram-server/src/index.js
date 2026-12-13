import pg from "pg";
import { createServer } from "node:http";
import { attachRealtime } from "./realtime.js";
import { readFile } from "node:fs/promises";
import { createApp } from "./app.js";

const { Pool } = pg;
const port = Number(process.env.PORT ?? 8080);
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) throw new Error("DATABASE_URL is required");

const pool = new Pool({
  connectionString: databaseUrl,
  ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: true } : false
});

// Apply idempotent schema and migrations before accepting traffic. This makes
// fresh hosted Postgres instances self-initializing without a shell/SSH step.
const schema = await readFile(new URL("../db/schema.sql", import.meta.url), "utf8");
const starsMigration = await readFile(new URL("../db/migrations/002_ghostgram_stars.sql", import.meta.url), "utf8");
const messagingMigration = await readFile(new URL("../db/migrations/003_ghostgram_messaging.sql", import.meta.url), "utf8");
const premiumCallsMigration = await readFile(new URL("../db/migrations/004_ghostgram_premium_calls.sql", import.meta.url), "utf8");
const giftCraftingMigration = await readFile(new URL("../db/migrations/005_gift_crafting.sql", import.meta.url), "utf8");
const nftVisualsMigration = await readFile(new URL("../db/migrations/006_nft_visual_metadata.sql", import.meta.url), "utf8");
const nftCollectionsMigration = await readFile(new URL("../db/migrations/007_nft_collections_expansion.sql", import.meta.url), "utf8");
const chatControlsMigration = await readFile(new URL("../db/migrations/008_chat_controls.sql", import.meta.url), "utf8");
await pool.query(schema);
await pool.query(starsMigration);
await pool.query(messagingMigration);
await pool.query(premiumCallsMigration);
await pool.query(giftCraftingMigration);
await pool.query(nftVisualsMigration);
await pool.query(nftCollectionsMigration);
await pool.query(chatControlsMigration);

const server = createServer();
const realtime = attachRealtime(server, { pool, jwtSecret: process.env.JWT_SECRET });
const app = createApp({ pool, onMessage: realtime.publishMessage });
server.on("request", app);
server.listen(port, "0.0.0.0", () => {
  console.log(`Ghostgram API listening on port ${port}`);
});

async function shutdown(signal) {
  console.log(`Received ${signal}; shutting down Ghostgram API`);
  realtime.close();
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
