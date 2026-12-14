# E2EE implementation plan — first release

Status: implementation plan. No cryptographic library has been selected and no end-to-end encryption is implemented yet.

## Priority

E2EE is the first implementation milestone for Veil. Metadata minimization follows alongside it, but must not be used as a substitute for content encryption.

## Non-negotiable security properties

- Encryption and decryption happen on user devices.
- The server stores and forwards opaque, versioned ciphertext envelopes only for E2EE conversations.
- Private identity keys and session secrets never leave the device.
- Use an established, reviewed asynchronous messaging protocol with forward secrecy and post-compromise recovery (for example, a Double Ratchet-based design), not custom cryptographic algorithms.
- Authenticate peer/device identities and clearly warn about identity-key changes.
- Every device is a separate cryptographic endpoint.
- No silent downgrade from E2EE to plaintext.
- No message text in push payloads, server logs, analytics, crash reports, server-side search, or previews.

## Stage 0 — inspect and choose the protocol (current)

1. Map the Android app's actual message send, receive, edit, reply, forward, attachment, cache, notification, backup, and logout flows.
2. Identify the Android Gradle/NDK/JDK constraints and supported ABI targets.
3. Review candidate protocol implementations for active maintenance, independent review, Android integration, API stability, transitive dependencies, and GPL-2.0 license compatibility.
4. Record the selected version, license, threat model, and reasons for rejection of alternatives before adding a dependency.
5. Do not copy Telegram Secret Chat internals and assume they protect the custom Ghostgram REST/WebSocket transport; they are not currently integrated.

Exit criteria: a documented protocol/library decision and a complete plaintext data-flow map.

## Stage 1 — device identity and key lifecycle

- Generate a distinct cryptographic identity per device.
- Store private identity material using Android Keystore-backed protection where supported; document hardware-backed availability and fallback behavior.
- Keep session state encrypted at rest and exclude secrets from Android Auto Backup and device transfer unless a deliberate secure transfer protocol is implemented.
- Register only public identity/prekey material with the service.
- Add a safety-number/fingerprint verification UI and visible identity-change warnings.
- Define device revocation, lost-device handling, and key rotation.

Exit criteria: tests show private keys never reach API requests, logs, backups, or server storage.

## Stage 2 — encrypted one-to-one text messages

- Define a versioned envelope containing protocol version, sender device reference, recipient device reference, ciphertext, and the minimum protocol-required routing fields.
- Encrypt locally before any HTTP/WebSocket request.
- Decrypt only after recipient-side authentication and protocol verification.
- Support offline recipient prekeys and safe duplicate delivery.
- Keep plaintext only in the recipient's protected local message store; protect local previews and app-switcher snapshots.
- Add malformed-envelope, replay, duplicate, wrong-recipient, tampering, expired-prekey, and key-change tests.

Exit criteria: integration tests prove the API/database receive ciphertext only and recipient devices recover the original message.

## Stage 3 — server-side opaque storage and controlled cutover

- Extend the existing ciphertext schema only as required by the selected protocol.
- Derive sender account/device from authenticated credentials, not client-supplied sender fields.
- Validate envelope size/version, conversation membership, recipient device registration, idempotency, and rate limits.
- Add ciphertext-only API paths.
- Keep legacy history explicitly marked as unencrypted. Never server-encrypt legacy plaintext and describe it as E2EE.
- After all supported clients migrate, reject plaintext sends for E2EE conversations. Do not silently downgrade.
- Do not deploy the cutover until tests cover Android and server compatibility.

Exit criteria: no plaintext message route remains available for an E2EE conversation; rollback behavior cannot silently downgrade users.

## Stage 4 — complete message lifecycle

- Encrypt attachments on device before upload; generate thumbnails locally and avoid plaintext temporary files.
- Keep replies, edits, forwards, reactions, and message metadata inside authenticated encrypted payloads where protocol design allows.
- Use generic push payloads without message content or sender names by default.
- Remove server-side content search, previews, moderation inspection, and content analytics for E2EE messages.
- Audit exports, local caches, crash reports, diagnostics, and backups.
- Design multi-device synchronization as separate encrypted device sessions, not server-readable account-wide keys.

Exit criteria: privacy tests cover every content path, not just ordinary text.

## Stage 5 — release review

- Independent cryptographic and application security review.
- Reproducible dependency/license review.
- Document remaining metadata, hosting-provider visibility, push-provider exposure, and recipient-device limitations.
- Keep E2EE unreleased or clearly labeled experimental until the review and release gates pass.

## Explicit non-goals

- No custom cryptographic primitive or homemade ratchet.
- No claim of zero metadata, untraceability, or absolute anonymity.
- No random third-party relay nodes without informed opt-in and a documented operator model.
- No weakening of authentication, authorization, rate limiting, or abuse reporting.
