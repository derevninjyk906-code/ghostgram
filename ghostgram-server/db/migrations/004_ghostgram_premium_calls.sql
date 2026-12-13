-- Ghostgram Premium entitlements and private one-to-one call signaling.
CREATE TABLE IF NOT EXISTS premium_entitlements (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    granted_by VARCHAR(32) NOT NULL DEFAULT 'admin',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS premium_entitlements_expiry_idx ON premium_entitlements(expires_at);

CREATE TABLE IF NOT EXISTS calls (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    caller_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    callee_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    media_type VARCHAR(8) NOT NULL DEFAULT 'audio' CHECK (media_type IN ('audio', 'video')),
    status VARCHAR(12) NOT NULL DEFAULT 'ringing' CHECK (status IN ('ringing', 'accepted', 'declined', 'ended', 'missed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    answered_at TIMESTAMPTZ,
    ended_at TIMESTAMPTZ,
    CHECK (caller_user_id <> callee_user_id)
);
CREATE INDEX IF NOT EXISTS calls_caller_status_idx ON calls(caller_user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS calls_callee_status_idx ON calls(callee_user_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS call_signals (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    call_id UUID NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
    sender_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind VARCHAR(8) NOT NULL CHECK (kind IN ('offer', 'answer', 'ice')),
    payload JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS call_signals_poll_idx ON call_signals(call_id, id);
