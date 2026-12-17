import { Effect, Layer } from "effect";
import { SyncDeps, type SyncDepsShape } from "../sync_job.ts";

/** Runs a sync against these (usually fake) dependencies: `effect.pipe(provideSyncDeps(deps))`. */
export const provideSyncDeps = (deps: SyncDepsShape) =>
  Effect.provide(Layer.succeed(SyncDeps, deps));
