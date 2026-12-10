import pg from "pg";
import { createApp } from "./app.js";

const { Pool } = pg;
const port = Number(process.env.PORT ?? 8080);
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) throw new Error("DATABASE_URL is required");

const pool = new Pool({
  connectionString: databaseUrl,
  ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: true } : false
});

const app = createApp({ pool });
const server = app.listen(port, "0.0.0.0", () => {
  console.log(`Ghostgram API listening on port ${port}`);
});

async function shutdown(signal) {
  console.log(`Received ${signal}; shutting down Ghostgram API`);
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
