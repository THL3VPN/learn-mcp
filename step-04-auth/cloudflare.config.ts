import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-04",
    compatibilityDate: "2026-12-12",
    entrypoint,
    env: {
      AUTH_DB: bindings.d1({
        id: "ca058da3-af17-4e39-884e-f7455d166756",
        name: "learn-mcp-step-04-auth",
      }),
      NOTES: bindings.kv({ id: "e9515dda51414b40ac02a73cd7c168fe" }),
      BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-04.johntmoy13.workers.dev"),
      BETTER_AUTH_SECRET: bindings.secret(),
    },
  },
});
