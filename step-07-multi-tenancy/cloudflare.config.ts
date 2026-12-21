import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-07",
    compatibilityDate: "2026-12-20",
    entrypoint,
    env: {
      AUTH_DB: bindings.d1({
        id: "2b173e07-61cf-4dc3-94b5-bfcc074b95af",
        name: "learn-mcp-step-07-auth",
      }),
      BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-07.johntmoy13.workers.dev"),
      BETTER_AUTH_SECRET: bindings.secret(),
      SETTINGS: bindings.kv({ id: "ed1f15e5b39544d1a48c68631b36e8d5" }),
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: "0476436db28d45228cf3bd5c81d3c7ad" }),
      HYPERDRIVE: bindings.hyperdrive({ id: "585705a8fda4455f82bbfdfefcd01c9f" }),
    },
  },
});
