# Initial privacy metadata audit

Status: static source review of the current Ghostgram server on `feature/ghostgram-e2ee`. This is not a penetration test, runtime capture, provider audit, or proof of anonymity.

## Scope inspected

- `ghostgram-server/src/app.js`
- `ghostgram-server/src/realtime.js`
- `ghostgram-server/src/maintenance.js`
- `ghostgram-server/src/index.js`
- `ghostgram-server/db/schema.sql`
- `docs/e2ee-architecture.md`

## Findings

### 1. WebSocket events disclose routing and activity metadata
Severity: privacy design concern; expected for the current routing model.

The realtime server authenticates each socket to a user account, tracks active sockets in memory by user ID, checks chat membership, and publishes events containing chat ID, message ID, sender user ID, and message creation time. Delivery receipts are persisted in the messages table.

Impact: the application server can associate active connections and message-delivery activity with account and conversation identifiers. This is not message-content access by itself, but it is metadata.

Required follow-up:
- Replace unnecessary identifiers in client-facing events with short-lived opaque references where practical.
- Review whether exact creation timestamps and sender identifiers are needed in every event.
- Keep authorization checks server-side; never trust opaque IDs as authorization.
- Define receipt behavior as a user-visible privacy setting before changing it.
- Do not claim that the server cannot infer communication relationships while it routes by account and conversation.

### 2. In-memory socket tracking is still account-linked
Severity: expected operational metadata.

The server maintains `clientsByUser` and WebSocket client tracking in memory to deliver realtime events and enforce connection limits. This state is not shown being written to the application database in the inspected code.

Required follow-up:
- Keep this state ephemeral and clear it on disconnect/shutdown.
- Do not add durable connection-history tables or device fingerprinting.
- Verify hosting/proxy access logs separately; application code does not control provider logs.

### 3. IP rate-limit key is pseudonymized, not anonymous
Severity: important wording and deployment limitation.

The API derives a process-local HMAC key and hashes `req.ip` for in-memory rate-limit buckets. This avoids storing the raw address in that limiter map, but the reverse proxy/hosting platform still handles network addresses and may keep its own logs. The app also configures trusted proxy behavior.

Required follow-up:
- Preserve proportionate rate limiting and verify proxy trust configuration against the actual deployment topology.
- Document provider-side retention.
- Do not describe this as IP hiding, IP rotation, or anonymity.

### 4. Message metadata and plaintext remain in the current data model
Severity: release blocker for E2EE claims.

The existing API reads and writes legacy `messages.body`, and the schema includes sender, conversation, creation, and delivery fields. Migration 011 only prepares nullable ciphertext columns; it does not switch the API or Android client to E2EE.

Required follow-up:
- Complete the Android/API E2EE integration before claiming message-content confidentiality.
- Review whether delivery timestamps and read receipts are necessary and configurable.
- Do not remove authorization/routing data until a replacement delivery design is proven.

### 5. Account and collectible records contain linkable identifiers
Severity: privacy product-design concern.

The current schema uses usernames and Ghostgram IDs, and collectible assignment/transfer records can associate account IDs, username snapshots, item IDs, and timestamps. These are not message contents, but they can reveal account relationships and activity.

Required follow-up:
- Document which collectible history must be public, private, or admin-only.
- Avoid exposing transfer histories by default.
- On account deletion, verify all related tables and backups against a documented retention policy.
- Consider whether public username snapshots are necessary after account deletion.

### 6. Call signaling retention needs a product decision
Severity: retention policy gap.

The maintenance job deletes call signaling rows older than seven days and keeps call history records. The appropriate retention depends on whether call history is a user-facing feature and what metadata it exposes.

Required follow-up:
- Document fields retained in calls and call_signals.
- Set an explicit retention purpose and user-facing control.
- Do not store SDP/ICE payloads longer than required for call setup and diagnostics.

## What this review did not establish

- Whether Render, PostgreSQL, DNS, CDN, push, email, or monitoring providers retain network metadata.
- Whether Android logs, local caches, analytics SDKs, backups, screenshots, or crash reports expose metadata.
- Whether all routes and migrations have been reviewed.
- Whether any production runtime behavior differs from the inspected source.
- Whether E2EE is implemented. It is not implemented in the inspected server/client baseline.

## Next engineering order

1. Inventory all API routes, database tables, WebSocket events, Android storage/logging, push payloads, and provider logs.
2. Remove unnecessary externally visible metadata from realtime events without weakening server-side authorization.
3. Define retention for call, collectible, delivery, and security records.
4. Implement reviewed E2EE end-to-end, then remove plaintext server paths only after client migration and tests.
5. Add automated tests that assert sensitive fields never appear in logs, push payloads, or E2EE server responses.
