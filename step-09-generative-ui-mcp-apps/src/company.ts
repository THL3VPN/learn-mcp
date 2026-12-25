import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { makeAuth } from "./auth";
import type { Transaction } from "./db/router";
import { tenantKey, type TenantContext } from "./tenant";

const settings = z.strictObject({
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .refine((code) => Intl.supportedValuesOf("currency").includes(code)),
  fiscalYearStart: z.int().min(1).max(12),
  salesThreshold: z.number().min(0).max(999999999999.99).multipleOf(0.01),
});
const email = z.string().trim().max(254).toLowerCase().pipe(z.email());
const read = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const write = { ...read, readOnlyHint: false };
const failure = (text: string) => ({
  isError: true as const,
  content: [{ type: "text" as const, text }],
});
const success = (data: Record<string, unknown>) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data) }],
  structuredContent: data,
});

export function registerCompanyTools(
  server: McpServer,
  ctx: TenantContext,
  env: Pick<Env,"AUTH_DB" | "SETTINGS" | "BETTER_AUTH_URL" | "BETTER_AUTH_SECRET">,
  transact: Transaction,
) {
  const { orgId, userId } = ctx;
  const key = tenantKey(ctx, "settings");
  const adapter = async () =>
    (
      await makeAuth(env.AUTH_DB, env.BETTER_AUTH_URL, env.BETTER_AUTH_SECRET)
        .$context
    ).adapter;
  const guarded = async (
    admin: boolean,
    action: () => Promise<
      ReturnType<typeof success> | ReturnType<typeof failure>
    >,
  ) => {
    if (admin && ctx.role !== "admin")
      return failure("403 Forbidden. Company administrator access required.");
    try {
      return await action();
    } catch {
      return failure(
        "Company operation unavailable. Check the current state before retrying.",
      );
    }
  };
  server.registerTool(
    "list_my_companies",
    {
      description:
        "List your own memberships. Reconnect to choose another company. This does not switch the token.",
      annotations: read,
      inputSchema: z.strictObject({}),
      outputSchema: z.object({
        companies: z.array(
          z.object({
            name: z.string(),
            role: z.string(),
            current: z.boolean(),
          }),
        ),
        message: z.string(),
      }),
    },
    () =>
      guarded(false, async () => {
        const { results } = await env.AUTH_DB.prepare(
          "SELECT o.name,m.role,o.id=? AS active FROM member m JOIN organization o ON o.id=m.organizationId WHERE m.userId=? ORDER BY o.name,o.id",
        )
          .bind(orgId, userId)
          .all<{ name: string; role: string; active: number }>();
        return success({
          companies: results.map(({ name, role, active }) => ({
            name,
            role,
            current: !!active,
          })),
          message: "Reconnect and choose another company to work there.",
        });
      }),
  );

  server.registerTool(
    "get_company_settings",
    {
      description:
        "Read this company's reporting currency, fiscal start month and sales threshold. Null means no settings have been saved.",
      annotations: read,
      inputSchema: z.strictObject({}),
      outputSchema: z.object({ settings: settings.nullable() }),
    },
    () =>
      guarded(false, async () => {
        const cached = settings.safeParse(
          await env.SETTINGS.get(key, "json").catch(() => null),
        );
        if (cached.success) return success({ settings: cached.data });
        const row = await transact(
          async (client) =>
            (
              await client.query(
                'SELECT currency,fiscal_year_start AS "fiscalYearStart",sales_threshold::float8 AS "salesThreshold" FROM company_settings WHERE org_id=$1',
                [orgId],
              )
            ).rows[0],
        );
        if (!row) return success({ settings: null });
        const data = settings.parse(row);
        await env.SETTINGS.put(key, JSON.stringify(data), {
          expirationTtl: 60,
        }).catch(() => undefined);
        return success({ settings: data });
      }),
  );

  server.registerTool(
    "update_company_settings",
    {
      description:
        "Admin only. Replace reporting settings. Use an uppercase ISO currency, fiscalYearStart month 1–12 and nonnegative salesThreshold in major currency units with up to two decimals.",
      annotations: { ...write, destructiveHint: true },
      inputSchema: settings,
      outputSchema: z.object({ settings, cacheCleared: z.boolean() }),
    },
    (data) =>
      guarded(true, async () => {
        await transact(async (client) => {
          await client.query(
            `INSERT INTO company_settings(org_id,currency,fiscal_year_start,sales_threshold)
      VALUES ($1,$2,$3,$4) ON CONFLICT(org_id) DO UPDATE SET currency=excluded.currency,
      fiscal_year_start=excluded.fiscal_year_start,sales_threshold=excluded.sales_threshold`,
            [orgId, data.currency, data.fiscalYearStart, data.salesThreshold],
          );
        });
        const cacheCleared = await env.SETTINGS.delete(key).then(
          () => true,
          () => false,
        );
        return success({ settings: data, cacheCleared });
      }),
  );

  const member = async (address: string) =>
    env.AUTH_DB.prepare(
      "SELECT m.id,m.userId FROM member m JOIN user u ON u.id=m.userId WHERE m.organizationId=? AND u.email=? COLLATE NOCASE",
    )
      .bind(orgId, address)
      .first<{ id: string; userId: string }>();
  server.registerTool(
    "invite_member",
    {
      description:
        "Admin only. Invite one email address as a member of this company. Share the private link manually. No email is sent.",
      annotations: { ...write, idempotentHint: false },
      inputSchema: z.strictObject({ email }),
      outputSchema: z.object({ invitationUrl: z.url(), message: z.string() }),
    },
    ({ email }) =>
      guarded(true, async () => {
        if (await member(email))
          return failure("Already a member of this company.");
        const db = await adapter();
        const pending = await db.findOne<{ id: string }>({
          model: "invitation",
          where: [
            { field: "organizationId", value: orgId },
            { field: "email", value: email },
            { field: "status", value: "pending" },
            { field: "expiresAt", operator: "gt", value: new Date() },
          ],
        });
        const invitation: { id: string } | null =
          pending ??
          (await db.create({
            model: "invitation",
            data: {
              organizationId: orgId,
              inviterId: userId,
              email,
              role: "member",
              status: "pending",
              createdAt: new Date(),
              expiresAt: new Date(Date.now() + 48 * 3600000),
            },
          }));
        if (!invitation) return failure("Could not create invitation.");
        return success({
          invitationUrl:
            env.BETTER_AUTH_URL +
            "/invitation#" +
            encodeURIComponent(invitation.id),
          message:
            "No email sent. Share privately with the invitee. Sign in with the matching verified email.",
        });
      }),
  );

  server.registerTool(
    "remove_member",
    {
      description:
        "Admin only. Remove another member by email from this company. Ask for confirmation before setting confirm to true.",
      annotations: { ...write, destructiveHint: true, idempotentHint: false },
      inputSchema: z.strictObject({
        email,
        confirm: z.boolean().default(false),
      }),
      outputSchema: z.object({ removed: z.boolean(), message: z.string() }),
    },
    ({ email, confirm }) =>
      guarded(true, async () => {
        const target = await member(email);
        if (!target) return failure("Member not found in this company.");
        if (target.userId === userId)
          return failure("You cannot remove yourself.");
        if (!confirm)
          return success({
            removed: false,
            message:
              "Confirm removal of " +
              email +
              " from the current company before retrying with confirm=true.",
          });
        const db = await adapter();
        await db.updateMany({
          model: "invitation",
          where: [
            { field: "organizationId", value: orgId },
            { field: "email", value: email },
            { field: "status", value: "pending" },
          ],
          update: { status: "canceled" },
        });
        const count = await db.deleteMany({
          model: "member",
          where: [
            { field: "organizationId", value: orgId },
            { field: "userId", value: target.userId },
          ],
        });
        if (!count) return failure("Member not found in this company.");
        return success({
          removed: true,
          message: "Membership removed. Access ends on the next call.",
        });
      }),
  );
}
