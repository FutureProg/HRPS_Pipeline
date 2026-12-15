import { defineConfig } from "vite-plus";

// Live checks against the public HRPS ArcGIS service. They need the internet, so they are not
// part of `vp test`; the weekly Action and `pnpm run test:contract` run them.
export default defineConfig({
  test: {
    include: ["src/**/*.contract.test.ts"],
    testTimeout: 120_000,
  },
  resolve: {
    alias: {
      "@std/testing/bdd": new URL("./test-shims/bdd.ts", import.meta.url).pathname,
      "@std/assert": new URL("./test-shims/assert.ts", import.meta.url).pathname,
    },
  },
});
