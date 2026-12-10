-- Auditable history for deterministic 3-to-1 gift crafting.
CREATE TABLE IF NOT EXISTS gift_crafts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    input_rarity VARCHAR(16) NOT NULL CHECK (input_rarity IN ('common', 'rare', 'epic')),
    consumed_instance_ids UUID[] NOT NULL CHECK (cardinality(consumed_instance_ids) = 3),
    output_gift_id UUID NOT NULL REFERENCES gifts(id),
    output_serial_number BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS gift_crafts_user_idx ON gift_crafts(user_id, created_at DESC);
