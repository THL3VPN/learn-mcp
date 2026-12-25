import { URL } from "node:url";
import { readFile } from "node:fs/promises";
import { forTenant } from "../src/db/client.ts";
import { splitRules } from "../src/embeddings.ts";
import { replacePolicy } from "../src/policies.ts";

import { offline, vectors, databases } from "./embedding-client.ts";
async function main() {
  const jobs = databases();
  for (const job of jobs) {
    const { orgId, binding } = job;
    await forTenant({ ...jobs[0], orgId }, async (c) => {
      if (!offline) await c.query("SET LOCAL ROLE stockroom_owner");
      const route = await c.query(
        "SELECT 1 FROM tenants WHERE org_id=$1 AND binding_name=$2",
        [orgId, binding],
      );
      if (!route.rowCount)
        throw new Error("Missing or mismatched company route");
    });
    const rules = splitRules(
      await readFile(
        new URL(`../policies/${orgId}.md`, import.meta.url),
        "utf8",
      ),
    );
    const products = await forTenant(job, async (c) => {
      if (!offline) await c.query("SET LOCAL ROLE stockroom_owner");
      return (
        await c.query<{ product_id: string; description: string }>(
          "SELECT product_id, description FROM products WHERE org_id=$1 AND description IS NOT NULL ORDER BY product_id",
          [orgId],
        )
      ).rows;
    });
    const batch = await vectors([
      ...rules.map((r) => r.content),
      ...products.map((p) => p.description),
    ]);
    await forTenant(job, async (c) => {
      if (!offline) await c.query("SET LOCAL ROLE stockroom_owner");
      await replacePolicy(c, "sales-policy.md", "Sales policy", rules, batch.slice(0, rules.length), offline);
      for (const [i, p] of products.entries()) {
        const result = await c.query(
          `UPDATE products SET description_embedding=$1::vector
          WHERE org_id=$2 AND product_id=$3 AND description=$4`,
          [
            JSON.stringify(batch[rules.length + i]),
            orgId,
            p.product_id,
            p.description,
          ],
        );
        if (!result.rowCount)
          throw new Error("Product changed during embedding");
      }
    });
    console.log(binding, rules.length, "rules,", products.length, "products");
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "";
  console.error(
    /^(Set WORKERS_AI|Workers AI|Expected |Unexpected embedding|Missing or mismatched|Product changed)/.test(
      message,
    )
      ? message
      : "Embedding failed. Check database settings and network access.",
  );
  process.exitCode = 1;
});
