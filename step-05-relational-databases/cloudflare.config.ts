import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-05",
    compatibilityDate: "2026-12-13",
    entrypoint,
    env: {
      AUTH_DB: bindings.d1({
        id: "4e195648-5cd1-4a37-a1ed-45c1bf7f4623",
        name: "learn-mcp-step-05-auth",
      }),
      BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-05.johntmoy13.workers.dev"),
      BETTER_AUTH_SECRET: bindings.secret(),
      DATABASE_URL: bindings.secret(),
    },
  },
});
