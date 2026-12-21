# Stockroom tenant isolation decision

**Decision.** Use shared Neon tables with forced PostgreSQL row-level security (RLS) for most companies. Give each enterprise company a dedicated Neon database and its own uncached Hyperdrive binding. Use a separate Neon project when a contract requires independent point-in-time recovery, a particular region or separate compute. A database on the same branch still shares compute and recovery history.

**Status.** The Step 07 shared branch and the dedicated Neon project each have the same numbered migrations. D1 handles authentication. The shared database owns the routing directory. A dedicated company needs its own configured Hyperdrive binding before the Worker can serve its requests.

## Provision and migrate

| Example company ID | Tier | Worker binding | Database |
| --- | --- | --- | --- |
| `demo` | Shared | `HYPERDRIVE` | `step-07` branch of `hackathon-learn-mcp` |
| `enterprise` | Enterprise | `HYPERDRIVE_ENTERPRISE` | `neondb` in `learn-mcp-step-07-enterprise` |

These are registry entries. They do not create D1 users or grant memberships. Each D1 organization, including a personal company, needs a matching registry entry before its first MCP call. The operator runs `npm run db:register -- <organization-id> HYPERDRIVE` for new shared companies. An existing mapping cannot be overwritten by that command. A unique index reserves each dedicated binding for one organization.

Run `npm run db:migrate:all` inside this folder. It reads the direct owner URLs named in [bindings.ts](src/db/bindings.ts) from the ignored `.env.migrations` file, checks for missing and duplicate targets, and runs each migration ledger in order. Changes commit per migration per database. If a target fails, fix the cause and rerun. Completed versions are checksum-checked and skipped. For another enterprise company, add a new database, a distinct uncached binding and its owner variable to the allowlist, migrate, then register the company. Keep all owner credentials out of the Worker.

[The router](src/db/router.ts) uses a read-only grant on the shared `tenants` table under forced RLS. It selects only the verified company's entry. An unknown route, missing binding or tier mismatch returns 503 before tool execution. Roll out registry entries before enabling access. While a dedicated binding is absent, its company cannot use the shared database as a fallback.

## Comparing the options

| Concern | Shared tables with RLS | Schema per company | Database or Neon project per company |
| --- | --- | --- | --- |
| Isolation | Policies restrict reads and writes by company. An incorrect trusted company setting can expose another company's rows. | Separate namespaces need restricted grants and safe schema selection. An incorrect search path can select another company's tables. | Separate connections and restricted roles limit access. A routing mistake can still pick the wrong database. |
| Cost | Small distributors share compute, connections and one set of tables. | Compute stays shared. Each schema duplicates tables, indexes and administration. | Each database needs provisioning, credentials and monitoring. Separate projects can scale independently but add compute and storage costs as usage grows. |
| Migrations | Apply once per shared database. A bad migration can affect everyone. | Repeat per schema, track versions and recover from partial rollouts. | Run the same numbered migrations per database. Stage rollouts and verify checksums before enabling a route. |
| Noisy neighbours | A large report competes with other companies' orders. Bound queries and enforce company quotas. | Separate tables still compete for CPU, memory and I/O. | Databases on one compute still compete. Separate projects can scale heavy customers independently. |
| Backups and recovery | Restore to an isolated branch, extract only the affected company's related rows and validate before importing. | A schema export is simpler, but shared dependencies and branch-wide recovery still need care. | A logical dump can target one database. A dedicated project permits independent point-in-time recovery without rewinding other companies. |
| Compliance | Demonstrate policy coverage, scoped exports, deletion and access audits. A shared region may rule out some contracts. | Grants help demonstrate separation, but storage, region and recovery remain shared. | A separate project makes residency and recovery boundaries easier to document. Verify retention, access and audit requirements separately, including D1 and logs. |

Stockroom sells the same sales tools to many small companies. One migration path and one set of policies keep that service affordable. Schema per company multiplies migrations without solving compute contention or independent recovery. Review an enterprise move when a customer needs contractual separation or repeatedly disrupts other customers despite limits. Before cutover, pause that company's writes, copy only its rows, reconcile counts and order totals, test isolation, then switch its route and invalidate its caches.

See [Neon's multitenancy guide](https://neon.com/docs/guides/multitenancy) and [lesson 19.7](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/three-ways-to-keep-data-apart/). Neon favours separate projects for independent recovery. Stockroom reserves that operational cost for customers who need it.

## One context per request

1. **Connect.** In [pages.ts](src/pages.ts) and [auth.ts](src/auth.ts), Better Auth uses D1 sessions and memberships. The first session can create a personal company and admin membership. Provision a route before serving its data. The signed-in person selects an eligible company at consent. Validate membership and bind that organization to the grant and token. Reconnect to change companies.
2. **Authenticate.** [index.ts](src/index.ts) already verifies the token, extracts `sub` and `orgId`, and looks up the current role in D1 by both IDs. The [request resolver](src/tenant.ts) checks membership before reading the route. Reject invalid or incomplete tokens with 401. Refuse removed members and unauthorized actions with 403. Demotion takes effect on the next call. Never accept company or user identity from tool arguments, headers, paths, prompts or model text.
3. **Route.** Look up the verified company in a trusted Neon tenant registry using a company-scoped read. Resolve its tier and allowlisted binding name. Dispatch carries the immutable identity and a scoped transaction function. Keep binding selection inside the data layer. Reject missing, disabled or inconsistent routes. Never fall back to demo or shared data. Keep request state out of module globals.
4. **Query.** Business tools receive only a transaction function for database access. Preserve [the transaction boundary](src/db/client.ts) on both tiers. Begin, set `set_config('app.tenant_id', $1, true)` from context, run parameterized queries, then commit or roll back before releasing the connection. Disable Hyperdrive query caching. Use a non-owner connector without `BYPASSRLS`. Force RLS with matching `USING` and `WITH CHECK` on every business table, including staging. Include `org_id` in filters, joins, primary, unique and foreign keys. Keep owner credentials outside the Worker.

See [18.9](https://agentfactory.panaversity.org/building-ai-workers/securing-connectors/what-a-tenant-is/), [18.10](https://agentfactory.panaversity.org/building-ai-workers/securing-connectors/where-the-tenant-comes-from/), [18.14](https://agentfactory.panaversity.org/building-ai-workers/securing-connectors/a-companys-life/) and [19.9](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/one-company-per-transaction/). Stockroom checks membership on every request so it can revoke access before token expiry.

## Company data inventory and plan

The twelve registered tools live in [index.ts](src/index.ts), [sales.ts](src/sales.ts) and [company.ts](src/company.ts). Each receives the same verified request context. Only the router needs to know the tier.

| Tool | Company data and enforcement |
| --- | --- |
| `describe_schema` | Restrict catalog reads to the six allowed relations in the selected database. Scope each row-presence check to the company. RLS alone does not filter catalog metadata. |
| `list_company_members` | Require the current admin role. Bind the company to the D1 member and user join before returning names and roles. Neon policies cannot protect D1. |
| `create_order` | Resolve customer, products and prices inside the company. Write the order and all lines in one transaction. Roll back on any missing item. Give the same error for foreign and unknown IDs. |
| `list_orders` | Scope headers, lines, totals and filters before pagination. The current base64url cursor carries a position. Bind future cursors to company, caller and filters and reject mismatches. |
| `get_sales_summary` | Filter before grouping orders, quantities and revenue by month, product or customer. Scope joined names and counts too. |
| `answer_business_question` | Keep the fixed query list. Bind the company to every query and scope all joins before aggregating or ranking. |
| `compare_designs` | Filter both staging sales and normalized orders before comparing city totals. Scope customer conflicts and examples to the same company. |

| Other surface | Current use and next control |
| --- | --- |
| Auth routes and lifecycle | Better Auth manages sessions, grants, organizations, invitations and memberships in D1. On closure disable access, revoke grants, clear caches and follow the agreed export and deletion policy. |
| Company discovery | `list_my_companies` lists the signed-in user's memberships and marks the token's company. Reconnect to select another company. |
| MCP resources and prompts | None registered. OAuth resource metadata is public protocol information. For future lists, reads, templates and prompt expansion, authorize discovery and execution separately using the same context. Treat identifiers as untrusted. Return caller-dependent lists and reads with `cacheScope: "private"`. |
| Workers KV and settings | `get_company_settings` reads the company cache or the RLS-protected Neon row. Unconfigured companies receive null. `update_company_settings` requires an admin and replaces currency, fiscal start month (1–12) and sales threshold in major units (up to two decimals). This does not convert existing PKR sales. |
| Results and errors | Build text, structured responses, receipts and cursors from the same scoped rows. Distinguish an unconfigured company from zero sales. Suppress SQL details, credentials and clues about foreign records. |
| Logs and traces | The token endpoint logs an allowlisted rejection label. Keep unverified failures free of claimed identities. For authenticated events use `org:<orgId>` from context, request ID, action and outcome. Restrict log access and omit tokens, connection strings, personal details, arguments and results. |
| Operator scripts | [Account setup](scripts/accounts.ts) writes private test credentials and D1 seed SQL. Keep them local. [Migrations](scripts/migrate.ts) and [access checks](scripts/check-access.sql) must cover every approved database. [Seeding](scripts/seed-company.ts) intentionally copies demo rows into a specified test company. Verify the destination and restrict this exception to operators. Keep script logs sanitized. [Sales tests](scripts/test-sales.ts) use disposable local data. |
| Later state and background work | None bound today. Scope user state and limits by `org:<orgId>:user:<userId>`. Carry `{ orgId, userId, requestId }` into jobs and events. Resolve the current route and recheck membership and role before each consequential action. |

See [18.12](https://agentfactory.panaversity.org/building-ai-workers/securing-connectors/what-else-carries-the-company/), [19.10](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/where-the-guarantee-stops/) and [19.11](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/each-companys-own-rules-and-data/).

## Invitations and removal

**Stockroom sends no email.** An admin uses `invite_member` and shares the private 48-hour link directly with the intended recipient. It grants the member role only. The recipient needs an existing account with a verified email matching the invitation. The page offers sign-in and shows the company before acceptance. Better Auth checks the session, verified address, pending status and expiry on the server. The page cannot verify an address or create an account.

The MCP tools use Better Auth's database adapter after the request's admin check. Browser acceptance uses the organization plugin's session endpoint. To remove another member, confirm the address and company before retrying `remove_member` with confirmation. Only the current company's membership and pending invitations for that address are affected. The next request checks D1 again, even with a previously valid token.

## Cache behaviour

The Worker caches settings for 60 seconds under `tenantKey(ctx, "settings")`, or `org:<orgId>:settings`. A successful Neon commit triggers deletion. If deletion fails, `cacheCleared` is false. KV propagation and concurrent reads can briefly return stale settings. Use Neon for decisions requiring current values. Membership and roles never come from KV.

## Tenant isolation results

**Local result — 86 tests passed across 8 files, with no failures or skips.** This includes all 9 tests in [the isolation suite](test/tenancy/isolation.test.ts). The TypeScript check also passed.

Run `npm test` from `step-07-multi-tenancy/` as a non-root user with PostgreSQL server tools (`initdb`, `pg_ctl` and their runtime libraries) on PATH. The [test runner](scripts/test-sales.ts) creates a disposable cluster with shared and dedicated databases, checks the migration histories, runs Vitest in Workers and stops the cluster. The suite uses local D1 and KV. It does not need live Neon credentials. This run used PostgreSQL 16 and the test runtime's 2026-12-17 compatibility date.

Alice is an admin of shared company A (`isolation-a`). Bob is an admin of dedicated company B (`enterprise`). Signed tokens go through the Worker’s MCP authentication and routing code. Positive controls show that Bob can read B’s order and settings. Alice’s attempts to reach them failed.

| Local check | Observed result |
| --- | --- |
| Tool discovery and overrides | The advertised list matched all 12 test cases. Every tool rejected an added `orgId` for B. Adding a tool without a test case breaks the inventory check. |
| Orders and reports | The unsupported order ID argument failed. Foreign customer and product filters returned no rows. A saw only its own order, PKR 11.00 total, company and members. Foreign order creation failed without partial headers. |
| RLS without a filter | The test placed an extra B order in the shared database and verified it was visible under B’s context. Under A, `SELECT org_id, order_id FROM orders` returned only A’s row. Guessing B’s ID read and updated zero rows. |
| Settings and KV | B’s cached value was readable by B. A could neither supply B’s key nor construct it as a key segment. Updating A left B’s cached settings unchanged. |
| Notes, resources and prompts | Step 07 registers no resource or prompt handlers. Discovery, note and order URI reads and the old `summarize_notes` prompt returned HTTP 404 with JSON-RPC code `-32601`. The unknown `get_note` tool returned `-32602`. These checks prove the paths are unavailable. Add data-level tests if handlers return. |
| Membership and switching | A could not remove Bob. A’s invitation belonged only to A. Browser selection of B and a signed token for Alice naming B both received 403. |
| Removal | A reader could access cached settings before removal. The same token received 403 on the next settings call and on tool discovery. |

The first run expected HTTP 200 for an unsupported resource method. The corrected assertion checks the SDK’s 404 and method-not-found code. No server change was needed. Live checks in Claude and ChatGPT remain separate.

Use [18.13](https://agentfactory.panaversity.org/building-ai-workers/securing-connectors/proving-the-sign-in-keeps-companies-apart/), [19.12](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/proving-the-data-stays-apart/), [sign-in checklist F9](https://agentfactory.panaversity.org/building-ai-workers/securing-connectors/field-guide-securing-connectors/#f9-the-multi-tenant-sign-in-checklist) and [data checklist F7](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/field-guide-business-data-and-retrieval/#f7-the-multi-tenant-data-checklist) for review.

## Staff sign-in with one OIDC provider

Step 04 introduced optional company sign-in alongside MCP OAuth. Its code in this fork uses email and password. Step 07 adds a specific rule for the OIDC sign-in path. One operator-configured provider maps to one existing Better Auth organization. The provider authenticates staff. Stockroom chooses the organization and assigns new staff the member role, ignoring any organization or admin claims supplied by the provider.

[The SSO plugin](https://better-auth.com/docs/plugins/sso) handles discovery, PKCE and callback validation. [The provisioning hook](src/sso.ts) requires a signed ID token, a verified matching email and the configured staff domain. A matching domain alone never grants membership. Interactive provider registration and automatic linking to existing password accounts by email are disabled. Use a staff-only IdP application and a company-specific issuer. Do not reuse this provider ID for an unrelated company.

**Two companies.** Suppose Pat signs in through North and is already an admin at South. The chooser preselects North. Pat is a member at North and keeps the admin role at South. Pat can select South when connecting. Each MCP token stays bound to the selected company. Reconnect to choose a different company. A new login preserves existing roles. After removal, the admission record prevents automatic re-enrollment. An admin must explicitly restore membership. Disable access at the IdP and remove D1 membership when offboarding.

### Configure an actual company

1. Apply `migrations/0002_sso.sql` to the Step 07 auth database and identify the intended organization's exact D1 ID. Keep the ID and provider configuration under operator control.
2. Register a confidential OIDC client with the company's identity team. Allow the exact callback `https://learn-mcp-step-07.johntmoy13.workers.dev/api/auth/sso/callback/stockroom-staff` for this Worker. For local testing use the local Better Auth origin with the same path. Request openid, profile and email. The provider must return a stable subject and verified email. Discovery and endpoints must use the trusted issuer origin.
3. Follow the commented `STAFF_OIDC` JSON example in [.dev.vars.example](.dev.vars.example). Store actual values only in the ignored local file or as a Worker secret via `npx wrangler secret put STAFF_OIDC` when publishing. Use the same organization ID as the target environment. The sign-in button stays hidden without this secret.
4. Connect from the client, select **Sign in with company SSO**, confirm the preselected company and consent. Check `list_my_companies`, then verify that a new member cannot list company members. Reconnect for the second company and check its role separately.

The [local test](test/sso.test.ts) uses an isolated D1 database, a simulated issuer and signed test tokens. North and South are fixtures only. A live provider still needs its own registration and client verification.
