CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SEQUENCE IF NOT EXISTS ghostgram_gift_serial_seq
    START WITH 1
    MINVALUE 1
    NO CYCLE;

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username VARCHAR(32) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    ghostgram_id VARCHAR(24) NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS collectible_ids (
    number VARCHAR(24) PRIMARY KEY,
    owner_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    assigned_at TIMESTAMPTZ,
    assigned_by VARCHAR(64),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT collectible_id_format CHECK (number ~ '^[+]888 [0-9]{4,8}$')
);

CREATE TABLE IF NOT EXISTS collectible_id_assignments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    number VARCHAR(24) NOT NULL,
    owner_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    username_snapshot VARCHAR(32) NOT NULL,
    assigned_by VARCHAR(64) NOT NULL,
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT collectible_assignment_number_format CHECK (number ~ '^[+]888 [0-9]{4,8}$')
);

CREATE INDEX IF NOT EXISTS collectible_assignments_number_idx
    ON collectible_id_assignments(number, assigned_at DESC);

CREATE TABLE IF NOT EXISTS gifts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(48) NOT NULL UNIQUE,
    title VARCHAR(80) NOT NULL,
    description VARCHAR(240) NOT NULL DEFAULT '',
    rarity VARCHAR(16) NOT NULL CHECK (rarity IN ('common', 'rare', 'epic', 'legendary')),
    image_key VARCHAR(80) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_gifts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    gift_id UUID NOT NULL REFERENCES gifts(id),
    serial_number BIGINT NOT NULL,
    acquired_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    source VARCHAR(24) NOT NULL DEFAULT 'admin_grant',
    UNIQUE (gift_id, serial_number)
);

CREATE INDEX IF NOT EXISTS user_gifts_owner_idx ON user_gifts(owner_user_id, acquired_at DESC);

CREATE TABLE IF NOT EXISTS gift_transfers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    gift_instance_id UUID NOT NULL REFERENCES user_gifts(id) ON DELETE CASCADE,
    from_user_id UUID NOT NULL REFERENCES users(id),
    to_user_id UUID NOT NULL REFERENCES users(id),
    transferred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (from_user_id <> to_user_id)
);

CREATE INDEX IF NOT EXISTS gift_transfers_instance_idx ON gift_transfers(gift_instance_id, transferred_at DESC);

CREATE TABLE IF NOT EXISTS nft_collections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug VARCHAR(48) NOT NULL UNIQUE,
    title VARCHAR(80) NOT NULL,
    description VARCHAR(240) NOT NULL DEFAULT '',
    rarity VARCHAR(16) NOT NULL CHECK (rarity IN ('common', 'rare', 'epic', 'legendary')),
    image_key VARCHAR(80) NOT NULL,
    max_supply INTEGER CHECK (max_supply IS NULL OR max_supply > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS nft_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    collection_id UUID NOT NULL REFERENCES nft_collections(id),
    token_number INTEGER NOT NULL CHECK (token_number > 0),
    owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    minted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    minted_by VARCHAR(32) NOT NULL DEFAULT 'admin',
    UNIQUE (collection_id, token_number)
);

CREATE INDEX IF NOT EXISTS nft_items_owner_idx ON nft_items(owner_user_id, minted_at DESC);
CREATE INDEX IF NOT EXISTS nft_items_collection_idx ON nft_items(collection_id, token_number);

CREATE TABLE IF NOT EXISTS nft_transfers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nft_item_id UUID NOT NULL REFERENCES nft_items(id) ON DELETE CASCADE,
    from_user_id UUID NOT NULL REFERENCES users(id),
    to_user_id UUID NOT NULL REFERENCES users(id),
    transferred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (from_user_id <> to_user_id)
);

CREATE INDEX IF NOT EXISTS nft_transfers_item_idx ON nft_transfers(nft_item_id, transferred_at DESC);

INSERT INTO gifts (code, title, description, rarity, image_key) VALUES
    ('silver-comet', 'Silver Comet', 'A bright trail across the Ghostgram night.', 'common', 'silver-comet'),
    ('moon-orchid', 'Moon Orchid', 'A quiet bloom with a pearlescent glow.', 'rare', 'moon-orchid'),
    ('phantom-crown', 'Phantom Crown', 'A rare emblem from the hidden collection.', 'epic', 'phantom-crown'),
    ('eclipse-heart', 'Eclipse Heart', 'A one-of-a-kind symbol of the eclipse.', 'legendary', 'eclipse-heart')
ON CONFLICT (code) DO NOTHING;

INSERT INTO nft_collections (slug, title, description, rarity, image_key, max_supply) VALUES
    ('ghost-silver', 'Ghost Silver', 'A first-edition silver Ghostgram emblem.', 'common', 'ghost-silver', 5000),
    ('midnight-orchid', 'Midnight Orchid', 'A rare flower from the Ghostgram night.', 'rare', 'midnight-orchid', 1000),
    ('phantom-crown', 'Phantom Crown', 'An elite symbol from the hidden collection.', 'epic', 'phantom-crown', 250),
    ('eclipse-one', 'Eclipse One', 'A legendary first-edition Ghostgram collectible.', 'legendary', 'eclipse-one', 50)
ON CONFLICT (slug) DO NOTHING;


-- Ghostgram Stars are an internal, non-cash app balance.
-- The ledger records every balance change; only trusted server-side grants
-- can create Stars until a separately reviewed purchase flow is implemented.
CREATE TABLE IF NOT EXISTS star_wallets (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0 AND balance <= 9007199254740991),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS star_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount BIGINT NOT NULL CHECK (amount <> 0 AND amount BETWEEN -9007199254740991 AND 9007199254740991),
    balance_after BIGINT NOT NULL CHECK (balance_after >= 0 AND balance_after <= 9007199254740991),
    transaction_type VARCHAR(24) NOT NULL CHECK (transaction_type IN ('admin_grant', 'gift_purchase', 'gift_refund')),
    description VARCHAR(160) NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS star_transactions_user_idx
    ON star_transactions(user_id, created_at DESC);
