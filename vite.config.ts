import { join } from "node:path";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

const shim = (name: string) => join(import.meta.dirname, "test-shims", name);

export default defineConfig({
  // The Cloudflare plugin boots workerd, which unit tests do not need.
  plugins: process.env.VITEST ? [] : [cloudflare()],
  resolve: {
    // Most tests were written for Deno's test runner (`@std/testing/bdd`, `@std/assert`). These
    // shims map the few helpers they use onto Vitest, so those files run unchanged.
    alias: {
      "@std/testing/bdd": shim("bdd.ts"),
      "@std/assert": shim("assert.ts"),
    },
  },
  staged: {
    "*": "vp check --fix",
  },
  lint: {
    // db-migration is a one-off Deno/MySQL script kept for history, with its own dependencies.
    ignorePatterns: ["db-migration"],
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
    ignorePatterns: ["db-migration", ".cloudflare", "dist", "crime_map_jan_1_2024.geojson"],
  },
});
