const MAINTENANCE_INTERVAL_MS = 60_000;

// Call signaling is ephemeral. Keep call records for history, but expire calls
// that were abandoned and remove old SDP/ICE payloads after a short retention.
export async function runMaintenance(pool) {
  const missed = await pool.query(
    "UPDATE calls SET status = 'missed', ended_at = NOW() WHERE status = 'ringing' AND created_at < NOW() - INTERVAL '60 seconds'"
  );
  const ended = await pool.query(
    "UPDATE calls SET status = 'ended', ended_at = NOW() WHERE status = 'accepted' AND answered_at < NOW() - INTERVAL '4 hours'"
  );
  const signals = await pool.query(
    "DELETE FROM call_signals WHERE created_at < NOW() - INTERVAL '7 days'"
  );

  return {
    missedCalls: missed.rowCount ?? 0,
    endedCalls: ended.rowCount ?? 0,
    deletedSignals: signals.rowCount ?? 0
  };
}

export function startMaintenance(pool, { intervalMs = MAINTENANCE_INTERVAL_MS, logger = console } = {}) {
  let stopped = false;
  let running = false;

  const run = async () => {
    if (stopped || running) return;
    running = true;
    try {
      const result = await runMaintenance(pool);
      if (result.missedCalls || result.endedCalls || result.deletedSignals) {
        logger.info?.("Ghostgram maintenance completed", result);
      }
    } catch (error) {
      logger.error?.("Ghostgram maintenance failed", error?.code ?? error?.name ?? "unknown_error");
    } finally {
      running = false;
    }
  };

  // Run once at startup, then periodically. Never let a slow run overlap.
  void run();
  const timer = setInterval(() => void run(), intervalMs);
  timer.unref?.();

  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
