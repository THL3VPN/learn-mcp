import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-09",
    compatibilityDate: "2026-12-25",
    entrypoint,
    env: {
      AI: bindings.ai(),
      AUTH_DB: bindings.d1({
        id: "fd3474d4-bc1a-42f3-aed0-62ed82569823",
        name: "learn-mcp-step-09-auth",
      }),
      BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-09.johntmoy13.workers.dev"),
      BETTER_AUTH_SECRET: bindings.secret(),
      SETTINGS: bindings.kv({ id: "17eb5fac07424662bc8477176fe5dadb" }),
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: "a9c03a1934a74390a17326f891f060a6" }),
      HYPERDRIVE: bindings.hyperdrive({ id: "115325391272474a87254a3af158df29" }),
    },
  },
});
