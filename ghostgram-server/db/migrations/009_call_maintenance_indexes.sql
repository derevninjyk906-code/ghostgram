-- Support bounded cleanup of stale calls and short-lived signaling payloads.
CREATE INDEX IF NOT EXISTS calls_ringing_created_idx
    ON calls(created_at)
    WHERE status = 'ringing';

CREATE INDEX IF NOT EXISTS calls_accepted_answered_idx
    ON calls(answered_at)
    WHERE status = 'accepted';

CREATE INDEX IF NOT EXISTS call_signals_created_idx
    ON call_signals(created_at);
