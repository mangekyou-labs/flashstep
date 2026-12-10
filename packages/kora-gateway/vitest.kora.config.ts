import { defineConfig } from "vitest/config";

export default defineConfig({ test: { include: ["test/**/*.kora.test.ts"], environment: "node", testTimeout: 60_000, hookTimeout: 120_000 } });
