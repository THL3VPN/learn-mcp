import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

if (process.env.SALES_TEST_URL && new URL(process.env.SALES_TEST_URL).hostname !== "127.0.0.1")
  throw new Error("Order tests require the disposable local PostgreSQL database.");

// Keep tests isolated from any Neon development credentials.
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE =
  process.env.SALES_TEST_URL ?? "postgresql://disabled:disabled@127.0.0.1:1/disabled";

export default defineConfig({
  test: { setupFiles: ["./test/setup.ts"] },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
    }),
  ],
});
