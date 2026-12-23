import type { SyncDepsShape } from "../sync_job.ts";

/**
 * Sync dependencies for a test: nothing fetched, nothing stored, nothing logged, and the clock
 * at a fixed time. Override only the parts the test cares about.
 */
export function fakeDeps(overrides: Partial<SyncDepsShape> = {}): SyncDepsShape {
  return {
    fetchPage: () => Promise.resolve({ features: [] }),
    upsert: () => Promise.resolve(),
    getLatestDate: () => Promise.resolve(null),
    log: () => {},
    now: () => new Date("2026-06-01T00:00:00.000Z"),
    ...overrides,
  };
}
