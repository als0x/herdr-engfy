// One polling cycle, split in two so user actions made while fetches are in flight are never lost:
//   runCycle     fetches every eligible source (no state is changed)
//   applyResults applies the results to the CURRENT state when the fetches have finished.
import { applySnapshot, applyDelta, collapseBurst } from "./store.js";

const MAX_BACKOFF = 8; // in intervals; the first failure already skips one cycle (2 intervals)

// @typedef {{key: string, mode: "snapshot"|"delta", enabled: (config: any) => boolean,
//            fetch: (since: number, config: any) => Promise<{items: any[], error?: string, warnings?: string[]}>}} SourceDef
// @typedef {{key: string, mode: "snapshot"|"delta", items: any[], error?: string, warnings: string[]}} SourceResult

/**
 * Fetch every enabled source that is not backing off, in parallel. `since` is the start of the last
 * successful cycle of that source, or `now` the first time (never 0, so a first sync cannot pull history).
 * @returns {Promise<SourceResult[]>}
 */
export async function runCycle({ sources, config, state, now }) {
  const eligible = sources.filter((s) => s.enabled(config) && !((state.backoff?.[s.key]?.skipUntil ?? 0) > now));
  return Promise.all(eligible.map(async (s) => {
    const last = state.lastOk?.[s.key];
    const since = last > 0 ? last : now;
    try {
      const r = await s.fetch(since, config);
      return { key: s.key, mode: s.mode, items: r.items ?? [], error: r.error, warnings: r.warnings ?? [], fingerprint: s.fingerprint?.(config) };
    } catch (e) {
      return { key: s.key, mode: s.mode, items: [], error: String(e?.message ?? e), warnings: [] };
    }
  }));
}

/**
 * @returns {{state: any, toNotify: any[], summaries: {count: number, source: string}[], warnings: string[], errors: Record<string,string>}}
 */
export function applyResults(state, results, startedAt, intervalMs) {
  let next = state;
  const toNotify = [];
  const summaries = [];
  const warnings = [];
  const errors = {};

  for (const r of results) {
    warnings.push(...r.warnings);
    if (r.error) {
      errors[r.key] = r.error;
      const fails = next.backoff[r.key]?.fails ?? 0;
      const wait = Math.min(2 ** (fails + 1), MAX_BACKOFF) * intervalMs;
      next = { ...next, backoff: { ...next.backoff, [r.key]: { fails: fails + 1, skipUntil: startedAt + wait, error: r.error } } };
      continue;
    }
    // The settings that decide what this source shows changed (e.g. a kind went from off to notify): items that
    // now become visible are old news, so start this source over as a silent baseline.
    const known = next.fingerprint?.[r.key];
    if (r.fingerprint !== undefined) {
      const rebase = known !== undefined && known !== r.fingerprint;
      next = {
        ...next,
        baseline: rebase ? { ...next.baseline, [r.key]: false } : next.baseline,
        fingerprint: { ...next.fingerprint, [r.key]: r.fingerprint },
      };
    }
    const applied = (r.mode === "snapshot" ? applySnapshot : applyDelta)(next, r.key, r.items, startedAt);
    const { [r.key]: _cleared, ...backoff } = applied.state.backoff;
    next = { ...applied.state, backoff, lastOk: { ...applied.state.lastOk, [r.key]: startedAt } };
    const burst = collapseBurst(applied.toNotify);
    toNotify.push(...burst.list);
    if (burst.summary) summaries.push(burst.summary);
  }
  // A source that is backing off ran no fetch this cycle but its error must stay visible until it succeeds.
  for (const [key, b] of Object.entries(next.backoff)) if (b.error) errors[key] = b.error;
  return { state: next, toNotify, summaries, warnings, errors };
}

/** A poll is given this long: its commands stop after 30 s each, and a cycle runs a few of them at once or one after another. */
export const CYCLE_LIMIT_MS = 120_000;

/**
 * A poll that never finished (a command whose promise never settled) would keep `busy` set for good and no poll would start
 * again: nothing new would show until the mod was reloaded. After the limit it is counted as lost.
 */
export const cycleStuck = (busy, startedAt, now) => busy === true && now - startedAt > CYCLE_LIMIT_MS;
