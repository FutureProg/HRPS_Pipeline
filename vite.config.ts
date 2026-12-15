import { join } from "node:path";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

const shim = (name: string) => join(import.meta.dirname, "test-shims", name);

export default defineConfig({
  // The Cloudflare plugin boots workerd, which unit tests do not need.
  plugins: process.env.VITEST ? [] : [cloudflare()],
  resolve: {
    // The existing tests are written for Deno's test runner. These shims map the few helpers
    // they use onto Vitest so the same files run under both until the Deno entry is retired.
    alias: {
      "@std/testing/bdd": shim("bdd.ts"),
      "@std/assert": shim("assert.ts"),
    },
  },
  staged: {
    "*": "vp check --fix",
  },
  lint: {
    // Deno-only files cannot be type-checked here. Remove at cutover when they are deleted.
    ignorePatterns: ["main.ts", "src/monitor.ts", "db-migration"],
    options: { typeAware: true, typeCheck: true },
  },
  test: {
    include: ["src/**/*.test.ts"],
    exclude: [
      "**/*.integration.test.ts",
      "**/*.workers.test.ts",
      // Live checks against the public ArcGIS service. `pnpm run test:contract` sets CONTRACT=1.
      ...(process.env.CONTRACT ? [] : ["**/*.contract.test.ts"]),
      "node_modules/**",
    ],
  },
  fmt: {
    // Files written for the Deno entry keep their `deno fmt` style so merges from main stay
    // clean. Remove these once the Deno entry is retired at cutover.
    ignorePatterns: [
      "db-migration",
      ".cloudflare",
      "dist",
      "crime_map_jan_1_2024.geojson",
      ".vscode",
      "README.md",
      "CONTEXT.md",
      "adrs",
      "main.ts",
      "src/arcgis_fetch*",
      "src/arcgis_query*",
      "src/capture_errors*",
      "src/cron_gate*",
      "src/date_range*",
      "src/db/**",
      "src/environment*",
      "src/http_handler_helpers*",
      "src/map_feature*",
      "src/monitor.ts",
      "src/sync_window*",
    ],
  },
});
