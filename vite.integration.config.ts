import { defineConfig, mergeConfig } from "vite-plus";
import base from "./vite.config.ts";

// Testcontainers-backed tests. They need Docker, so they are not part of `vp test`.
const config = mergeConfig(
  base,
  defineConfig({
    test: {
      include: ["src/**/*.integration.test.ts"],
      testTimeout: 120_000,
      hookTimeout: 120_000,
      // CI shares one Postgres between files, and each file rebuilds the schema.
      fileParallelism: false,
    },
  }),
);

// mergeConfig concatenates arrays, so the base config's exclude of `*.integration.test.ts`
// would survive the merge and the run would find no tests. Replace it.
config.test = {
  ...config.test,
  include: ["src/**/*.integration.test.ts"],
  exclude: ["node_modules/**"],
};

export default config;
