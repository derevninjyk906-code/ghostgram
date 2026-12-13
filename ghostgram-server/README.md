# Ghostgram API (development)

This is the first independent backend slice for Ghostgram. It is separate from Telegram's MTProto API and owns its own accounts, virtual identifiers, gift catalog and user gift inventory.

## Current scope

- Account registration with username and password.
- Authenticated one-to-one chats with cursor-paginated history, inbox ordering, authenticated WebSocket delivery, delivery/read receipts, replies, forwards, reactions, message editing/deletion, blocking, reporting and read-receipt privacy controls.
- Login by username **or Ghostgram virtual ID** plus password.
- Automatically assigned internal virtual IDs in either the `+1 1234 5678` or `+44 1234 5678` display format.
- Admin-only assignment of collectible IDs such as `+888 8888`, with atomic conflict protection.
- Append-only assignment history with an admin-only lookup endpoint.
- Original Ghostgram gift catalog and per-user gift inventory.
- Deterministic gift crafting: three gifts of the same rarity are consumed to create one randomly selected gift of the next rarity (common → rare → epic → legendary); legendary gifts cannot be crafted further. Crafting is atomic and recorded in a history table.
- NFT-style digital collectibles with limited collection supplies, unique serial numbers, personal inventory and owner-to-owner transfers.
- Admin-only NFT minting and gift grants for development/testing.

Ghostgram NFTs are app-native digital collectibles with unique collection serial numbers and an ownership/transfer history. They are **not blockchain assets**, are not minted on a public chain, and have no cash value or external wallet support. The current API supports admin minting and in-app transfers only.

Ghostgram IDs are identifiers inside this app only. They are **not telephone numbers** and cannot receive calls or SMS. The `+888` namespace is reserved for collectible IDs assigned by an authorized administrator. The `+1` and `+44` prefixes are visual namespaces and do not route to telephone networks.

## Run locally

Requirements: Docker Engine and Docker Compose v2.

1. Copy `.env.example` to `.env`.
2. Generate three independent secrets with `openssl rand -hex 32`.
3. Put the first value in `POSTGRES_PASSWORD`, the second in `JWT_SECRET`, and the third in `ADMIN_API_KEY`. Keep the values private. The hex format avoids URL-encoding problems in the database connection string.
4. Start both services: `docker compose up -d --build`.
5. Check `http://localhost:8080/health`; the response must contain `ok: true`. The API port is bound to localhost by default; place a TLS reverse proxy in front before exposing it publicly.

The Compose stack starts PostgreSQL and the Ghostgram API. PostgreSQL data is kept in the `ghostgram_pgdata` volume. The API applies the base schema and migrations 002–008 automatically before it begins accepting requests, including when an existing database volume is reused. For local development without Docker, start PostgreSQL separately, set `DATABASE_URL` to its connection string (using the same database password), then run `npm install` and `npm run dev`. In Compose, the API's `DATABASE_URL` is generated from `POSTGRES_PASSWORD` and the internal database hostname.

## API

- `POST /v1/auth/register` — `{ "username": "demo", "password": "a-long-password" }`
- `POST /v1/auth/login` — `{ "login": "demo" | "+1 1234 5678" | "+44 1234 5678" | "+888 8888", "password": "..." }`
- `GET /v1/me` — requires `Authorization: Bearer <token>`
- `GET /v1/chats` — authenticated inbox with last message, last sender, timestamp and unread count.
- `POST /v1/chats` — open or create a direct chat by username or Ghostgram ID; body: `{ "username": "friend" }`.
- `GET /v1/chats/:chatId/messages` — latest 50 messages; pass `?before=<messageId>` to page backwards. Returns `hasMore` and `nextCursor`; marks received messages delivered and, when enabled, read.
- `POST /v1/chats/:chatId/messages` — send a message; body: `{ "body": "Hello", "replyToMessageId": "<optional-id>" }`; 1–4,000 characters.
- `PATCH /v1/chats/:chatId/messages/:messageId` or Android-compatible `POST /v1/chats/:chatId/messages/:messageId/edit` — edit your own message within 48 hours; `DELETE` on the base path soft-deletes your own message.
- `POST /v1/chats/:chatId/messages/:messageId/reactions` and `DELETE` on the reactions path — add/remove an emoji reaction. Android-compatible `POST .../reactions/remove` removes a reaction.
- `POST /v1/chats/:chatId/messages/:messageId/forward` — forward a visible message to another conversation; body: `{ "targetChatId": "<chat-id>" }`.
- `GET /v1/me/privacy/read-receipts` and `PUT` — read or update the authenticated account's read-receipt setting; body: `{ "enabled": true }`.
- `GET /v1/users/:username/block`, `POST`, and `DELETE` — inspect, block, or unblock a user.
- `POST /v1/chats/:chatId/messages/:messageId/report` — report a message with reason `spam`, `harassment`, `impersonation`, or `other`.
- `/v1/ws` — authenticated WebSocket. Send `{ "type": "subscribe", "chatId": "<chat-id>" }`; subscription is accepted only for conversation participants. New messages and message updates are delivered as events.
- `GET /v1/gifts/catalog`
- `GET /v1/me/gifts` — requires a bearer token; returns the signed-in user's gift inventory
- `GET /v1/nfts/collections` — lists NFT collections and minted supply
- `GET /v1/me/nfts` — lists NFTs owned by the signed-in account; requires a bearer token
- `POST /v1/me/nfts/:nftId/transfer` — transfers an owned NFT to another username; requires a bearer token; body: `{ "username": "friend" }`
- `POST /v1/admin/nfts/mint` — requires `X-Admin-Key`; body: `{ "username": "demo", "collectionSlug": "ghost-silver", "quantity": 1 }`
- `POST /v1/admin/nfts/mint-all` — atomically grants each collection; requires `X-Admin-Key`.
- `GET /v1/me/stars` — returns the authenticated account's internal Stars balance.
- `POST /v1/admin/stars/grant` — grants internal Stars; requires `X-Admin-Key`.
- `GET /v1/me/premium` — returns the authenticated account's Premium entitlement.
- `POST /v1/admin/premium/grant` and `POST /v1/admin/premium/revoke` — admin-only Premium entitlement management.
- `POST /v1/calls` and the `/v1/calls/:callId/*` routes — authenticated call setup, status and WebRTC signaling. Calls currently require foreground app use; reliable connectivity across restrictive networks still needs TURN and device testing.
- `GET /v1/me/collectible-ids` — lists collectible IDs owned by the signed-in account
- `POST /v1/me/gifts/:instanceId/transfer` — transfers an owned gift to another username; requires a bearer token; body: `{ "username": "friend" }`
- `POST /v1/admin/collectible-ids/assign` — requires `X-Admin-Key`; body: `{ "username": "demo", "number": "+888 8888" }`.
- `GET /v1/admin/collectible-ids/:number/history` — requires `X-Admin-Key`; returns the assignment audit history.
- `POST /v1/admin/gifts/grant` — requires `X-Admin-Key`; body: `{ "username": "demo", "giftCode": "silver-comet", "quantity": 1 }`

## Database migrations

For an existing Docker volume, apply migrations explicitly after updating the repository:

```sh
docker compose exec -T db psql -U ghostgram -d ghostgram -v ON_ERROR_STOP=1 < db/migrations/002_ghostgram_stars.sql
```

The migration is safe to re-run. Back up the database before applying migrations to a real installation. Apply the remaining migrations in numeric order as well: `003_ghostgram_messaging.sql`, `004_ghostgram_premium_calls.sql`, `005_gift_crafting.sql`, `006_nft_visual_metadata.sql`, `007_nft_collections_expansion.sql`, and `008_chat_controls.sql`. The current server startup applies these migrations automatically for the configured database.

For an existing database, also apply the direct-messaging migration:

```sh
docker compose exec -T db psql -U ghostgram -d ghostgram -v ON_ERROR_STOP=1 < db/migrations/003_ghostgram_messaging.sql
```

## Important

This is a development foundation, not a public production service. Before public deployment, put the API behind HTTPS (for example, a reverse proxy or managed platform), restrict database access, configure backups and monitoring, rotate secrets safely, strengthen admin identity/access controls, and run integration tests. The Compose file is a self-hosting starting point, not a hosted public endpoint. Do not put `ADMIN_API_KEY` in the Android app. Do not expose the admin key in the Android app or commit real secrets. The Android client contains a separate Ghostgram account flow, direct-chat inbox and message history, Premium status screen, gift gallery, personal gift/NFT inventory, and admin grant screens. The Android UI and server API still require end-to-end testing on a real device before production use.


## Ghostgram Stars (internal currency)

Ghostgram Stars are an app-owned balance and are separate from Telegram Stars.
The database stores each user's balance in `star_wallets` and an append-only
balance-change history in `star_transactions`.

- Authenticated balance: `GET /v1/me/stars` with a Bearer token.
- Trusted admin grant: `POST /v1/admin/stars/grant` with `X-Admin-Key` and
  JSON `{"username":"example","amount":100,"description":"Welcome bonus"}`.
- Grants are limited to 1–1,000,000 Stars per request and are committed with
  their ledger entry in one database transaction.
- There is intentionally no public/client-side mint endpoint, cash-out, or
  real-money purchase flow. A future gift shop must debit the wallet and write
  its ledger entry atomically on the server.


## Free test deployment (Render)

The repository includes a Render Blueprint at the repository root. To create a temporary test instance from this development branch:

1. Have a parent or guardian supervise the hosting-account setup and connect the GitHub repository through Render's dashboard.
2. In Render, create a new Blueprint from this repository and select the `feature/ghostgram-calls-premium` branch.
3. Review the proposed resources before creating them. The blueprint provisions one free Node/Docker web service and one free PostgreSQL database in Frankfurt. Secret values are generated by Render; do not paste secrets into chat or commit them.
4. After deployment, open the service's `/health` URL. A healthy response contains `ok: true`.

Important free-tier limitations: the web service sleeps after 15 minutes without inbound traffic and can take about a minute to wake. The free PostgreSQL database expires after 30 days and is only suitable for disposable test data. Do not use real personal information or rely on it for permanent accounts. No payment method is needed for this test setup; do not upgrade or add billing details.

The API initializes its idempotent schema and migrations 002–008 on startup. The generated admin key remains a server-side secret and must never be copied into the Android app or shared publicly.


### NFT visual metadata

The twelve Ghostgram-native NFT collections expose a model key, backdrop key,
symbol key, pattern key, and trait list through `GET /v1/nfts/collections`.
Minted items snapshot those visual properties and their edition number in item
metadata. The Android collectibles screen renders original layered vector-style
preview artwork and displays the traits. These previews are 2D procedural artwork,
not polygonal 3D meshes or blockchain token metadata.


The expanded catalog includes Ghost Silver, Midnight Orchid, Phantom Crown,
Eclipse One, Frost Warden, Neon Revenant, Aurora Fox, Obsidian Dragon,
Celestial Compass, Starfall Engine, Crimson Phoenix, and Void Monarch.
