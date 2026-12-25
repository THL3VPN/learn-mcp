import { URL } from "node:url";
import { targets } from "../src/db/bindings.ts";
import { embed, model, validateBatch } from "../src/embeddings.ts";
export const offline = process.env.EMBEDDINGS === "test";
const companies = [
  ["demo", "HYPERDRIVE", "ep-muddy-truth-be9kd3vv.c-9.us-east-2.aws.neon.tech"],
  [
    "enterprise",
    "HYPERDRIVE_ENTERPRISE",
    "ep-ancient-silence-bo57fgj5.c-11.us-east-2.aws.neon.tech",
  ],
] as const;

export async function vectors(text: string[]) {
  if (offline) return embed({ EMBEDDINGS: "test" }, text);
  const { WORKERS_AI_ACCOUNT_ID: account, WORKERS_AI_API_TOKEN: token } =
    process.env;
  if (!account || !/^[a-f0-9]{32}$/.test(account) || !token)
    throw new Error(
      "Set WORKERS_AI_ACCOUNT_ID and WORKERS_AI_API_TOKEN in .workers-ai.local",
    );
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(30000),
      redirect: "error",
    },
  );
  if (!response.ok) throw new Error(`Workers AI HTTP ${response.status}`);
  const body = (await response.json()) as { success: boolean; result: unknown };
  if (!body.success) throw new Error("Workers AI request failed");
  return validateBatch(body.result, text.length);
}

export function databases() {
  return companies.map(([orgId, binding, host]) => {
    const url = process.env[targets[binding].variable] ?? "";
    const db = new URL(url);
    if (
      offline
        ? db.hostname !== "127.0.0.1" || !!db.search
        : db.hostname !== host ||
          db.pathname !== "/neondb" ||
          db.username !== "neondb_owner"
    )
      throw new Error("Unexpected embedding database target");
    return { orgId, binding, url };
  });
}
