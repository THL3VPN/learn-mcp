import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-06",
    compatibilityDate: "2026-12-15",
    entrypoint,
    env: {
      AUTH_DB: bindings.d1({
        id: "20df3a9e-db60-4c15-8ce5-c79bc906d0cf",
        name: "learn-mcp-step-06-auth",
      }),
      BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-06.johntmoy13.workers.dev"),
      BETTER_AUTH_SECRET: bindings.secret(),
      HYPERDRIVE: bindings.hyperdrive({ id: "550592ce711e4de59b42ce78d0e1fbd7" }),
    },
  },
});
