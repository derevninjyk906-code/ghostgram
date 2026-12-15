# Veil data retention and operations

This document records the current development API retention behavior. It is not a claim that the service is production-ready.

## Current behavior verified in source

- Call signaling payloads in `call_signals` older than **7 days** are deleted by `src/maintenance.js`.
- Abandoned calls still in `ringing` for more than 60 seconds are marked `missed`.
- Calls left in `accepted` for more than 4 hours are marked `ended`.
- The API starts maintenance at startup and repeats it every 60 seconds. This is more frequent than a daily sweep; a separate Render Cron service is not currently required for this existing maintenance behavior.
- HTTP responses under `/v1` are configured as non-cacheable by the privacy-hardening branch.

## Data deliberately not auto-deleted

- `users`, `conversations`, and `messages`: retained until an explicit account/message deletion or a separately approved retention policy. Message bodies are currently plaintext; E2EE is not implemented.
- `star_transactions`, `gift_crafts`, `gift_transfers`, `nft_transfers`, and collectible assignment history: these are account/ownership ledgers. Do not purge them on a timer without a product and integrity decision.
- `message_reports`: no automatic expiry is currently configured. A retention period and moderation policy must be agreed before deletion is implemented.
- `calls`: old call rows are status-updated but not purged by the current maintenance task.

## Operational gaps

- Render PostgreSQL currently reports a free plan, a stated expiry of 2027-01-09, and an IP allowlist of `0.0.0.0/0`. Treat this database as disposable test infrastructure only.
- The API service also has an IP allowlist of `0.0.0.0/0`. Restricting the database allowlist safely requires verifying Render private-network connectivity and the API's actual outbound connection path first; do not change it blindly.
- Backup/PITR configuration has not been verified or enabled. The current free test database must not be treated as having a durable backup guarantee. Before real user data, choose a supported paid database/backup plan or a separately encrypted export process, define retention, and test restoration.
- Sentry is not connected. Do not add an SDK or transmit diagnostics until a project DSN is supplied and privacy settings are reviewed. Scrub authorization headers, cookies, message bodies, phone-like identifiers, and request payloads; disable unnecessary user/IP enrichment.
- Render platform logs have their own provider-side retention and are separate from application database cleanup.

## Safe next steps

1. Keep the existing bounded cleanup for call signaling.
2. Agree a retention period for reports and other short-lived operational records before adding deletes.
3. Keep messages and account ledgers intact until their lifecycle is explicitly designed.
4. Verify backup capability and restore procedure before production.
5. Restrict database ingress only after private networking has been tested.
6. Add monitoring only with data scrubbing and an explicit DSN.

Never log message contents, passwords, bearer tokens, admin keys, raw IP addresses, or encryption keys.
