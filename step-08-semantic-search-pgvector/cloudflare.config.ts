import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-08",
    compatibilityDate: "2026-12-22",
    entrypoint,
    env: {
      AI: bindings.ai(),
      AUTH_DB: bindings.d1({
        id: "a0df3568-7098-4cc0-abc4-a63ac855c4d1",
        name: "learn-mcp-step-08-auth",
      }),
      BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-08.johntmoy13.workers.dev"),
      BETTER_AUTH_SECRET: bindings.secret(),
      SETTINGS: bindings.kv({ id: "7e472bb883d242899ec93422fa20291f" }),
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: "50ec28f928c44a449fb3d397de3d1590" }),
      HYPERDRIVE: bindings.hyperdrive({ id: "18b3adddd8034e8eb1795ba2fe53c530" }),
    },
  },
});
