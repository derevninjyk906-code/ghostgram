# Ghostgram API (development)

This is the first independent backend slice for Ghostgram. It is separate from Telegram's MTProto API and owns its own accounts, virtual identifiers, gift catalog and user gift inventory.

## Current scope

- Account registration with username and password.
- Login by username **or Ghostgram virtual ID** plus password.
- Automatically assigned internal virtual IDs in either the `+1 1234 5678` or `+44 1234 5678` display format.
- Admin-only assignment of collectible IDs such as `+888 8888`, with atomic conflict protection.
- Append-only assignment history with an admin-only lookup endpoint.
- Original Ghostgram gift catalog and per-user gift inventory.
- NFT-style digital collectibles with limited collection supplies, unique serial numbers, personal inventory and owner-to-owner transfers.
- Admin-only NFT minting and gift grants for development/testing.

Ghostgram NFTs are app-native digital collectibles with unique collection serial numbers and an ownership/transfer history. They are **not blockchain assets**, are not minted on a public chain, and have no cash value or external wallet support. The current API supports admin minting and in-app transfers only.\n\nGhostgram IDs are identifiers inside this app only. They are **not telephone numbers** and cannot receive calls or SMS. The `+888` namespace is reserved for collectible IDs assigned by an authorized administrator. The `+1` and `+44` prefixes are visual namespaces and do not route to telephone networks.

## Run locally

Requirements: Node.js 20+ and Docker Compose.

1. Copy `.env.example` to `.env`.
2. Replace `JWT_SECRET` and `ADMIN_API_KEY` with different random secrets (at least 32 characters each).
3. Start PostgreSQL: `docker compose up -d db`.
4. Install dependencies: `npm install`.
5. Start the API: `npm run dev`.

The API listens on port 8080 by default. Check `GET /health`.

## API

- `POST /v1/auth/register` — `{ "username": "demo", "password": "a-long-password" }`
- `POST /v1/auth/login` — `{ "login": "demo" | "+1 1234 5678" | "+44 1234 5678" | "+888 8888", "password": "..." }`
- `GET /v1/me` — requires `Authorization: Bearer <token>`
- `GET /v1/gifts/catalog`
- `GET /v1/me/gifts` — requires a bearer token
- `GET /v1/nfts/collections` — lists NFT collections and minted supply
- `GET /v1/me/nfts` — lists NFTs owned by the signed-in account; requires a bearer token
- `POST /v1/me/nfts/:nftId/transfer` — transfers an owned NFT to another username; requires a bearer token; body: `{ "username": "friend" }`
- `POST /v1/admin/nfts/mint` — requires `X-Admin-Key`; body: `{ "username": "demo", "collectionSlug": "ghost-silver", "quantity": 1 }`
- `GET /v1/me/collectible-ids` — lists collectible IDs owned by the signed-in account
- `POST /v1/me/gifts/:instanceId/transfer` — transfers an owned gift to another username; requires a bearer token; body: `{ "username": "friend" }`
- `POST /v1/admin/collectible-ids/assign` — requires `X-Admin-Key`; body: `{ "username": "demo", "number": "+888 8888" }`.
- `GET /v1/admin/collectible-ids/:number/history` — requires `X-Admin-Key`; returns the assignment audit history.
- `POST /v1/admin/gifts/grant` — requires `X-Admin-Key`; body: `{ "username": "demo", "giftCode": "silver-comet", "quantity": 1 }`

## Important

This is a development foundation, not a public production service. Before deployment it needs HTTPS, operational secret management, backups, audit logging, stronger admin identity/access controls, monitoring, and integration tests. Do not expose the admin key in the Android app or commit real secrets. The Android client is not yet connected to this API.
