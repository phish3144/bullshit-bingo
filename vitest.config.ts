import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

/** Admin password inside worker tests (independent of a local .dev.vars); test/worker/helpers.ts uses the same. */
const TEST_ADMIN_PASSWORD = "test-admin-pw";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["test/unit/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        plugins: [
          cloudflareTest({
            wrangler: { configPath: "./wrangler.jsonc" },
            miniflare: {
              // Test-only bindings: a fixed admin password, and no per-isolate read memo (tests poll the hall).
              bindings: { ADMIN_PASSWORD: TEST_ADMIN_PASSWORD, READ_MEMO_MS: "0" },
            },
          }),
        ],
        test: {
          name: "worker",
          include: ["test/worker/**/*.test.ts"],
        },
      },
    ],
  },
});
