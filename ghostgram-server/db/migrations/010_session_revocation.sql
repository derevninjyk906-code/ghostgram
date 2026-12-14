-- Versioned stateless sessions allow immediate global logout/revocation
-- without collecting device fingerprints, IP history, or per-device identifiers.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;

ALTER TABLE users
  DROP CONSTRAINT IF EXISTS users_token_version_nonnegative;

ALTER TABLE users
  ADD CONSTRAINT users_token_version_nonnegative CHECK (token_version >= 0);
