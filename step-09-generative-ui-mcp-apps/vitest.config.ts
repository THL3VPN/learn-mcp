import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

if (process.env.SALES_TEST_URL && new URL(process.env.SALES_TEST_URL).hostname !== "127.0.0.1")
  throw new Error("Order tests require the disposable local PostgreSQL database.");

// Keep tests isolated from any Neon development credentials.
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE =
  process.env.SALES_TEST_URL ?? "postgresql://disabled:disabled@127.0.0.1:1/disabled";

process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE =
  process.env.SALES_TEST_URL?.replace(/\/postgres$/, "/dedicated") ??
  "postgresql://disabled:disabled@127.0.0.1:1/dedicated";

export default defineConfig({
  test: { setupFiles: ["./test/setup.ts"] },
  plugins: [
    cloudflareTest({
      remoteBindings: false,
      // Latest date supported by the locked Vitest runtime. Keep deployment on the creation date.
      miniflare: {
        bindings: { EMBEDDINGS: "test" },
        compatibilityDate: "2026-12-17",
      },
      config: true,
    }),
  ],
});
