import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
  // The Cloudflare plugin boots workerd, which unit tests do not need.
  plugins: process.env.VITEST ? [] : [cloudflare()],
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
