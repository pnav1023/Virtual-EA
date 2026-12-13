import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts", "src/**/tests/**/*.test.ts"],
    // Tests share one Postgres database and truncate it between cases.
    fileParallelism: false,
  },
});
