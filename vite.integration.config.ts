import { defineConfig, mergeConfig } from "vite-plus";
import base from "./vite.config.ts";

// Testcontainers-backed tests. They need Docker, so they are not part of `vp test`.
export default mergeConfig(
  base,
  defineConfig({
    test: {
      include: ["src/**/*.integration.test.ts"],
      exclude: ["node_modules/**"],
      testTimeout: 120_000,
      hookTimeout: 120_000,
    },
  }),
);
