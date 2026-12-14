# Veil privacy and metadata minimization policy

Status: implementation requirements and audit baseline. This document does not claim that the current application already meets these requirements.

## Product objective

Minimize the metadata collected, retained, and exposed by the service while preserving secure delivery, account security, reliability, and proportionate abuse prevention. Do not promise zero metadata or absolute anonymity.

## Data minimization rules

1. Collect a field only when a documented feature or security control requires it.
2. Prefer transient processing over persistence. If persistence is necessary, document the purpose, access controls, and deletion/expiry period.
3. Do not create advertising profiles, cross-service tracking identifiers, device fingerprints, contact-upload databases, location histories, or user activity timelines.
4. Do not log message bodies, attachment contents, authentication tokens, passwords, private keys, session secrets, or full request/response bodies.
5. Keep operational logs separate from account data. Restrict access, redact identifiers, and set short, explicit retention periods.
6. Do not expose presence, last-seen, read receipts, typing indicators, or online status by default. If introduced later, make each feature optional and explain its metadata implications.
7. Do not silently downgrade an established encrypted conversation to plaintext.

## Metadata inventory required before release

For every endpoint, database column, WebSocket event, push payload, analytics event, crash report, and hosting integration, record:
- exact fields processed;
- whether each field is transient, persisted, or externally disclosed;
- purpose and threat model;
- who can access it (application, database, hosting provider, push provider, recipient);
- retention and deletion behavior;
- user controls and known limitations.

No feature is considered privacy-reviewed until its inventory entry exists.

## Current code observations to verify

- The API currently uses request IP transiently to key in-memory rate limiters via a process-local HMAC. This avoids putting raw IP strings in the limiter's key map, but it is pseudonymization, not anonymity; the hosting edge and platform may still process connection addresses.
- Authentication currently uses usernames / Ghostgram IDs and password-based accounts. Account identifiers are therefore part of the current service model; do not describe the product as accountless.
- The API has authenticated account and chat routes. Conversation routing necessarily requires some server-side routing state in the current architecture.
- The current backend stores legacy message plaintext in `messages.body`. The E2EE schema migration only prepares storage; E2EE is not implemented.
- Hosting, CDN, database, push, email, and crash-reporting providers may independently process metadata under their own policies. Application code cannot erase provider-side records outside the application's control.

These observations are a starting point, not a complete audit.

## Required implementation controls

### Network and logs
- Never trust client-provided forwarding headers for identity or rate-limit decisions.
- Avoid persistent raw IP, user-agent, and device-fingerprint logs in application code.
- Keep rate-limit state short-lived and in memory where practical; document any durable security event retention.
- Redact credentials and sensitive request fields from errors and telemetry.
- Configure hosting and database access logs deliberately; document provider retention rather than claiming they do not exist.

### Messaging and routing
- Encrypt message content and attachments on the sender device using a reviewed protocol implementation.
- Keep private identity keys and session secrets on user devices.
- Store only opaque encrypted envelopes for new E2EE messages.
- Minimize routing metadata, but retain the minimum server-side recipient/device routing state required for offline delivery and multi-device operation.
- Use generic push notifications by default; do not put message text, sender names, or attachment details in push payloads.
- Do not put plaintext into search indexes, previews, logs, analytics, or server-side moderation pipelines for E2EE conversations.

### Contacts, presence, and identifiers
- Do not upload address books by default. Any future contact discovery must be separately designed, optional, and privacy-reviewed.
- Do not collect precise location.
- Do not introduce persistent device fingerprinting.
- Use per-device cryptographic identity keys for E2EE, but do not treat a device key as permission to collect unrelated device attributes.

### Retention and deletion
- Define retention periods per data category before launch.
- Delete account-linked application records on account deletion, subject to clearly disclosed legal/security exceptions.
- Expire backups according to documented provider schedules; do not claim immediate erasure from backups unless verified.
- Explain that recipients may retain copies, screenshots, exports, or backups outside the sender's control.

### Abuse prevention and service integrity
- Privacy controls must not disable authentication, authorization, rate limits, spam prevention, or user reporting.
- Retain only the minimum security events necessary to investigate abuse and protect accounts, with narrow access and explicit expiry.
- Do not implement covert tracking, IP rotation, impersonation, or collection of third-party personal information as privacy features.

## Release gates

1. Complete a data-flow inventory across Android, API, WebSocket, database, push, hosting, logs, backups, and third-party SDKs.
2. Remove or disable unnecessary collection and telemetry; verify with tests and runtime inspection.
3. Add explicit retention and deletion tests for each persisted metadata category.
4. Complete E2EE client integration and prove that plaintext never reaches server-side storage or telemetry for encrypted conversations.
5. Review provider-side metadata handling and publish accurate limitations.
6. Obtain an independent security/privacy review before making strong anonymity claims.

## Claims we may make

Only make claims supported by implementation and review. Prefer precise statements such as "message contents are end-to-end encrypted" or "the app does not persist raw IP addresses in application logs" when verified. Never claim "zero metadata", "untraceable", or "100% anonymous".
