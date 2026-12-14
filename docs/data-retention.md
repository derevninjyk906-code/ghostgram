# Ghostgram data deletion and retention

## User-requested deletion

- `DELETE /v1/me` requires a valid authenticated session and password confirmation.
- The deletion runs in one PostgreSQL transaction.
- Account-owned records are removed through foreign-key cascades, including conversations, messages, reactions, reports, blocks, calls/signals, Stars ledger entries, gifts, NFTs, crafts, and Premium entitlements.
- Gift and NFT transfer-history rows involving the deleted account are removed because their schema uses restrictive user references.
- Collectible-number reservations may remain, but ownership is detached and username snapshots are replaced with `deleted-user`.
- Live WebSocket connections are closed after the transaction commits.
- Message deletion by its sender physically deletes the message row; dependent reactions and reports cascade with it.

## Limits and backup retention

Deletion from the active PostgreSQL database does not guarantee immediate erasure from infrastructure backups, snapshots, WAL archives, or provider operational logs. Those copies expire according to the hosting/database provider's configured retention and contractual policy. The project must verify and publish the actual provider retention period before promising a fixed deletion deadline.

## Encryption status

The current API stores message bodies as plaintext. No E2EE guarantee may be made until client-side encryption, key lifecycle, identity verification, multi-device behavior, attachment encryption, and protocol test vectors are implemented and independently reviewed.
