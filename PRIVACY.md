# Ghostgram privacy and local data protection

This document describes the current implementation, not a promise of perfect anonymity.

## Local database encryption

- The account-local `cache4.db` database is opened through SQLCipher for Android.
- Each Ghostgram account has a separate random 256-bit database key.
- The database key is wrapped by an AES-256-GCM key held in Android Keystore and stored as an authenticated encrypted envelope in app-private internal storage.
- The database key is not stored as plaintext in SharedPreferences or beside the database.
- SQLCipher is configured to use WAL, secure deletion, in-memory temporary storage, a bounded journal size, and memory-security mode.
- On first open after this migration is installed, an existing plaintext SQLite database is exported to a temporary encrypted database. The source is checked with SQLite integrity_check, the encrypted copy is checked for a SQLCipher version and integrity_check, and the original is retained as a recovery backup until the encrypted copy has been activated and verified.
- Interrupted migrations are detected on the next launch. If the key is missing or the database cannot be authenticated, the app fails closed rather than silently deleting or recreating the database.

## What this does not protect

- SQLCipher encryption at rest is not end-to-end encryption. It does not prevent the Ghostgram server from reading message bodies that the client sends in plaintext.
- This database change protects `cache4.db`; it does not automatically encrypt SharedPreferences, application logs, temporary files, downloaded media, exported files, Android screenshots, or data copied outside the app's private storage.
- Android Keystore keys are non-exportable, but hardware-backed storage depends on the device. This implementation does not claim that every device uses a hardware security module.
- A compromised or unlocked device can still expose data while the app is running.
- Network providers and hosting infrastructure can still observe some connection metadata.

## Key-loss behavior

The database key is protected by Android Keystore. If Android Keystore data is invalidated, the app is reinstalled, or the key is otherwise lost while database files remain, the existing database cannot be decrypted. The app must not silently reset that database. Recovery requires restoring the matching key and database from a trusted backup; no such backup/export flow is implemented here.

## Validation status

The source contains migration and integrity checks, but a successful Android build, migration test against real legacy databases, crash-interruption test, multi-account test, and device-level Keystore test have not yet been confirmed. Do not treat this feature as production-validated until those checks pass.
