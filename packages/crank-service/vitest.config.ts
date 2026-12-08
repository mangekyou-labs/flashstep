import { defineConfig } from "vitest/config";

export default defineConfig({ test: { include: ["test/**/*.test.ts"], exclude: ["test/**/*.fork.test.ts", "test/**/*.surfpool.test.ts"], environment: "node" } });
