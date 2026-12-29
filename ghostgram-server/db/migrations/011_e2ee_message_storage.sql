-- Prepare message rows for opaque, client-encrypted envelopes.
-- This migration does NOT encrypt legacy plaintext rows and does NOT activate E2EE.
-- New ciphertext writes must only be enabled after the Android client has a reviewed
-- protocol implementation and the API has strict envelope validation.

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS ciphertext BYTEA,
  ADD COLUMN IF NOT EXISTS envelope_version SMALLINT,
  ADD COLUMN IF NOT EXISTS client_message_id UUID;

ALTER TABLE messages
  ALTER COLUMN body DROP NOT NULL;

ALTER TABLE messages
  DROP CONSTRAINT IF EXISTS messages_body_check;

ALTER TABLE messages
  ADD CONSTRAINT messages_body_length_check
    CHECK (body IS NULL OR length(btrim(body)) BETWEEN 1 AND 4000);

ALTER TABLE messages
  ADD CONSTRAINT messages_storage_payload_check
    CHECK (
      (body IS NOT NULL AND ciphertext IS NULL AND envelope_version IS NULL)
      OR
      (body IS NULL AND ciphertext IS NOT NULL AND envelope_version IS NOT NULL
       AND envelope_version BETWEEN 1 AND 255)
    );

CREATE UNIQUE INDEX IF NOT EXISTS messages_client_idempotency_idx
  ON messages(conversation_id, sender_user_id, client_message_id)
  WHERE client_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS messages_ciphertext_version_idx
  ON messages(envelope_version)
  WHERE ciphertext IS NOT NULL;
