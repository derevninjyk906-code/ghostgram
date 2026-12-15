-- E2EE foundation for Ghostgram direct conversations.
-- This migration only adds storage for public device/prekey material and opaque
-- ciphertext envelopes. It does NOT enable E2EE by itself; client protocol
-- integration and API enforcement must land before plaintext is disabled.

CREATE TABLE IF NOT EXISTS user_devices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_number SMALLINT NOT NULL CHECK (device_number BETWEEN 1 AND 32767),
    registration_id INTEGER NOT NULL CHECK (registration_id BETWEEN 1 AND 16380),
    identity_key BYTEA NOT NULL,
    signed_prekey_id INTEGER NOT NULL CHECK (signed_prekey_id >= 0),
    signed_prekey BYTEA NOT NULL,
    signed_prekey_signature BYTEA NOT NULL,
    pq_prekey_id INTEGER,
    pq_prekey BYTEA,
    pq_prekey_signature BYTEA,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT user_devices_identity_key_size CHECK (octet_length(identity_key) BETWEEN 1 AND 512),
    CONSTRAINT user_devices_signed_prekey_size CHECK (octet_length(signed_prekey) BETWEEN 1 AND 512),
    CONSTRAINT user_devices_signed_prekey_signature_size CHECK (octet_length(signed_prekey_signature) BETWEEN 1 AND 512),
    CONSTRAINT user_devices_pq_prekey_pair CHECK (
        (pq_prekey_id IS NULL AND pq_prekey IS NULL AND pq_prekey_signature IS NULL)
        OR
        (pq_prekey_id IS NOT NULL AND pq_prekey_id >= 0
         AND pq_prekey IS NOT NULL AND octet_length(pq_prekey) BETWEEN 1 AND 2048
         AND pq_prekey_signature IS NOT NULL AND octet_length(pq_prekey_signature) BETWEEN 1 AND 512)
    ),
    CONSTRAINT user_devices_user_device_unique UNIQUE (user_id, device_number)
);

CREATE INDEX IF NOT EXISTS user_devices_user_idx ON user_devices(user_id);

CREATE TABLE IF NOT EXISTS device_one_time_prekeys (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    device_id UUID NOT NULL REFERENCES user_devices(id) ON DELETE CASCADE,
    prekey_id INTEGER NOT NULL CHECK (prekey_id >= 0),
    public_key BYTEA NOT NULL CHECK (octet_length(public_key) BETWEEN 1 AND 512),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT device_one_time_prekeys_unique UNIQUE (device_id, prekey_id)
);

CREATE INDEX IF NOT EXISTS device_one_time_prekeys_device_idx
    ON device_one_time_prekeys(device_id, id);

-- Keep existing plaintext rows readable during the staged migration. New
-- encrypted rows store only opaque ciphertext plus routing/protocol metadata.
ALTER TABLE messages ALTER COLUMN body DROP NOT NULL;
ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS ciphertext BYTEA,
    ADD COLUMN IF NOT EXISTS ciphertext_type VARCHAR(16),
    ADD COLUMN IF NOT EXISTS e2ee_version SMALLINT,
    ADD COLUMN IF NOT EXISTS sender_device_id UUID,
    ADD COLUMN IF NOT EXISTS recipient_device_id UUID;

ALTER TABLE messages
    DROP CONSTRAINT IF EXISTS messages_content_mode_check;

ALTER TABLE messages
    ADD CONSTRAINT messages_content_mode_check CHECK (
        (
            body IS NOT NULL
            AND ciphertext IS NULL
            AND ciphertext_type IS NULL
            AND e2ee_version IS NULL
            AND sender_device_id IS NULL
            AND recipient_device_id IS NULL
        )
        OR
        (
            body IS NULL
            AND ciphertext IS NOT NULL
            AND octet_length(ciphertext) BETWEEN 1 AND 65536
            AND ciphertext_type IS NOT NULL
            AND ciphertext_type IN ('prekey', 'signal')
            AND e2ee_version IS NOT NULL
            AND e2ee_version > 0
            AND sender_device_id IS NOT NULL
            AND recipient_device_id IS NOT NULL
        )
    );

CREATE INDEX IF NOT EXISTS messages_encrypted_recipient_idx
    ON messages(recipient_device_id, created_at DESC)
    WHERE ciphertext IS NOT NULL;
