import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { createHmac } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { timingSafeEqual } from "node:crypto";
import { createVirtualId, isCollectibleId } from "./ids.js";

const starterGifts = [
  { code: "silver-comet", title: "Silver Comet", rarity: "common", imageKey: "silver-comet" },
  { code: "moon-orchid", title: "Moon Orchid", rarity: "rare", imageKey: "moon-orchid" },
  { code: "phantom-crown", title: "Phantom Crown", rarity: "epic", imageKey: "phantom-crown" },
  { code: "eclipse-heart", title: "Eclipse Heart", rarity: "legendary", imageKey: "eclipse-heart" }
];

function safeSecretEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function publicUser(row) {
  return {
    id: row.id,
    username: row.username,
    ghostgramId: row.ghostgram_id,
    createdAt: row.created_at
  };
}

export function createApp({ pool, env = process.env, onMessage = () => {}, onAccountDeleted = () => {}, onSessionRevoked = () => {} }) {
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) {
    throw new Error("JWT_SECRET must contain at least 32 characters");
  }
  if (!env.ADMIN_API_KEY || env.ADMIN_API_KEY.length < 32) {
    throw new Error("ADMIN_API_KEY must contain at least 32 characters");
  }

  const app = express();
  app.disable("x-powered-by");
  // Render terminates TLS and forwards the original client address through one proxy hop.
  // This keeps per-IP rate limits meaningful without trusting arbitrary client-supplied chains.
  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(express.json({ limit: "32kb" }));

  if (env.CORS_ORIGIN) {
    app.use((req, res, next) => {
      const origin = req.get("origin");
      if (origin === env.CORS_ORIGIN) {
        res.setHeader("Access-Control-Allow-Origin", env.CORS_ORIGIN);
        res.setHeader("Vary", "Origin");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Admin-Key");
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      }
      if (req.method === "OPTIONS") return res.sendStatus(204);
      next();
    });
  }

  // Use the client IP only transiently to enforce abuse limits. Store an HMAC key in
  // the in-memory limiter instead of retaining the raw address in its key map.
  // The installed rate-limit library version has no exported IPv6 helper, so the IP string is hashed as provided.
  // Derive a dedicated limiter key so rate-limit pseudonyms are cryptographically
  // separated from JWT signing material. The derived key is process-local and never persisted.
  const rateLimitHmacKey = createHmac("sha256", env.JWT_SECRET)
    .update("ghostgram:rate-limit-key:v1")
    .digest();
  const privacyPreservingIpKey = req => createHmac("sha256", rateLimitHmacKey)
    .update(String(req.ip ?? "unknown"))
    .digest("hex");
  const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, keyGenerator: privacyPreservingIpKey });
  const adminLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, keyGenerator: privacyPreservingIpKey });

  // Apply a baseline quota to every API route; sensitive routes keep their stricter limits too.
  const apiLimiter = rateLimit({ windowMs: 60 * 1000, limit: 240, standardHeaders: "draft-7", legacyHeaders: false, keyGenerator: privacyPreservingIpKey });
  app.use("/v1", apiLimiter);

  app.get("/health", async (_req, res) => {
    try {
      await pool.query("SELECT 1");
      res.json({ ok: true, service: "ghostgram-api" });
    } catch {
      res.status(503).json({ ok: false, error: "database_unavailable" });
    }
  });

  // Lightweight process readiness check for platform probes; /health also verifies PostgreSQL.
  app.get("/ready", (_req, res) => {
    res.status(200).json({ ok: true, service: "ghostgram-api" });
  });


  app.post("/v1/auth/register", authLimiter, async (req, res, next) => {
    try {
      const username = String(req.body?.username ?? "").trim().toLowerCase();
      const password = req.body?.password;
      if (!/^[a-z0-9_]{3,32}$/.test(username)) {
        return res.status(400).json({ error: "invalid_username", message: "Username must be 3–32 letters, digits or underscores." });
      }
      if (typeof password !== "string" || password.length < 10 || Buffer.byteLength(password, "utf8") > 72) {
        return res.status(400).json({ error: "invalid_password", message: "Password must contain at least 10 characters and no more than 72 UTF-8 bytes." });
      }

      const passwordHash = await bcrypt.hash(password, 12);
      let result;
      for (let attempt = 0; attempt < 5; attempt++) {
        const ghostgramId = createVirtualId();
        try {
          result = await pool.query(
            "INSERT INTO users (username, password_hash, ghostgram_id) VALUES ($1, $2, $3) RETURNING id, username, ghostgram_id, created_at",
            [username, passwordHash, ghostgramId]
          );
          break;
        } catch (error) {
          if (error.code === "23505" && error.constraint === "users_ghostgram_id_key") continue;
          if (error.code === "23505") return res.status(409).json({ error: "username_taken" });
          throw error;
        }
      }
      if (!result) return res.status(503).json({ error: "id_allocation_failed" });

      const user = publicUser(result.rows[0]);
      const token = jwt.sign({ sub: user.id, ver: 0 }, env.JWT_SECRET, { expiresIn: "12h", issuer: "ghostgram" });
      res.status(201).json({ user, token });
    } catch (error) {
      next(error);
    }
  });

  app.post("/v1/auth/login", authLimiter, async (req, res, next) => {
    try {
      const login = String(req.body?.login ?? "").trim().toLowerCase();
      const password = req.body?.password;
      if (!login || typeof password !== "string") return res.status(400).json({ error: "invalid_credentials" });

      const result = await pool.query(
        `SELECT u.id, u.username, u.password_hash, u.ghostgram_id, u.created_at, u.token_version
         FROM users u
         WHERE lower(u.username) = $1
            OR lower(u.ghostgram_id) = $1
            OR EXISTS (
              SELECT 1 FROM collectible_ids ci
              WHERE ci.owner_user_id = u.id AND lower(ci.number) = $1
            )
         LIMIT 1`,
        [login]
      );
      const row = result.rows[0];
      if (!row || !(await bcrypt.compare(password, row.password_hash))) {
        return res.status(401).json({ error: "invalid_credentials" });
      }
      const user = publicUser(row);
      const token = jwt.sign({ sub: user.id, ver: Number(row.token_version ?? 0) }, env.JWT_SECRET, { expiresIn: "12h", issuer: "ghostgram" });
      res.json({ user, token });
    } catch (error) {
      next(error);
    }
  });

  const requireAuth = async (req, res, next) => {
    try {
      const value = req.get("authorization") ?? "";
      const match = value.match(/^Bearer (.+)$/i);
      if (!match) return res.status(401).json({ error: "unauthorized" });
      const payload = jwt.verify(match[1], env.JWT_SECRET, { issuer: "ghostgram" });
      const result = await pool.query(
        "SELECT id, username, ghostgram_id, created_at, token_version FROM users WHERE id = $1",
        [payload.sub]
      );
      if (!result.rows[0] || Number(payload.ver ?? 0) !== Number(result.rows[0].token_version ?? 0)) {
        return res.status(401).json({ error: "unauthorized" });
      }
      req.user = publicUser(result.rows[0]);
      next();
    } catch {
      res.status(401).json({ error: "unauthorized" });
    }
  };

  const requireAdmin = (req, res, next) => {
    if (!safeSecretEqual(req.get("x-admin-key"), env.ADMIN_API_KEY)) {
      return res.status(403).json({ error: "forbidden" });
    }
    next();
  };


  app.get("/v1/me", requireAuth, (req, res) => res.json({ user: req.user }));

  // Account deletion is explicit, password-confirmed, transactional and removes
  // account-linked data. Only non-identifying collectible assignment records remain.
  app.delete("/v1/me", requireAuth, async (req, res, next) => {
    const password = req.body?.password;
    if (typeof password !== "string" || password.length === 0 || Buffer.byteLength(password, "utf8") > 72) {
      return res.status(400).json({ error: "password_confirmation_required" });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query("BEGIN");
      const account = await client.query(
        "SELECT password_hash FROM users WHERE id = $1 FOR UPDATE",
        [req.user.id]
      );
      if (!account.rows[0] || !(await bcrypt.compare(password, account.rows[0].password_hash))) {
        await client.query("ROLLBACK");
        return res.status(403).json({ error: "invalid_password" });
      }

      // Transfer history has restrictive user foreign keys; remove rows involving
      // the deleted account before cascading the owned items and account itself.
      await client.query(
        "DELETE FROM gift_transfers WHERE from_user_id = $1 OR to_user_id = $1",
        [req.user.id]
      );
      await client.query(
        "DELETE FROM nft_transfers WHERE from_user_id = $1 OR to_user_id = $1",
        [req.user.id]
      );
      // Preserve reserved collectible numbers, but sever ownership and erase username snapshots.
      await client.query(
        "UPDATE collectible_id_assignments SET owner_user_id = NULL, username_snapshot = 'deleted-user' WHERE owner_user_id = $1",
        [req.user.id]
      );
      const deleted = await client.query(
        "DELETE FROM users WHERE id = $1 RETURNING id",
        [req.user.id]
      );
      if (!deleted.rows[0]) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "account_not_found" });
      }
      await client.query("COMMIT");
      try { onAccountDeleted(req.user.id); } catch {}
      res.json({ deleted: true, accountDataDeleted: true, backupCopiesMayExpireSeparately: true });
    } catch (error) {
      if (client) {
        try { await client.query("ROLLBACK"); } catch {}
      }
      next(error);
    } finally {
      client?.release();
    }
  });

  // Stateless session versioning enables immediate global logout without storing
  // device fingerprints or a history of client network addresses.
  app.post("/v1/auth/logout", requireAuth, async (req, res, next) => {
    try {
      await pool.query(
        "UPDATE users SET token_version = token_version + 1 WHERE id = $1",
        [req.user.id]
      );
      // Invalidate already-authenticated realtime sockets as well as future HTTP requests.
      try { onSessionRevoked(req.user.id); } catch {}
      res.json({ loggedOut: true, sessionsRevoked: true });
    } catch (error) {
      next(error);
    }
  });

  const messageLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, keyGenerator: privacyPreservingIpKey });
  const conversationIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  // Direct one-to-one chats. Membership is checked on every read and write.
  app.get("/v1/chats", requireAuth, async (req, res, next) => {
    try {
      const result = await pool.query(
        `SELECT c.id, other.username AS "username", other.ghostgram_id AS "ghostgramId",
                latest.body AS "lastMessage", latest.created_at AS "lastMessageAt",
                latest_sender.username AS "lastMessageSenderUsername",
                COALESCE(unread.count, 0)::int AS "unreadCount"
         FROM conversations c
         JOIN users other ON other.id = CASE WHEN c.user_low = $1 THEN c.user_high ELSE c.user_low END
         LEFT JOIN LATERAL (
           SELECT m.body, m.created_at, m.sender_user_id FROM messages m
           WHERE m.conversation_id = c.id
           ORDER BY m.created_at DESC, m.id DESC LIMIT 1
         ) latest ON TRUE
         LEFT JOIN users latest_sender ON latest_sender.id = latest.sender_user_id
         LEFT JOIN LATERAL (
           SELECT COUNT(*) AS count FROM messages m
           WHERE m.conversation_id = c.id AND m.sender_user_id <> $1 AND m.read_at IS NULL
         ) unread ON TRUE
         WHERE c.user_low = $1 OR c.user_high = $1
         ORDER BY COALESCE(latest.created_at, c.created_at) DESC, c.id DESC
         LIMIT 100`,
        [req.user.id]
      );
      res.json({ chats: result.rows });
    } catch (error) {
      next(error);
    }
  });

  app.post("/v1/chats", requireAuth, messageLimiter, async (req, res, next) => {
    const recipientKey = String(req.body?.username ?? req.body?.recipient ?? "").trim().toLowerCase();
    if (!/^(?:[a-z0-9_]{3,32}|\+[0-9]{1,3} [0-9 ]{4,20})$/.test(recipientKey)) {
      return res.status(400).json({ error: "invalid_recipient" });
    }
    try {
      const recipientResult = await pool.query(
        "SELECT id, username, ghostgram_id FROM users WHERE lower(username) = $1 OR lower(ghostgram_id) = $1 LIMIT 1",
        [recipientKey]
      );
      const recipient = recipientResult.rows[0];
      if (!recipient) return res.status(404).json({ error: "recipient_not_found" });
      if (recipient.id === req.user.id) return res.status(400).json({ error: "cannot_chat_with_self" });
      const blocked = await pool.query(
        "SELECT 1 FROM user_blocks WHERE (blocker_user_id = $1 AND blocked_user_id = $2) OR (blocker_user_id = $2 AND blocked_user_id = $1) LIMIT 1",
        [req.user.id, recipient.id]
      );
      if (blocked.rows[0]) return res.status(403).json({ error: "chat_blocked" });

      const [low, high] = [req.user.id, recipient.id].sort();
      const result = await pool.query(
        `INSERT INTO conversations (user_low, user_high) VALUES ($1, $2)
         ON CONFLICT (user_low, user_high) DO UPDATE SET user_low = EXCLUDED.user_low
         RETURNING id`,
        [low, high]
      );
      res.status(200).json({
        chat: { id: result.rows[0].id, username: recipient.username, ghostgramId: recipient.ghostgram_id }
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/v1/chats/:chatId/messages", requireAuth, async (req, res, next) => {
    if (!conversationIdPattern.test(req.params.chatId)) {
      return res.status(400).json({ error: "invalid_chat_id" });
    }
    try {
      const membership = await pool.query(
        "SELECT id FROM conversations WHERE id = $1 AND (user_low = $2 OR user_high = $2)",
        [req.params.chatId, req.user.id]
      );
      if (!membership.rows[0]) return res.status(404).json({ error: "chat_not_found" });

      const beforeId = String(req.query.before ?? "").trim();
      if (beforeId && !conversationIdPattern.test(beforeId)) {
        return res.status(400).json({ error: "invalid_message_cursor" });
      }
      if (!beforeId) {
        const delivered = await pool.query(
          "UPDATE messages SET delivered_at = COALESCE(delivered_at, NOW()) WHERE conversation_id = $1 AND sender_user_id <> $2 AND delivered_at IS NULL RETURNING id",
          [req.params.chatId, req.user.id]
        );
        if (delivered.rowCount > 0) {
          try { onMessage({ chatId: req.params.chatId, message: { id: delivered.rows[0].id }, eventType: "message_updated" }); } catch {}
        }
        const privacy = await pool.query(
          "SELECT read_receipts_enabled AS enabled FROM users WHERE id = $1",
          [req.user.id]
        );
        if (privacy.rows[0]?.enabled !== false) {
          const read = await pool.query(
            "UPDATE messages SET read_at = NOW() WHERE conversation_id = $1 AND sender_user_id <> $2 AND read_at IS NULL RETURNING id",
            [req.params.chatId, req.user.id]
          );
          if (read.rowCount > 0) {
            try { onMessage({ chatId: req.params.chatId, message: { id: read.rows[0].id }, eventType: "message_updated" }); } catch {}
          }
        }
      }
      const result = await pool.query(
        `SELECT recent.id, recent.sender_user_id AS "senderUserId",
                sender.username AS "senderUsername", recent.body,
                recent.created_at AS "createdAt", recent.read_at AS "readAt",
                recent.delivered_at AS "deliveredAt", recent.edited_at AS "editedAt",
                recent.deleted_at AS "deletedAt",
                recent.reply_to_message_id AS "replyToMessageId",
                recent.forwarded_from_message_id AS "forwardedFromMessageId",
                COALESCE((
                  SELECT json_agg(json_build_object(
                    'emoji', grouped.emoji, 'count', grouped.count, 'reactedByMe', grouped.reacted_by_me
                  ))
                  FROM (
                    SELECT emoji, COUNT(*)::int AS count, BOOL_OR(user_id = $3) AS reacted_by_me
                    FROM message_reactions WHERE message_id = recent.id GROUP BY emoji
                  ) grouped
                ), '[]'::json) AS reactions
         FROM (
           SELECT id, sender_user_id, body, created_at, read_at, delivered_at,
                  edited_at, deleted_at, reply_to_message_id, forwarded_from_message_id
           FROM messages
           WHERE conversation_id = $1
             AND ($2::uuid IS NULL OR (created_at, id) < (
               SELECT cursor.created_at, cursor.id FROM messages cursor
               WHERE cursor.id = $2::uuid AND cursor.conversation_id = $1
             ))
           ORDER BY created_at DESC, id DESC LIMIT 51
         ) recent
         JOIN users sender ON sender.id = recent.sender_user_id
         ORDER BY recent.created_at DESC, recent.id DESC`,
        [req.params.chatId, beforeId || null, req.user.id]
      );
      const hasMore = result.rows.length > 50;
      const page = result.rows.slice(0, 50).reverse();
      const oldest = page[0];
      res.json({
        messages: page,
        hasMore,
        nextCursor: hasMore && oldest ? oldest.id : null
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/v1/chats/:chatId/messages", requireAuth, messageLimiter, async (req, res, next) => {
    if (!conversationIdPattern.test(req.params.chatId)) {
      return res.status(400).json({ error: "invalid_chat_id" });
    }
    const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
    if (!body || body.length > 4000) {
      return res.status(400).json({ error: "invalid_message", message: "Message must contain 1–4000 characters." });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query("BEGIN");
      const membership = await client.query(
        "SELECT id FROM conversations WHERE id = $1 AND (user_low = $2 OR user_high = $2) FOR UPDATE",
        [req.params.chatId, req.user.id]
      );
      if (!membership.rows[0]) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "chat_not_found" });
      }
      const blocked = await client.query(
        `SELECT 1 FROM user_blocks b
         JOIN conversations c ON c.id = $1
         WHERE (b.blocker_user_id = $2 AND b.blocked_user_id = CASE WHEN c.user_low = $2 THEN c.user_high ELSE c.user_low END)
            OR (b.blocked_user_id = $2 AND b.blocker_user_id = CASE WHEN c.user_low = $2 THEN c.user_high ELSE c.user_low END)
         LIMIT 1`,
        [req.params.chatId, req.user.id]
      );
      if (blocked.rows[0]) {
        await client.query("ROLLBACK");
        return res.status(403).json({ error: "chat_blocked" });
      }
      const replyToMessageId = req.body?.replyToMessageId == null ? null : String(req.body.replyToMessageId);
      if (replyToMessageId && !conversationIdPattern.test(replyToMessageId)) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "invalid_reply_message" });
      }
      if (replyToMessageId) {
        const replyTarget = await client.query(
          "SELECT id FROM messages WHERE id = $1 AND conversation_id = $2 AND deleted_at IS NULL",
          [replyToMessageId, req.params.chatId]
        );
        if (!replyTarget.rows[0]) {
          await client.query("ROLLBACK");
          return res.status(404).json({ error: "reply_message_not_found" });
        }
      }
      const inserted = await client.query(
        `INSERT INTO messages (conversation_id, sender_user_id, body, reply_to_message_id)
         VALUES ($1, $2, $3, $4)
         RETURNING id, sender_user_id AS "senderUserId", body, created_at AS "createdAt",
                   read_at AS "readAt", reply_to_message_id AS "replyToMessageId"` ,
        [req.params.chatId, req.user.id, body, replyToMessageId]
      );
      await client.query("UPDATE conversations SET last_message_at = NOW() WHERE id = $1", [req.params.chatId]);
      await client.query("COMMIT");
      try { onMessage({ chatId: req.params.chatId, message: inserted.rows[0] }); } catch (publishError) { console.error("Ghostgram realtime publish failed", publishError.code ?? publishError.name ?? "unknown_error"); }
      res.status(201).json({ message: inserted.rows[0] });
    } catch (error) {
      if (client) {
        try { await client.query("ROLLBACK"); } catch {}
      }
      next(error);
    } finally {
      client?.release();
    }
  });



  app.patch("/v1/chats/:chatId/messages/:messageId", requireAuth, messageLimiter, async (req, res, next) => {
    const { chatId, messageId } = req.params;
    const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
    if (!conversationIdPattern.test(chatId) || !conversationIdPattern.test(messageId)) {
      return res.status(400).json({ error: "invalid_message_id" });
    }
    if (!body || body.length > 4000) return res.status(400).json({ error: "invalid_message" });
    try {
      const result = await pool.query(
        `UPDATE messages SET body = $1, edited_at = NOW()
         WHERE id = $2 AND conversation_id = $3 AND sender_user_id = $4
           AND deleted_at IS NULL AND created_at >= NOW() - INTERVAL '48 hours'
         RETURNING id, sender_user_id AS "senderUserId", body, created_at AS "createdAt",
                   edited_at AS "editedAt", read_at AS "readAt"`,
        [body, messageId, chatId, req.user.id]
      );
      if (!result.rows[0]) return res.status(404).json({ error: "message_not_editable" });
      try { onMessage({ chatId, message: result.rows[0], eventType: "message_updated" }); } catch {}
      res.json({ message: result.rows[0] });
    } catch (error) { next(error); }
  });

  // POST alias for Android HttpURLConnection clients that cannot issue PATCH.
  app.post("/v1/chats/:chatId/messages/:messageId/edit", requireAuth, messageLimiter, async (req, res, next) => {
    const { chatId, messageId } = req.params;
    const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
    if (!conversationIdPattern.test(chatId) || !conversationIdPattern.test(messageId)) {
      return res.status(400).json({ error: "invalid_message_id" });
    }
    if (!body || body.length > 4000) return res.status(400).json({ error: "invalid_message" });
    try {
      const result = await pool.query(
        `UPDATE messages SET body = $1, edited_at = NOW()
         WHERE id = $2 AND conversation_id = $3 AND sender_user_id = $4
           AND deleted_at IS NULL AND created_at >= NOW() - INTERVAL '48 hours'
         RETURNING id, sender_user_id AS "senderUserId", body, created_at AS "createdAt",
                   edited_at AS "editedAt", read_at AS "readAt"`,
        [body, messageId, chatId, req.user.id]
      );
      if (!result.rows[0]) return res.status(404).json({ error: "message_not_editable" });
      try { onMessage({ chatId, message: result.rows[0], eventType: "message_updated" }); } catch {}
      res.json({ message: result.rows[0] });
    } catch (error) { next(error); }
  });

  app.delete("/v1/chats/:chatId/messages/:messageId", requireAuth, messageLimiter, async (req, res, next) => {
    const { chatId, messageId } = req.params;
    if (!conversationIdPattern.test(chatId) || !conversationIdPattern.test(messageId)) {
      return res.status(400).json({ error: "invalid_message_id" });
    }
    try {
      const result = await pool.query(
        `DELETE FROM messages
         WHERE id = $1 AND conversation_id = $2 AND sender_user_id = $3
           AND deleted_at IS NULL AND created_at >= NOW() - INTERVAL '48 hours'
         RETURNING id, sender_user_id AS "senderUserId", created_at AS "createdAt"`,
        [messageId, chatId, req.user.id]
      );
      if (!result.rows[0]) return res.status(404).json({ error: "message_not_deletable" });
      try { onMessage({ chatId, message: result.rows[0], eventType: "message_updated" }); } catch {}
      res.json({ deleted: true, message: { ...result.rows[0], body: "This message was deleted", deletedAt: new Date().toISOString() } });
    } catch (error) { next(error); }
  });

  app.post("/v1/chats/:chatId/messages/:messageId/reactions", requireAuth, messageLimiter, async (req, res, next) => {
    const { chatId, messageId } = req.params;
    const emoji = typeof req.body?.emoji === "string" ? req.body.emoji.trim() : "";
    if (!conversationIdPattern.test(chatId) || !conversationIdPattern.test(messageId)) {
      return res.status(400).json({ error: "invalid_message_id" });
    }
    if (!emoji || [...emoji].length > 8) return res.status(400).json({ error: "invalid_reaction" });
    try {
      const result = await pool.query(
        `INSERT INTO message_reactions (message_id, user_id, emoji)
         SELECT m.id, $3, $4 FROM messages m
         JOIN conversations c ON c.id = m.conversation_id
         WHERE m.id = $1 AND c.id = $2 AND (c.user_low = $3 OR c.user_high = $3) AND m.deleted_at IS NULL
         ON CONFLICT DO NOTHING RETURNING message_id`,
        [messageId, chatId, req.user.id, emoji]
      );
      if (!result.rows.length) {
        const exists = await pool.query(
          "SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.id = $1 AND c.id = $2 AND (c.user_low = $3 OR c.user_high = $3) AND m.deleted_at IS NULL",
          [messageId, chatId, req.user.id]
        );
        if (!exists.rows[0]) return res.status(404).json({ error: "message_not_found" });
      }
      try { onMessage({ chatId, message: { id: messageId }, eventType: "message_updated" }); } catch {}
      res.json({ reacted: true, emoji });
    } catch (error) { next(error); }
  });

  app.delete("/v1/chats/:chatId/messages/:messageId/reactions", requireAuth, messageLimiter, async (req, res, next) => {
    const { chatId, messageId } = req.params;
    const emoji = typeof req.body?.emoji === "string" ? req.body.emoji.trim() : "";
    if (!conversationIdPattern.test(chatId) || !conversationIdPattern.test(messageId) || !emoji || [...emoji].length > 8) {
      return res.status(400).json({ error: "invalid_reaction" });
    }
    try {
      const result = await pool.query(
        `DELETE FROM message_reactions r USING messages m, conversations c
         WHERE r.message_id = m.id AND m.conversation_id = c.id
           AND m.id = $1 AND c.id = $2 AND r.user_id = $3 AND r.emoji = $4
           AND (c.user_low = $3 OR c.user_high = $3)`,
        [messageId, chatId, req.user.id, emoji]
      );
      try { onMessage({ chatId, message: { id: messageId }, eventType: "message_updated" }); } catch {}
      res.json({ removed: true, count: result.rowCount ?? 0 });
    } catch (error) { next(error); }
  });

  // POST alias for clients that cannot send a DELETE request body.
  app.post("/v1/chats/:chatId/messages/:messageId/reactions/remove", requireAuth, messageLimiter, async (req, res, next) => {
    const { chatId, messageId } = req.params;
    const emoji = typeof req.body?.emoji === "string" ? req.body.emoji.trim() : "";
    if (!conversationIdPattern.test(chatId) || !conversationIdPattern.test(messageId) || !emoji || [...emoji].length > 8) {
      return res.status(400).json({ error: "invalid_reaction" });
    }
    try {
      const result = await pool.query(
        `DELETE FROM message_reactions r USING messages m, conversations c
         WHERE r.message_id = m.id AND m.conversation_id = c.id
           AND m.id = $1 AND c.id = $2 AND r.user_id = $3 AND r.emoji = $4
           AND (c.user_low = $3 OR c.user_high = $3)`,
        [messageId, chatId, req.user.id, emoji]
      );
      try { onMessage({ chatId, message: { id: messageId }, eventType: "message_updated" }); } catch {}
      res.json({ removed: true, count: result.rowCount ?? 0 });
    } catch (error) { next(error); }
  });

  app.post("/v1/chats/:chatId/messages/:messageId/forward", requireAuth, messageLimiter, async (req, res, next) => {
    const { chatId, messageId } = req.params;
    const targetChatId = String(req.body?.targetChatId ?? "");
    if (!conversationIdPattern.test(chatId) || !conversationIdPattern.test(messageId) || !conversationIdPattern.test(targetChatId)) {
      return res.status(400).json({ error: "invalid_forward_target" });
    }
    try {
      const result = await pool.query(
        `INSERT INTO messages (conversation_id, sender_user_id, body, forwarded_from_message_id)
         SELECT target.id, $4, source.body, source.id
         FROM messages source
         JOIN conversations origin ON origin.id = source.conversation_id
         JOIN conversations target ON target.id = $3
         WHERE source.id = $1 AND origin.id = $2
           AND (origin.user_low = $4 OR origin.user_high = $4)
           AND (target.user_low = $4 OR target.user_high = $4)
           AND source.deleted_at IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM user_blocks b
             WHERE (b.blocker_user_id = $4 AND b.blocked_user_id = CASE WHEN target.user_low = $4 THEN target.user_high ELSE target.user_low END)
                OR (b.blocked_user_id = $4 AND b.blocker_user_id = CASE WHEN target.user_low = $4 THEN target.user_high ELSE target.user_low END)
           )
         RETURNING id, sender_user_id AS "senderUserId", body, created_at AS "createdAt",
                   forwarded_from_message_id AS "forwardedFromMessageId"`,
        [messageId, chatId, targetChatId, req.user.id]
      );
      if (!result.rows[0]) return res.status(404).json({ error: "message_or_target_not_found" });
      await pool.query("UPDATE conversations SET last_message_at = NOW() WHERE id = $1", [targetChatId]);
      try { onMessage({ chatId: targetChatId, message: result.rows[0] }); } catch {}
      res.status(201).json({ message: result.rows[0] });
    } catch (error) { next(error); }
  });

  app.get("/v1/users/:username/block", requireAuth, async (req, res, next) => {
    const username = String(req.params.username ?? "").trim().toLowerCase();
    if (!/^[a-z0-9_]{3,32}$/.test(username)) return res.status(400).json({ error: "invalid_username" });
    try {
      const result = await pool.query(
        `SELECT EXISTS (
           SELECT 1 FROM user_blocks b JOIN users target ON target.id = b.blocked_user_id
           WHERE b.blocker_user_id = $1 AND target.username = $2
         ) AS blocked
         FROM users WHERE username = $2`,
        [req.user.id, username]
      );
      if (!result.rows[0]) return res.status(404).json({ error: "user_not_found" });
      res.json({ blocked: result.rows[0].blocked === true });
    } catch (error) { next(error); }
  });

  app.post("/v1/users/:username/block", requireAuth, async (req, res, next) => {
    const username = String(req.params.username ?? "").trim().toLowerCase();
    if (!/^[a-z0-9_]{3,32}$/.test(username)) return res.status(400).json({ error: "invalid_username" });
    try {
      const target = await pool.query("SELECT id FROM users WHERE username = $1", [username]);
      if (!target.rows[0]) return res.status(404).json({ error: "user_not_found" });
      if (target.rows[0].id === req.user.id) return res.status(400).json({ error: "cannot_block_self" });
      await pool.query(
        "INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [req.user.id, target.rows[0].id]
      );
      res.json({ blocked: true, username });
    } catch (error) { next(error); }
  });

  app.delete("/v1/users/:username/block", requireAuth, async (req, res, next) => {
    const username = String(req.params.username ?? "").trim().toLowerCase();
    if (!/^[a-z0-9_]{3,32}$/.test(username)) return res.status(400).json({ error: "invalid_username" });
    try {
      const result = await pool.query(
        "DELETE FROM user_blocks b USING users u WHERE b.blocker_user_id = $1 AND b.blocked_user_id = u.id AND u.username = $2",
        [req.user.id, username]
      );
      res.json({ blocked: false, removed: result.rowCount ?? 0 });
    } catch (error) { next(error); }
  });

  app.post("/v1/chats/:chatId/messages/:messageId/report", requireAuth, messageLimiter, async (req, res, next) => {
    const { chatId, messageId } = req.params;
    const reason = String(req.body?.reason ?? "other");
    const allowedReasons = new Set(["spam", "harassment", "impersonation", "other"]);
    const details = typeof req.body?.details === "string" ? req.body.details.trim().slice(0, 500) : "";
    if (!conversationIdPattern.test(chatId) || !conversationIdPattern.test(messageId) || !allowedReasons.has(reason)) {
      return res.status(400).json({ error: "invalid_report" });
    }
    try {
      const result = await pool.query(
        `INSERT INTO message_reports (reporter_user_id, message_id, reason, details)
         SELECT $1, m.id, $4, $5 FROM messages m
         JOIN conversations c ON c.id = m.conversation_id
         WHERE m.id = $2 AND c.id = $3 AND (c.user_low = $1 OR c.user_high = $1)
           AND m.sender_user_id <> $1
         ON CONFLICT (reporter_user_id, message_id) DO NOTHING
         RETURNING id`,
        [req.user.id, messageId, chatId, reason, details]
      );
      if (!result.rows[0]) return res.status(404).json({ error: "report_not_created" });
      res.status(201).json({ reported: true });
    } catch (error) { next(error); }
  });

  app.get("/v1/me/privacy/read-receipts", requireAuth, async (req, res, next) => {
    try {
      const result = await pool.query("SELECT read_receipts_enabled AS enabled FROM users WHERE id = $1", [req.user.id]);
      res.json({ enabled: result.rows[0]?.enabled !== false });
    } catch (error) { next(error); }
  });

  app.put("/v1/me/privacy/read-receipts", requireAuth, async (req, res, next) => {
    if (typeof req.body?.enabled !== "boolean") return res.status(400).json({ error: "invalid_setting" });
    try {
      const result = await pool.query(
        "UPDATE users SET read_receipts_enabled = $1 WHERE id = $2 RETURNING read_receipts_enabled AS enabled",
        [req.body.enabled, req.user.id]
      );
      res.json({ enabled: result.rows[0]?.enabled === true });
    } catch (error) { next(error); }
  });




  // Ghostgram Stars are an internal app currency, not Telegram Stars or cash.
  app.get("/v1/me/stars", requireAuth, async (req, res, next) => {
    try {
      await pool.query(
        "INSERT INTO star_wallets (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING",
        [req.user.id]
      );
      const result = await pool.query(
        'SELECT balance, updated_at AS "updatedAt" FROM star_wallets WHERE user_id = $1',
        [req.user.id]
      );
      const balance = Number(result.rows[0]?.balance ?? 0);
      if (!Number.isSafeInteger(balance) || balance < 0) {
        throw new Error("Invalid Ghostgram Stars balance stored in database");
      }
      res.json({ currency: "GHOSTGRAM_STARS", balance, updatedAt: result.rows[0]?.updatedAt });
    } catch (error) {
      next(error);
    }
  });

  // Credits are deliberately admin-only for now. Never accept client-supplied
  // balance changes: a future shop must debit and ledger in one DB transaction.
  app.post("/v1/admin/stars/grant", adminLimiter, requireAdmin, async (req, res, next) => {
    const username = String(req.body?.username ?? "").trim().toLowerCase();
    const amount = req.body?.amount;
    const description = String(req.body?.description ?? "Admin grant").trim().slice(0, 160);
    if (!/^[a-z0-9_]{3,32}$/.test(username) || !Number.isSafeInteger(amount) || amount < 1 || amount > 1000000) {
      return res.status(400).json({ error: "invalid_star_grant" });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query("BEGIN");
      const userResult = await client.query("SELECT id, username FROM users WHERE username = $1 FOR UPDATE", [username]);
      const user = userResult.rows[0];
      if (!user) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "user_not_found" });
      }
      const walletResult = await client.query(
        `INSERT INTO star_wallets (user_id, balance) VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE
           SET balance = star_wallets.balance + EXCLUDED.balance, updated_at = NOW()
           WHERE star_wallets.balance <= $3
         RETURNING balance`,
        [user.id, amount, Number.MAX_SAFE_INTEGER - amount]
      );
      if (!walletResult.rows[0]) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "star_balance_limit_reached" });
      }
      const balance = Number(walletResult.rows[0].balance);
      if (!Number.isSafeInteger(balance)) {
        throw new Error("Ghostgram Stars balance exceeded JavaScript safe integer range");
      }
      await client.query(
        `INSERT INTO star_transactions (user_id, amount, balance_after, transaction_type, description)
         VALUES ($1, $2, $3, 'admin_grant', $4)`,
        [user.id, amount, balance, description]
      );
      await client.query("COMMIT");
      res.status(201).json({ granted: amount, currency: "GHOSTGRAM_STARS", username: user.username, balance });
    } catch (error) {
      if (client) {
        try { await client.query("ROLLBACK"); } catch {}
      }
      next(error);
    } finally {
      client?.release();
    }
  });


  // Ghostgram NFTs are app-owned digital collectibles. They are not blockchain tokens.
  app.get("/v1/nfts/collections", async (_req, res, next) => {
    try {
      const result = await pool.query(
        `SELECT c.slug, c.title, c.description, c.rarity,
                c.image_key AS "imageKey", c.max_supply AS "maxSupply",
                c.model_key AS "modelKey", c.backdrop_key AS "backdropKey",
                c.symbol_key AS "symbolKey", c.pattern_key AS "patternKey",
                c.traits AS attributes,
                COUNT(i.id)::int AS "mintedCount"
         FROM nft_collections c
         LEFT JOIN nft_items i ON i.collection_id = c.id
         GROUP BY c.id
         ORDER BY CASE c.rarity WHEN 'common' THEN 1 WHEN 'rare' THEN 2 WHEN 'epic' THEN 3 ELSE 4 END, c.title`
      );
      res.json({ collections: result.rows.map(collection => ({
        ...collection,
        remainingSupply: collection.maxSupply == null ? null : Math.max(0, collection.maxSupply - collection.mintedCount)
      })) });
    } catch (error) {
      next(error);
    }
  });

  app.get("/v1/me/nfts", requireAuth, async (req, res, next) => {
    try {
      const result = await pool.query(
        `SELECT i.id, c.slug AS "collectionSlug", c.title AS "collectionTitle",
                c.rarity, c.image_key AS "imageKey", i.token_number AS "tokenNumber",
                i.metadata, i.minted_at AS "mintedAt"
         FROM nft_items i
         JOIN nft_collections c ON c.id = i.collection_id
         WHERE i.owner_user_id = $1
         ORDER BY i.minted_at DESC, c.slug, i.token_number`,
        [req.user.id]
      );
      res.json({ nfts: result.rows });
    } catch (error) {
      next(error);
    }
  });

  app.post("/v1/me/nfts/:nftId/transfer", requireAuth, async (req, res, next) => {
    const targetUsername = String(req.body?.username ?? "").trim().toLowerCase();
    if (!/^[a-z0-9_]{3,32}$/.test(targetUsername)) {
      return res.status(400).json({ error: "invalid_recipient" });
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.nftId)) {
      return res.status(400).json({ error: "invalid_nft_id" });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query("BEGIN");
      const itemResult = await client.query(
        `SELECT i.id, i.owner_user_id, i.token_number, c.slug, c.title
         FROM nft_items i JOIN nft_collections c ON c.id = i.collection_id
         WHERE i.id = $1 FOR UPDATE OF i`,
        [req.params.nftId]
      );
      const item = itemResult.rows[0];
      if (!item || item.owner_user_id !== req.user.id) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "nft_not_found" });
      }

      const recipientResult = await client.query(
        "SELECT id, username FROM users WHERE username = $1",
        [targetUsername]
      );
      const recipient = recipientResult.rows[0];
      if (!recipient) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "recipient_not_found" });
      }
      if (recipient.id === req.user.id) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "cannot_transfer_to_self" });
      }

      await client.query("UPDATE nft_items SET owner_user_id = $1 WHERE id = $2", [recipient.id, item.id]);
      await client.query(
        "INSERT INTO nft_transfers (nft_item_id, from_user_id, to_user_id) VALUES ($1, $2, $3)",
        [item.id, req.user.id, recipient.id]
      );
      await client.query("COMMIT");
      res.json({
        transferred: true,
        nft: { id: item.id, collectionSlug: item.slug, collectionTitle: item.title, tokenNumber: item.token_number },
        recipient: recipient.username
      });
    } catch (error) {
      if (client) {
        try { await client.query("ROLLBACK"); } catch {}
      }
      next(error);
    } finally {
      client?.release();
    }
  });

  app.get("/v1/me/collectible-ids", requireAuth, async (req, res, next) => {
    try {
      const result = await pool.query(
        `SELECT number, assigned_at AS "assignedAt", TRUE AS active
         FROM collectible_ids
         WHERE owner_user_id = $1
         ORDER BY assigned_at DESC NULLS LAST, number`,
        [req.user.id]
      );
      res.json({ collectibleIds: result.rows });
    } catch (error) {
      next(error);
    }
  });

  app.get("/v1/gifts/catalog", async (_req, res, next) => {
    try {
      const result = await pool.query(
        "SELECT code, title, description, rarity, image_key AS \"imageKey\" FROM gifts ORDER BY CASE rarity WHEN 'common' THEN 1 WHEN 'rare' THEN 2 WHEN 'epic' THEN 3 ELSE 4 END, title"
      );
      res.json({ gifts: result.rows.length ? result.rows : starterGifts });
    } catch (error) {
      next(error);
    }
  });

  app.get("/v1/me/gifts", requireAuth, async (req, res, next) => {
    try {
      const result = await pool.query(
        `SELECT ug.id, g.code, g.title, g.rarity, g.image_key AS "imageKey",
                ug.serial_number AS "serialNumber", ug.acquired_at AS "acquiredAt"
         FROM user_gifts ug JOIN gifts g ON g.id = ug.gift_id
         WHERE ug.owner_user_id = $1 ORDER BY ug.acquired_at DESC`,
        [req.user.id]
      );
      res.json({ gifts: result.rows });
    } catch (error) {
      next(error);
    }
  });


  // Deterministic gift crafting: three owned gifts of one rarity become one
  // randomly selected gift of the next rarity. Legendary gifts cannot be upgraded.
  const craftLimiter = rateLimit({ windowMs: 60 * 1000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false, keyGenerator: privacyPreservingIpKey });
  app.post("/v1/me/gifts/craft", requireAuth, craftLimiter, async (req, res, next) => {
    const inputRarity = String(req.body?.rarity ?? "").trim().toLowerCase();
    const nextRarity = { common: "rare", rare: "epic", epic: "legendary" }[inputRarity];
    if (!nextRarity) {
      return res.status(400).json({ error: "invalid_craft_rarity", allowed: ["common", "rare", "epic"] });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query("BEGIN");
      const materials = await client.query(
        `SELECT ug.id, ug.gift_id
         FROM user_gifts ug
         JOIN gifts g ON g.id = ug.gift_id
         WHERE ug.owner_user_id = $1 AND g.rarity = $2
         ORDER BY ug.acquired_at ASC, ug.id ASC
         LIMIT 3
         FOR UPDATE OF ug`,
        [req.user.id, inputRarity]
      );
      if (materials.rows.length < 3) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          error: "insufficient_gifts",
          required: 3,
          available: materials.rows.length,
          rarity: inputRarity
        });
      }

      const outputResult = await client.query(
        "SELECT id, code, title, rarity, image_key AS \"imageKey\" FROM gifts WHERE rarity = $1 ORDER BY random() LIMIT 1",
        [nextRarity]
      );
      const outputGift = outputResult.rows[0];
      if (!outputGift) {
        await client.query("ROLLBACK");
        return res.status(503).json({ error: "craft_recipe_unavailable" });
      }

      const consumedIds = materials.rows.map(row => row.id);
      const deleted = await client.query(
        "DELETE FROM user_gifts WHERE owner_user_id = $1 AND id = ANY($2::uuid[]) RETURNING id",
        [req.user.id, consumedIds]
      );
      if (deleted.rows.length !== 3) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "craft_materials_changed" });
      }

      const serial = await client.query("SELECT nextval('ghostgram_gift_serial_seq') AS next");
      const created = await client.query(
        "INSERT INTO user_gifts (owner_user_id, gift_id, serial_number, source) VALUES ($1, $2, $3, 'craft') RETURNING id, serial_number AS \"serialNumber\"",
        [req.user.id, outputGift.id, serial.rows[0].next]
      );
      await client.query(
        `INSERT INTO gift_crafts (user_id, input_rarity, consumed_instance_ids, output_gift_id, output_serial_number)
         VALUES ($1, $2, $3::uuid[], $4, $5)`,
        [req.user.id, inputRarity, consumedIds, outputGift.id, created.rows[0].serialNumber]
      );
      await client.query("COMMIT");
      res.status(201).json({
        consumed: 3,
        fromRarity: inputRarity,
        toRarity: nextRarity,
        crafted: {
          id: created.rows[0].id,
          code: outputGift.code,
          title: outputGift.title,
          rarity: outputGift.rarity,
          imageKey: outputGift.imageKey,
          serialNumber: created.rows[0].serialNumber
        }
      });
    } catch (error) {
      if (client) {
        try { await client.query("ROLLBACK"); } catch {}
      }
      next(error);
    } finally {
      client?.release();
    }
  });

  app.post("/v1/me/gifts/:instanceId/transfer", requireAuth, async (req, res, next) => {
    const targetUsername = String(req.body?.username ?? "").trim().toLowerCase();
    if (!/^[a-z0-9_]{3,32}$/.test(targetUsername)) {
      return res.status(400).json({ error: "invalid_recipient" });
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.instanceId)) {
      return res.status(400).json({ error: "invalid_gift_id" });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query("BEGIN");
      const giftResult = await client.query(
        `SELECT ug.id, ug.owner_user_id, ug.serial_number, g.code, g.title
         FROM user_gifts ug JOIN gifts g ON g.id = ug.gift_id
         WHERE ug.id = $1 FOR UPDATE OF ug`,
        [req.params.instanceId]
      );
      const gift = giftResult.rows[0];
      if (!gift || gift.owner_user_id !== req.user.id) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "gift_not_found" });
      }

      const recipientResult = await client.query("SELECT id, username FROM users WHERE username = $1", [targetUsername]);
      const recipient = recipientResult.rows[0];
      if (!recipient) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "recipient_not_found" });
      }
      if (recipient.id === req.user.id) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "cannot_transfer_to_self" });
      }

      await client.query("UPDATE user_gifts SET owner_user_id = $1 WHERE id = $2", [recipient.id, gift.id]);
      await client.query(
        "INSERT INTO gift_transfers (gift_instance_id, from_user_id, to_user_id) VALUES ($1, $2, $3)",
        [gift.id, req.user.id, recipient.id]
      );
      await client.query("COMMIT");
      res.json({ transferred: true, gift: { id: gift.id, code: gift.code, title: gift.title, serialNumber: gift.serial_number }, recipient: recipient.username });
    } catch (error) {
      if (client) {
        try { await client.query("ROLLBACK"); } catch {}
      }
      next(error);
    } finally {
      client?.release();
    }
  });


  app.get("/v1/me/premium", requireAuth, async (req, res, next) => {
    try {
      const result = await pool.query(
        'SELECT expires_at AS "expiresAt" FROM premium_entitlements WHERE user_id = $1',
        [req.user.id]
      );
      const expiresAt = result.rows[0]?.expiresAt ?? null;
      const active = !!expiresAt && new Date(expiresAt).getTime() > Date.now();
      res.json({ active, expiresAt });
    } catch (error) {
      next(error);
    }
  });

  app.post("/v1/admin/premium/grant", adminLimiter, requireAdmin, async (req, res, next) => {
    const username = String(req.body?.username ?? "").trim().toLowerCase();
    const days = req.body?.days ?? 30;
    if (!/^[a-z0-9_]{3,32}$/.test(username) || !Number.isInteger(days) || days < 1 || days > 3650) {
      return res.status(400).json({ error: "invalid_premium_grant" });
    }
    let client;
    try {
      client = await pool.connect();
      await client.query("BEGIN");
      const userResult = await client.query(
        "SELECT id, username FROM users WHERE username = $1 FOR UPDATE",
        [username]
      );
      const user = userResult.rows[0];
      if (!user) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "user_not_found" });
      }
      const result = await client.query(
        `INSERT INTO premium_entitlements (user_id, expires_at, granted_by)
         VALUES ($1, NOW() + ($2 * INTERVAL '1 day'), 'admin')
         ON CONFLICT (user_id) DO UPDATE
           SET expires_at = GREATEST(premium_entitlements.expires_at, NOW()) + ($2 * INTERVAL '1 day'),
               granted_by = 'admin',
               updated_at = NOW()
         RETURNING expires_at AS "expiresAt"`,
        [user.id, days]
      );
      await client.query("COMMIT");
      res.status(201).json({ granted: true, username: user.username, days, expiresAt: result.rows[0].expiresAt });
    } catch (error) {
      if (client) {
        try { await client.query("ROLLBACK"); } catch {}
      }
      next(error);
    } finally {
      client?.release();
    }
  });

  app.post("/v1/admin/premium/revoke", adminLimiter, requireAdmin, async (req, res, next) => {
    const username = String(req.body?.username ?? "").trim().toLowerCase();
    if (!/^[a-z0-9_]{3,32}$/.test(username)) return res.status(400).json({ error: "invalid_username" });
    try {
      const userResult = await pool.query("SELECT id, username FROM users WHERE username = $1", [username]);
      const user = userResult.rows[0];
      if (!user) return res.status(404).json({ error: "user_not_found" });
      const result = await pool.query("DELETE FROM premium_entitlements WHERE user_id = $1 RETURNING user_id", [user.id]);
      res.json({ revoked: result.rowCount > 0, username: user.username });
    } catch (error) {
      next(error);
    }
  });

  const callIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const callLimiter = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, keyGenerator: privacyPreservingIpKey });
  const callSignalLimiter = rateLimit({ windowMs: 60 * 1000, limit: 180, standardHeaders: "draft-7", legacyHeaders: false, keyGenerator: privacyPreservingIpKey });
  const callPollLimiter = rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false, keyGenerator: privacyPreservingIpKey });
  const expireRingingCalls = () => pool.query("UPDATE calls SET status = 'missed', ended_at = NOW() WHERE status = 'ringing' AND created_at < NOW() - INTERVAL '60 seconds'");

  app.post("/v1/calls", requireAuth, callLimiter, async (req, res, next) => {
    const recipientKey = String(req.body?.recipient ?? req.body?.username ?? "").trim().toLowerCase();
    const mediaType = req.body?.mediaType ?? "audio";
    if (!/^(?:[a-z0-9_]{3,32}|\+[0-9]{1,3} [0-9 ]{4,20})$/.test(recipientKey) ||
        !["audio", "video"].includes(mediaType)) {
      return res.status(400).json({ error: "invalid_call_request" });
    }
    try {
      await expireRingingCalls();
      const recipientResult = await pool.query(
        "SELECT id, username FROM users WHERE lower(username) = $1 OR lower(ghostgram_id) = $1 LIMIT 1",
        [recipientKey]
      );
      const recipient = recipientResult.rows[0];
      if (!recipient) return res.status(404).json({ error: "recipient_not_found" });
      if (recipient.id === req.user.id) return res.status(400).json({ error: "cannot_call_self" });
      // Lock both participants in a stable order before checking availability.
      // This prevents two simultaneous requests from placing overlapping calls.
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "SELECT id FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE",
          [[req.user.id, recipient.id]]
        );
        const blocked = await client.query(
          "SELECT 1 FROM user_blocks WHERE (blocker_user_id = $1 AND blocked_user_id = $2) OR (blocker_user_id = $2 AND blocked_user_id = $1) LIMIT 1",
          [req.user.id, recipient.id]
        );
        if (blocked.rows[0]) {
          await client.query("ROLLBACK");
          return res.status(403).json({ error: "call_blocked" });
        }
        const active = await client.query(
          "SELECT id FROM calls WHERE status IN ('ringing', 'accepted') AND (caller_user_id IN ($1, $2) OR callee_user_id IN ($1, $2)) LIMIT 1",
          [req.user.id, recipient.id]
        );
        if (active.rows[0]) {
          await client.query("ROLLBACK");
          return res.status(409).json({ error: "user_busy" });
        }
        const result = await client.query(
          `INSERT INTO calls (caller_user_id, callee_user_id, media_type)
           VALUES ($1, $2, $3)
           RETURNING id, media_type AS "mediaType", status, created_at AS "createdAt"`,
          [req.user.id, recipient.id, mediaType]
        );
        await client.query("COMMIT");
        res.status(201).json({ call: { ...result.rows[0], recipient: recipient.username } });
      } catch (transactionError) {
        try { await client.query("ROLLBACK"); } catch {}
        throw transactionError;
      } finally {
        client.release();
      }
    } catch (error) {
      next(error);
    }
  });

  app.get("/v1/calls/active", requireAuth, callPollLimiter, async (req, res, next) => {
    try {
      await expireRingingCalls();
      const result = await pool.query(
        `SELECT c.id, c.media_type AS "mediaType", c.status,
                c.caller_user_id AS "callerUserId", c.callee_user_id AS "calleeUserId",
                caller.username AS "callerUsername", callee.username AS "calleeUsername",
                c.created_at AS "createdAt", c.answered_at AS "answeredAt"
         FROM calls c
         JOIN users caller ON caller.id = c.caller_user_id
         JOIN users callee ON callee.id = c.callee_user_id
         WHERE (c.caller_user_id = $1 OR c.callee_user_id = $1)
           AND c.status IN ('ringing', 'accepted')
         ORDER BY c.created_at DESC LIMIT 1`,
        [req.user.id]
      );
      res.json({ call: result.rows[0] ?? null });
    } catch (error) {
      next(error);
    }
  });

  app.post("/v1/calls/:callId/accept", requireAuth, callLimiter, async (req, res, next) => {
    if (!callIdPattern.test(req.params.callId)) return res.status(400).json({ error: "invalid_call_id" });
    try {
      const result = await pool.query(
        `UPDATE calls SET status = 'accepted', answered_at = NOW()
         WHERE id = $1 AND callee_user_id = $2 AND status = 'ringing'
         RETURNING id, status, answered_at AS "answeredAt"`,
        [req.params.callId, req.user.id]
      );
      if (!result.rows[0]) return res.status(409).json({ error: "call_not_ringing_or_not_recipient" });
      res.json({ call: result.rows[0] });
    } catch (error) {
      next(error);
    }
  });

  app.post("/v1/calls/:callId/decline", requireAuth, callLimiter, async (req, res, next) => {
    if (!callIdPattern.test(req.params.callId)) return res.status(400).json({ error: "invalid_call_id" });
    try {
      const result = await pool.query(
        `UPDATE calls SET status = 'declined', ended_at = NOW()
         WHERE id = $1 AND callee_user_id = $2 AND status = 'ringing'
         RETURNING id, status`,
        [req.params.callId, req.user.id]
      );
      if (!result.rows[0]) return res.status(409).json({ error: "call_not_ringing_or_not_recipient" });
      res.json({ call: result.rows[0] });
    } catch (error) {
      next(error);
    }
  });

  app.post("/v1/calls/:callId/end", requireAuth, callLimiter, async (req, res, next) => {
    if (!callIdPattern.test(req.params.callId)) return res.status(400).json({ error: "invalid_call_id" });
    try {
      const result = await pool.query(
        `UPDATE calls SET status = 'ended', ended_at = NOW()
         WHERE id = $1 AND (caller_user_id = $2 OR callee_user_id = $2)
           AND status IN ('ringing', 'accepted')
         RETURNING id, status`,
        [req.params.callId, req.user.id]
      );
      if (!result.rows[0]) return res.status(404).json({ error: "active_call_not_found" });
      res.json({ call: result.rows[0] });
    } catch (error) {
      next(error);
    }
  });

  app.post("/v1/calls/:callId/signals", requireAuth, callSignalLimiter, async (req, res, next) => {
    if (!callIdPattern.test(req.params.callId)) return res.status(400).json({ error: "invalid_call_id" });
    const kind = req.body?.kind;
    const payload = req.body?.payload;
    if (!["offer", "answer", "ice"].includes(kind) || !payload || typeof payload !== "object" || Array.isArray(payload)) {
      return res.status(400).json({ error: "invalid_call_signal" });
    }
    let serialized;
    try { serialized = JSON.stringify(payload); } catch { return res.status(400).json({ error: "invalid_call_signal" }); }
    if (Buffer.byteLength(serialized, "utf8") > 16000) return res.status(413).json({ error: "call_signal_too_large" });
    if (kind === "ice" && (typeof payload.candidate !== "string" || payload.candidate.length > 4096 ||
        !Number.isInteger(payload.sdpMLineIndex) || payload.sdpMLineIndex < 0 ||
        (payload.sdpMid !== null && payload.sdpMid !== undefined && typeof payload.sdpMid !== "string"))) {
      return res.status(400).json({ error: "invalid_ice_candidate" });
    }
    if (kind !== "ice" && (typeof payload.sdp !== "string" || payload.sdp.length > 15000)) {
      return res.status(400).json({ error: "invalid_session_description" });
    }
    try {
      const call = await pool.query(
        `SELECT id FROM calls
         WHERE id = $1 AND status IN ('ringing', 'accepted')
           AND (($3 = 'offer' AND caller_user_id = $2)
             OR ($3 = 'answer' AND callee_user_id = $2)
             OR ($3 = 'ice' AND (caller_user_id = $2 OR callee_user_id = $2)))`,
        [req.params.callId, req.user.id, kind]
      );
      if (!call.rows[0]) return res.status(404).json({ error: "active_call_not_found" });
      const result = await pool.query(
        `INSERT INTO call_signals (call_id, sender_user_id, kind, payload)
         VALUES ($1, $2, $3, $4::jsonb) RETURNING id`,
        [req.params.callId, req.user.id, kind, serialized]
      );
      res.status(201).json({ accepted: true, signalId: result.rows[0].id });
    } catch (error) {
      next(error);
    }
  });

  app.get("/v1/calls/:callId/signals", requireAuth, callPollLimiter, async (req, res, next) => {
    if (!callIdPattern.test(req.params.callId)) return res.status(400).json({ error: "invalid_call_id" });
    const after = req.query.after === undefined ? 0 : Number(req.query.after);
    if (!Number.isSafeInteger(after) || after < 0) return res.status(400).json({ error: "invalid_signal_cursor" });
    try {
      const membership = await pool.query(
        "SELECT id FROM calls WHERE id = $1 AND (caller_user_id = $2 OR callee_user_id = $2)",
        [req.params.callId, req.user.id]
      );
      if (!membership.rows[0]) return res.status(404).json({ error: "call_not_found" });
      const result = await pool.query(
        `SELECT id, kind, payload, created_at AS "createdAt"
         FROM call_signals
         WHERE call_id = $1 AND sender_user_id <> $2 AND id > $3
         ORDER BY id ASC LIMIT 100`,
        [req.params.callId, req.user.id, after]
      );
      res.json({ signals: result.rows });
    } catch (error) {
      next(error);
    }
  });

  app.post("/v1/admin/collectible-ids/assign", adminLimiter, requireAdmin, async (req, res, next) => {
    try {
      const username = String(req.body?.username ?? "").trim().toLowerCase();
      const number = String(req.body?.number ?? "").trim();
      if (!/^[a-z0-9_]{3,32}$/.test(username) || !isCollectibleId(number)) {
        return res.status(400).json({ error: "invalid_assignment" });
      }

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const userResult = await client.query(
          "SELECT id, username, ghostgram_id FROM users WHERE username = $1 FOR UPDATE",
          [username]
        );
        const user = userResult.rows[0];
        if (!user) {
          await client.query("ROLLBACK");
          return res.status(404).json({ error: "user_not_found" });
        }
        // Reserve atomically. The WHERE clause prevents a concurrent admin
        // request from stealing a number after both requests observed it as free.
        const reservation = await client.query(
          `INSERT INTO collectible_ids (number, owner_user_id, assigned_at, assigned_by)
           VALUES ($1, $2, NOW(), 'admin')
           ON CONFLICT (number) DO UPDATE
             SET owner_user_id = EXCLUDED.owner_user_id,
                 assigned_at = NOW(),
                 assigned_by = 'admin'
             WHERE collectible_ids.owner_user_id IS NULL
                OR collectible_ids.owner_user_id = EXCLUDED.owner_user_id
           RETURNING number`,
          [number, user.id]
        );
        if (!reservation.rows[0]) {
          await client.query("ROLLBACK");
          return res.status(409).json({ error: "number_already_assigned" });
        }
        await client.query(
          `INSERT INTO collectible_id_assignments (number, owner_user_id, username_snapshot, assigned_by)
           VALUES ($1, $2, $3, 'admin')`,
          [number, user.id, user.username]
        );
        // A collectible ID is an additional login alias; it must not replace the
        // account's permanent +1/+44 virtual ID.
        await client.query("COMMIT");
        res.json({ assigned: true, username: user.username, collectibleId: number, ghostgramId: user.ghostgram_id });
      } catch (error) {
        await client.query("ROLLBACK");
        if (error.code === "23505") return res.status(409).json({ error: "number_already_in_use" });
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      next(error);
    }
  });

  app.get("/v1/admin/collectible-ids/:number/history", adminLimiter, requireAdmin, async (req, res, next) => {
    try {
      const number = String(req.params.number ?? "").trim();
      if (!isCollectibleId(number)) return res.status(400).json({ error: "invalid_collectible_id" });
      const result = await pool.query(
        `SELECT number, owner_user_id AS "ownerUserId",
                username_snapshot AS "username", assigned_by AS "assignedBy",
                assigned_at AS "assignedAt"
         FROM collectible_id_assignments
         WHERE number = $1
         ORDER BY assigned_at DESC, id DESC`,
        [number]
      );
      res.json({ number, assignments: result.rows });
    } catch (error) {
      next(error);
    }
  });

  app.post("/v1/admin/nfts/mint", adminLimiter, requireAdmin, async (req, res, next) => {
    const username = String(req.body?.username ?? "").trim().toLowerCase();
    const collectionSlug = String(req.body?.collectionSlug ?? "").trim().toLowerCase();
    const quantity = req.body?.quantity ?? 1;
    if (!/^[a-z0-9_]{3,32}$/.test(username) ||
        !/^[a-z0-9-]{2,48}$/.test(collectionSlug) ||
        !Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      return res.status(400).json({ error: "invalid_mint" });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query("BEGIN");
      const userResult = await client.query("SELECT id, username FROM users WHERE username = $1", [username]);
      const user = userResult.rows[0];
      if (!user) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "user_not_found" });
      }
      const collectionResult = await client.query(
        `SELECT id, slug, title, rarity, max_supply AS "maxSupply",
                model_key AS "modelKey", backdrop_key AS "backdropKey",
                symbol_key AS "symbolKey", pattern_key AS "patternKey", traits
         FROM nft_collections WHERE slug = $1 FOR UPDATE`,
        [collectionSlug]
      );
      const collection = collectionResult.rows[0];
      if (!collection) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "collection_not_found" });
      }
      const countResult = await client.query(
        "SELECT COUNT(*)::int AS count, COALESCE(MAX(token_number), 0)::int AS \"maxTokenNumber\" FROM nft_items WHERE collection_id = $1",
        [collection.id]
      );
      const mintedCount = countResult.rows[0].count;
      const maxTokenNumber = countResult.rows[0].maxTokenNumber;
      if (collection.maxSupply !== null && mintedCount + quantity > collection.maxSupply) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "collection_supply_exceeded", remaining: Math.max(0, collection.maxSupply - mintedCount) });
      }

      const minted = [];
      for (let index = 0; index < quantity; index++) {
        const tokenNumber = maxTokenNumber + index + 1;
        const metadata = {
          modelKey: collection.modelKey,
          backdropKey: collection.backdropKey,
          symbolKey: collection.symbolKey,
          patternKey: collection.patternKey,
          attributes: collection.traits || [],
          edition: tokenNumber
        };
        const inserted = await client.query(
          `INSERT INTO nft_items (collection_id, token_number, owner_user_id, minted_by, metadata)
           VALUES ($1, $2, $3, 'admin', $4::jsonb)
           RETURNING id, token_number AS "tokenNumber", minted_at AS "mintedAt", metadata`,
          [collection.id, tokenNumber, user.id, JSON.stringify(metadata)]
        );
        minted.push(inserted.rows[0]);
      }
      await client.query("COMMIT");
      res.status(201).json({
        minted,
        owner: user.username,
        collection: {
          slug: collection.slug, title: collection.title, rarity: collection.rarity,
          modelKey: collection.modelKey, backdropKey: collection.backdropKey,
          symbolKey: collection.symbolKey, patternKey: collection.patternKey
        }
      });
    } catch (error) {
      if (client) {
        try { await client.query("ROLLBACK"); } catch {}
      }
      next(error);
    } finally {
      client?.release();
    }
  });

  // Mint every active NFT collection in one atomic operation.
  app.post("/v1/admin/nfts/mint-all", adminLimiter, requireAdmin, async (req, res, next) => {
    const username = String(req.body?.username ?? "").trim().toLowerCase();
    const quantity = req.body?.quantityPerCollection ?? 1;
    const expectedCollectionCount = req.body?.expectedCollectionCount;
    if (!/^[a-z0-9_]{3,32}$/.test(username) ||
        !Number.isInteger(quantity) || quantity < 1 || quantity > 20 ||
        !Number.isInteger(expectedCollectionCount) || expectedCollectionCount < 1 || expectedCollectionCount > 100) {
      return res.status(400).json({ error: "invalid_bulk_mint" });
    }
    let client;
    try {
      client = await pool.connect();
      await client.query("BEGIN");
      const userResult = await client.query("SELECT id, username FROM users WHERE username = $1 FOR UPDATE", [username]);
      const user = userResult.rows[0];
      if (!user) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "user_not_found" });
      }
      const collectionsResult = await client.query(
        `SELECT id, slug, title, rarity, max_supply AS "maxSupply",
                model_key AS "modelKey", backdrop_key AS "backdropKey",
                symbol_key AS "symbolKey", pattern_key AS "patternKey", traits
         FROM nft_collections ORDER BY slug FOR UPDATE`
      );
      const collections = collectionsResult.rows;
      if (collections.length !== expectedCollectionCount) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "collection_catalog_changed", expected: expectedCollectionCount, actual: collections.length });
      }
      const minted = [];
      for (const collection of collections) {
        const countResult = await client.query(
          'SELECT COUNT(*)::int AS count, COALESCE(MAX(token_number), 0)::int AS "maxTokenNumber" FROM nft_items WHERE collection_id = $1',
          [collection.id]
        );
        const mintedCount = countResult.rows[0].count;
        const maxTokenNumber = countResult.rows[0].maxTokenNumber;
        if (collection.maxSupply !== null && mintedCount + quantity > collection.maxSupply) {
          await client.query("ROLLBACK");
          return res.status(409).json({
            error: "collection_supply_exceeded",
            collection: collection.slug,
            remaining: Math.max(0, collection.maxSupply - mintedCount)
          });
        }
        for (let index = 0; index < quantity; index++) {
          const tokenNumber = maxTokenNumber + index + 1;
          const metadata = {
            modelKey: collection.modelKey,
            backdropKey: collection.backdropKey,
            symbolKey: collection.symbolKey,
            patternKey: collection.patternKey,
            attributes: collection.traits || [],
            edition: tokenNumber
          };
          const inserted = await client.query(
            `INSERT INTO nft_items (collection_id, token_number, owner_user_id, minted_by, metadata)
             VALUES ($1, $2, $3, 'admin', $4::jsonb)
             RETURNING id, token_number AS "tokenNumber", metadata`,
            [collection.id, tokenNumber, user.id, JSON.stringify(metadata)]
          );
          minted.push({
            ...inserted.rows[0],
            collectionSlug: collection.slug,
            collectionTitle: collection.title,
            rarity: collection.rarity
          });
        }
      }
      await client.query("COMMIT");
      res.status(201).json({
        owner: user.username,
        collectionsGranted: collections.length,
        quantityPerCollection: quantity,
        totalMinted: minted.length,
        minted
      });
    } catch (error) {
      if (client) { try { await client.query("ROLLBACK"); } catch {} }
      next(error);
    } finally {
      client?.release();
    }
  });

  app.post("/v1/admin/gifts/grant", adminLimiter, requireAdmin, async (req, res, next) => {
    const username = String(req.body?.username ?? "").trim().toLowerCase();
    const giftCode = String(req.body?.giftCode ?? "").trim();
    const quantity = req.body?.quantity ?? 1;
    if (!/^[a-z0-9_]{3,32}$/.test(username) ||
        !/^[a-z0-9-]{2,48}$/.test(giftCode) ||
        !Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      return res.status(400).json({ error: "invalid_grant" });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query("BEGIN");
      const userResult = await client.query(
        "SELECT id FROM users WHERE username = $1 FOR UPDATE",
        [username]
      );
      if (!userResult.rows[0]) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "user_not_found" });
      }
      const giftResult = await client.query(
        "SELECT id FROM gifts WHERE code = $1",
        [giftCode]
      );
      if (!giftResult.rows[0]) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "gift_not_found" });
      }

      const granted = [];
      for (let index = 0; index < quantity; index++) {
        const serial = await client.query("SELECT nextval('ghostgram_gift_serial_seq') AS next");
        const inserted = await client.query(
          "INSERT INTO user_gifts (owner_user_id, gift_id, serial_number) VALUES ($1, $2, $3) RETURNING id, serial_number",
          [userResult.rows[0].id, giftResult.rows[0].id, serial.rows[0].next]
        );
        granted.push(inserted.rows[0]);
      }
      await client.query("COMMIT");
      res.status(201).json({ granted });
    } catch (error) {
      if (client) {
        try { await client.query("ROLLBACK"); } catch {}
      }
      next(error);
    } finally {
      client?.release();
    }
  });

  // Keep unknown API paths machine-readable instead of returning Express' HTML 404 page.
  app.use((_req, res) => res.status(404).json({ error: "not_found" }));

  app.use((error, _req, res, _next) => {
    // Keep internal database details out of API responses while preserving
    // safe client-error status codes emitted by body-parser.
    console.error("Ghostgram request failed", { name: error.name, code: error.code ?? null });
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500
      ? error.status
      : 500;
    const code = status === 413
      ? "payload_too_large"
      : status === 400
        ? "invalid_request_body"
        : "internal_server_error";
    res.status(status).json({ error: code });
  });

  return app;
}
