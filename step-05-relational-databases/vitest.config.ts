import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { setupFiles: ["./test/setup.ts"] },
  plugins: [
    cloudflareTest({
      miniflare: {
        bindings: { DATABASE_URL: process.env.SALES_TEST_URL ?? "" },
      },
      wrangler: { configPath: "./wrangler.jsonc" },
    }),
  ],
});
