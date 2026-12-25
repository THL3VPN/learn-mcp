import { registerSearch } from "./search";
import { registerWidgets } from "./widgets";
import { registerCompanyTools } from "./company";
import { resolveTenant, type TenantContext } from "./tenant";
import { lookupRoute, tenantTransaction } from "./db/router";
import { AsyncLocalStorage } from "node:async_hooks";
import { makeAuth } from "./auth";
import { requireMcpAuth } from "@better-auth/mcp";
import { page } from "./pages";

import { env } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import { registerSales } from "./sales";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

function result<T extends Record<string, unknown>>(text: string, data: T) {
  return {
    content: [{ type: "text" as const, text }],
    structuredContent: data,
  };
}

function toolError(text: string) {
  return { isError: true as const, content: [{ type: "text" as const, text }] };
}

function createServer() {
  const server = new McpServer({ name: "learn-mcp-step-09", version: "0.1.0" });
  const request = current.getStore();
  if (!request) throw new Error("Missing identity");
  const {identity,transact} = request;
  const { orgId, role } = identity;
  registerCompanyTools(server, identity, env, transact);
  registerSales(server, identity, transact);
  registerWidgets(server);
  registerSearch(server, env, transact, role);
  const schema = z.object({
    tables: z.array(z.object({ relation: z.string(), has_rows: z.boolean() })),
    columns: z.array(
      z.object({
        relation: z.string(),
        column: z.string(),
        type: z.string(),
      }),
    ),
    keys: z.array(z.object({ relation: z.string(), definition: z.string() })),
  });
  server.registerTool(
    "describe_schema",
    {
      description:
        "Use to explain sales tables, columns, primary, unique and foreign keys and which tables contain rows for the signed-in company. Returns no customer records.",
      inputSchema: z.object({}).strict(),
      outputSchema: schema,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async () => {
      try {
        const data = await transact(async (client) => {
          const relations = [
            "staging.flat_sales",
            "public.customers",
            "public.categories",
            "public.products",
            "public.orders",
            "public.order_items",
          ];
          const columns = await client.query(
            `SELECT table_schema || '.' || table_name AS relation,
                    column_name AS "column", data_type AS type
             FROM information_schema.columns
             WHERE table_schema || '.' || table_name = ANY($1::text[])
             ORDER BY relation, ordinal_position`,
            [relations],
          );
          const keys = await client.query(
            `SELECT n.nspname || '.' || t.relname AS relation,
                    pg_get_constraintdef(c.oid) AS definition
             FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
             JOIN pg_namespace n ON n.oid = t.relnamespace
             WHERE c.contype IN ('p', 'f', 'u')
               AND n.nspname || '.' || t.relname = ANY($1::text[])
               AND has_table_privilege(t.oid, 'SELECT')
             ORDER BY relation, c.conname`,
            [relations],
          );
          const tables = await client.query(
            relations
              .map(
                (relation) =>
                  `SELECT '${relation}' AS relation, EXISTS(SELECT 1 FROM ${relation} WHERE org_id=$1) AS has_rows`,
              )
              .join(" UNION ALL "),
            [orgId],
          );
          return schema.parse({
            tables: tables.rows,
            columns: columns.rows,
            keys: keys.rows,
          });
        });
        return result(
          data.columns.length
            ? `Found ${data.columns.length} sales columns.`
            : "Connected to Postgres. No sales tables visible yet.",
          data,
        );
      } catch {
        return toolError(
          "Cannot inspect sales tables. Check the database connection and read permissions.",
        );
      }
    },
  );

  server.registerTool(
    "list_company_members",
    {
      description:
        "List up to 50 company members and their roles (administrators only).",
      inputSchema: z.object({}).strict(),
      outputSchema: z.object({
        members: z.array(z.object({ name: z.string(), role: z.string() })),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async () => {
      if (role !== "admin")
        return toolError(
          "403 Forbidden. Company administrator access required.",
        );
      const { results: members } = await env.AUTH_DB.prepare(
        "SELECT u.name,m.role FROM member m JOIN user u ON m.userId=u.id WHERE m.organizationId=? ORDER BY u.name LIMIT 50",
      )
        .bind(orgId)
        .all<{ name: string; role: string }>();
      return result(`Found ${members.length} members.`, { members });
    },
  );

  return server;
}

const handleMcp = createMcpHandler(createServer, {
  corsOptions: { origin: env.BETTER_AUTH_URL },
});

const current = new AsyncLocalStorage<{identity:TenantContext; transact:ReturnType<typeof tenantTransaction>}>();

export function dispatch(
  identity: TenantContext,
  request: Request,
  ctx: ExecutionContext,
) {
  let transact;
  try {
    transact = tenantTransaction(env, identity);
  } catch {
    return new Response("Company database unavailable", { status: 503 });
  }
  return current.run({identity,transact}, () => handleMcp(request, env, ctx));
}

export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    const origin = env.BETTER_AUTH_URL;
    const oidc = (env as Env & { STAFF_OIDC?: string }).STAFF_OIDC;
    if (
      path !== "/mcp" &&
      !path.startsWith("/api/auth/") &&
      !path.startsWith("/.well-known/")
    )
      return ["/sign-in", "/company", "/consent", "/invitation"].includes(path)
        ? page(path, !!oidc)
        : new Response("Not found", { status: 404 });
    if (path === "/.well-known/oauth-authorization-server")
      request = new Request(origin + path + "/api/auth", request);
    // Remote connector calls are server-to-server and normally omit Origin.
    const browserOrigin = request.headers.get("Origin");
    if (path === "/mcp" && browserOrigin !== null && browserOrigin !== origin)
      return new Response("Origin forbidden", { status: 403 });
    if (!env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32)
      return new Response("Authentication unavailable", { status: 503 });
    const auth = makeAuth(env.AUTH_DB, origin, env.BETTER_AUTH_SECRET, oidc);
    if (path === "/api/auth/oauth2/token") {
      const response = await auth.handler(request);
      if (response.status === 400) {
        // Only log fixed labels. OAuth errors can echo sensitive input.
        const body = await response
          .clone()
          .json<{
            error?: string;
            error_description?: string;
            message?: string;
          }>()
          .catch(() => null);
        const reason = body?.error_description ?? body?.message ?? "";
        const labels = [
          "redirect_uri",
          "code verification failed",
          "code_verifier",
          "resource",
          "client_secret",
          "client_id",
          "verification value",
          "expired",
          "scope",
          "authorization code",
          "client authentication",
          "JWKS",
          "jwks_uri",
          "client assertion",
          "invalid_request",
          "invalid_grant",
          "invalid_client",
          "invalid_target",
        ];
        const label =
          labels.find((key) => reason.includes(key)) ??
          labels.find((key) => body?.error === key) ??
          "other";
        console.warn("OAuth rejected: " + label);
      }
      return response;
    }
    if (path.startsWith("/api/auth/") || path.startsWith("/.well-known/"))
      return auth.handler(request);
    return requireMcpAuth(
      auth,
      async (req, claims) => {
        const resolved = await resolveTenant(env.AUTH_DB, claims, orgId => lookupRoute(env, orgId));
        if (resolved.status === 503) return new Response("Company database unavailable", { status: 503 });
        if (resolved.status === 401) {
          return Response.json(
            {
              jsonrpc: "2.0",
              id: null,
              error: {
                code: -32000,
                message: "Reconnect to select a company.",
              },
            },
            {
              status: 401,
              headers: {
                "WWW-Authenticate":
                  'Bearer error="invalid_token", resource_metadata="' +
                  origin +
                  '/.well-known/oauth-protected-resource/mcp"',
              },
            },
          );
        }
        if (resolved.status === 403)
          return new Response("Membership required", { status: 403 });
        return dispatch(resolved.tenant, req, ctx);
      },
      { resource: origin + "/mcp" },
    )(request);
  },
} satisfies ExportedHandler<Env>;
