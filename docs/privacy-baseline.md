# Ghostgram privacy baseline

This document is the implementation target for privacy work. It is not a claim of absolute anonymity or a completed independent audit.

## Product target

Aim for practical pseudonymity and data minimization. A percentage such as "70% anonymous" is a product goal, not a measurable security guarantee.

## Server-side rules

- Do not persist client IP addresses in application tables, user profiles, message records, or application logs.
- Use client IP addresses transiently only where needed for abuse prevention. API rate-limit keys must be keyed by an HMAC, not the raw address.
- Do not log request headers, authorization values, message bodies, passwords, admin keys, or full database error objects.
- Error responses must not reveal internal SQL, stack traces, tokens, or infrastructure details.
- Do not collect user-agent, device fingerprint, precise location, contact graph, or cross-session activity analytics unless a clearly documented feature requires it and the user opts in.
- Do not implement hidden presence, last-seen, background location tracking, or covert device tracking.
- Keep operational logs minimal, with a documented purpose and short retention policy.

## Android client audit requirements

- Inventory every runtime permission, SDK, service, receiver, background job, and network endpoint.
- Remove analytics, advertising identifiers, app indexing, and telemetry SDKs unless required for a user-visible feature and explicitly disclosed.
- Contacts, location, microphone, camera, media, and notification access must be feature-scoped and user-initiated. Do not silently upload address books or location.
- Review inherited Telegram/OwpenGram code before removing permissions or dependencies; some are tied to calls, media sharing, notifications, or account features.
- Do not treat push delivery, crash diagnostics, device integrity, or app indexing as harmless by default; document exactly what data each integration receives.

## Infrastructure limits

The hosting provider, CDN/reverse proxy, network transit providers, and database provider may independently process connection metadata and retain operational logs. Application code cannot erase those provider-side records. Their settings and retention policies must be reviewed separately.

## Release gate

Before describing Ghostgram as privacy-hardened, run a source audit for IP/header logging, analytics SDKs, device identifiers, location and contacts access, push integrations, and data retention. Add regression tests for any new privacy invariant. Document remaining metadata and known third-party processing.
