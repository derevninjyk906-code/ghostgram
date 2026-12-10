-- Ghostgram Stars migration. Safe to re-run.
CREATE TABLE IF NOT EXISTS star_wallets (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    balance BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE star_wallets
    DROP CONSTRAINT IF EXISTS star_wallets_balance_check;
ALTER TABLE star_wallets
    ADD CONSTRAINT star_wallets_balance_check
    CHECK (balance >= 0 AND balance <= 9007199254740991);

CREATE TABLE IF NOT EXISTS star_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount BIGINT NOT NULL,
    balance_after BIGINT NOT NULL,
    transaction_type VARCHAR(24) NOT NULL,
    description VARCHAR(160) NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE star_transactions
    DROP CONSTRAINT IF EXISTS star_transactions_amount_check;
ALTER TABLE star_transactions
    ADD CONSTRAINT star_transactions_amount_check
    CHECK (amount <> 0 AND amount BETWEEN -9007199254740991 AND 9007199254740991);

ALTER TABLE star_transactions
    DROP CONSTRAINT IF EXISTS star_transactions_balance_after_check;
ALTER TABLE star_transactions
    ADD CONSTRAINT star_transactions_balance_after_check
    CHECK (balance_after >= 0 AND balance_after <= 9007199254740991);

ALTER TABLE star_transactions
    DROP CONSTRAINT IF EXISTS star_transactions_transaction_type_check;
ALTER TABLE star_transactions
    ADD CONSTRAINT star_transactions_transaction_type_check
    CHECK (transaction_type IN ('admin_grant', 'gift_purchase', 'gift_refund'));

CREATE INDEX IF NOT EXISTS star_transactions_user_idx
    ON star_transactions(user_id, created_at DESC);
