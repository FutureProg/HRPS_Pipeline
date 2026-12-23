import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";
import {
  assertLocalDatabaseUrl,
  DEFAULT_TEST_DATABASE_URL,
} from "./src/testing/local_database_url.ts";

const databaseUrl = assertLocalDatabaseUrl(
  process.env.TEST_DATABASE_URL ?? DEFAULT_TEST_DATABASE_URL,
);

export default defineConfig({
  plugins: [
    cloudflareTest({
      main: "./src/worker.ts",
      miniflare: {
        compatibilityDate: "2026-02-24",
        compatibilityFlags: ["nodejs_compat"],
        bindings: { PIPELINE_ADMIN_SECRET: "test-secret" },
        hyperdrives: {
          HYPERDRIVE: databaseUrl,
        },
      },
    }),
  ],
  test: {
    include: ["src/**/*.workers.test.ts"],
    // The first test also pays for the Worker's cold start, where every module (Effect's many
    // included) is loaded one by one. On a CI runner that alone can pass the 5 s default.
    testTimeout: 30_000,
    // postgres.js's Workers build rejects a pending read when a connection is closed on purpose
    // ("socket has been closed" / "Stream was cancelled"). It is noise from closing, not a
    // failure, so only those two messages are ignored; any other unhandled error still fails.
    onUnhandledError(error) {
      if (/This socket has been closed|Stream was cancelled/.test(error.message)) return false;
    },
  },
});
