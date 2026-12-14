import test from "node:test";
import assert from "node:assert/strict";
import { runMaintenance, startMaintenance } from "../src/maintenance.js";

test("maintenance expires ringing and long-running accepted calls and prunes old signals", async () => {
  const calls = [];
  const pool = {
    query: async sql => {
      calls.push(sql);
      if (sql.includes("status = 'missed'")) return { rowCount: 2 };
      if (sql.includes("status = 'ended'")) return { rowCount: 1 };
      if (sql.includes("DELETE FROM call_signals")) return { rowCount: 7 };
      throw new Error("Unexpected maintenance query");
    }
  };

  const result = await runMaintenance(pool);
  assert.deepEqual(result, { missedCalls: 2, endedCalls: 1, deletedSignals: 7 });
  assert.equal(calls.length, 3);
  assert.match(calls[0], /INTERVAL '60 seconds'/);
  assert.match(calls[1], /INTERVAL '4 hours'/);
  assert.match(calls[2], /INTERVAL '7 days'/);
});

test("maintenance does not overlap runs and stop prevents future work", async () => {
  let release;
  let count = 0;
  const pool = {
    query: async () => {
      count += 1;
      if (count === 1) await new Promise(resolve => { release = resolve; });
      return { rowCount: 0 };
    }
  };
  const logger = { info() {}, error(error) { throw error; } };
  const stop = startMaintenance(pool, { intervalMs: 5, logger });
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(count, 1, "overlapping maintenance run must be skipped");
  release();
  await new Promise(resolve => setTimeout(resolve, 10));
  stop();
  const stoppedAt = count;
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(count, stoppedAt, "stopped maintenance must not run again");
});
