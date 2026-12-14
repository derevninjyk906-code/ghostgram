# Ghostgram end-to-end encryption architecture

Status: design baseline only. E2EE is **not implemented** by this document.

## Security goals

- Message and attachment plaintext is created, read, and encrypted/decrypted only on trusted user devices.
- The Ghostgram API, PostgreSQL, and any optional relay receive ciphertext and the minimum routing metadata required for delivery.
- A relay is optional and replaceable. Losing it must not prevent delivery through the normal Ghostgram transport.
- The server must never receive identity private keys, session secrets, or message decryption keys.
- Existing plaintext history is not retroactively encrypted. A migration must be explicit and must not silently claim old messages are protected.

## Message path

1. Sender device authenticates the recipient device identity and establishes/continues an authenticated session.
2. Sender encrypts the message locally using a reviewed protocol implementation.
3. The encrypted envelope is sent over TLS to the Ghostgram API.
4. The API validates authorization, conversation membership, envelope size/version, and replay/idempotency metadata; it stores and forwards the opaque envelope.
5. Recipient device verifies and decrypts locally. Plaintext is never returned by the API.

An optional independent relay may forward the opaque envelope between devices. It is an untrusted transport hop, not a cryptographic authority. The relay must not hold keys, alter authenticated envelopes, or be required for availability. The default path remains device -> Ghostgram API -> recipient.

## Cryptographic requirements

- Do not invent primitives, key derivation, or a ratchet.
- Select a maintained, independently reviewed protocol implementation that supports asynchronous prekey establishment and a Double Ratchet (or a comparably reviewed modern asynchronous messaging protocol).
- Before adding a dependency, verify maintenance status, Android compatibility, API stability, transitive dependencies, and license compatibility with this repository's GPL-2.0 licensing. In particular, do not add a library with an incompatible or unreviewed license.
- Use platform-backed secure storage for long-term private identity material; define backup/export behavior so private keys are not silently copied to cloud backups.
- Use authenticated encryption with unique nonces as required by the selected library. Never reuse keys/nonces or roll custom crypto.
- Provide device identity fingerprints / safety numbers and an out-of-band verification flow. Key changes must be visible to users.
- Handle multiple devices as separate cryptographic endpoints; do not assume one account equals one key.

## Server/API requirements

- Add versioned device identity and prekey registration/fetch endpoints only after the client protocol and license are selected.
- Public identity keys and public prekeys may be stored server-side. Private keys and session state must remain on devices.
- Message storage must use a versioned opaque envelope, not plaintext `body`. Server-side search, previews, moderation scanning, and plaintext push previews must be disabled for E2EE messages.
- Enforce strict envelope size limits, schema validation, conversation membership, authenticated sender identity, idempotency, expiry policy, and rate limits.
- Do not trust client-supplied sender IDs; derive sender account/device from the authenticated session and registered device key.
- Server receipts and delivery events should expose the minimum metadata. Do not add presence, last-seen, contact discovery, or location collection as part of E2EE.
- Deletion must remove stored ciphertext and account-linked public key/prekey records according to the retention policy. It cannot erase copies already delivered to another device or provider backups instantly.

## Optional relay / privacy limitations

- The relay is transport-only and sees network metadata (such as the peer address it connects to, timing, and traffic volume). It must not be marketed as making users anonymous.
- Do not use random third-party computers without an explicit, informed opt-in and a clear operator/security model. Prefer a small number of controlled, replaceable relay instances or direct TLS transport.
- If a future multi-hop design is evaluated, specify who operates each hop, what each hop can observe, abuse controls, availability, and how traffic correlation risks are handled. Do not claim that two hops guarantee anonymity.
- Avoid persistent raw-IP, user-agent, or device-fingerprint logs. Hosting/CDN providers may retain their own network logs under their policies.

## Rollout gates

1. Complete Android REST/WebSocket integration audit and identify all plaintext message paths, caches, notifications, logs, attachments, and backups.
2. Select the protocol library only after GPL-2.0 compatibility and Android API review.
3. Implement device key lifecycle and verified device registration.
4. Implement one-to-one encrypted text envelopes and server opaque storage.
5. Add replay, duplicate, malformed-envelope, key-change, device-removal, offline-prekey, and multi-device tests.
6. Encrypt attachments locally before upload; verify no plaintext temp files or thumbnails leak.
7. Audit notifications, search, export, logs, analytics, crash reports, and account deletion.
8. Keep E2EE opt-in in a test environment until independent security review and migration behavior are complete. Never silently downgrade an established encrypted conversation to plaintext.

## Storage migration status

Migration `011_e2ee_message_storage.sql` adds nullable `ciphertext`, `envelope_version`, and `client_message_id` columns, plus an idempotency index. It permits a row to contain either a legacy plaintext body or a versioned ciphertext payload, never both. Existing plaintext rows are preserved as legacy history.

This is schema preparation only:
- It does not encrypt existing rows.
- It does not yet change the message API to accept ciphertext.
- It does not stop the current Android client from sending plaintext.
- It does not make Ghostgram E2EE or safe to advertise as E2EE.

The plaintext API must not be disabled until a reviewed Android encryption implementation is integrated and end-to-end tests prove that send, receive, edit, reply, forward, attachment, notification, cache, and deletion paths do not leak plaintext. At cutover, legacy plaintext sends must fail closed; legacy history must be clearly identified and either explicitly migrated on-device or deleted under a user-visible policy. Never server-encrypt old plaintext and call it E2EE.

## Current known limitations

- The current backend stores message text in `messages.body`; HTTPS alone is transport encryption, not E2EE.
- The inherited Android `SecretChatHelper` implements Telegram's MTProto secret-chat flow and is not wired to Ghostgram's custom REST/WebSocket API. It must not be presented as Ghostgram E2EE.
- The selected cryptographic library and wire format have not yet been approved.


## Metadata minimization

The companion policy in [privacy-metadata-policy.md](./privacy-metadata-policy.md) defines the project-wide data inventory, minimization, retention, deletion, and release gates. Apply it to HTTP routes, WebSocket events, database records, push payloads, logs, backups, hosting providers, and third-party SDKs.

For E2EE messaging specifically:
- Keep message contents and attachment contents encrypted on the sender device.
- Do not add server-side plaintext previews, search, content analytics, or message-body logging.
- Use generic push notifications by default.
- Keep only the routing state required for delivery and multi-device operation; document who can observe it and for how long.
- Do not add presence, last-seen, contact uploads, location collection, device fingerprinting, or persistent raw-IP logs as defaults.
- Preserve proportionate authentication, rate limiting, and abuse reporting; metadata minimization is not a promise of untraceability.

No "zero metadata" or "absolute anonymity" claim is permitted. Network and timing metadata may remain visible to the service, hosting provider, network operator, or push provider depending on the deployment.
