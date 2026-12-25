import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { z } from "zod";
import { forTenant } from "../src/db/client.ts";
import { offline, databases, vectors } from "./embedding-client.ts";
import { nearest, threshold, rankProducts } from "../src/retrieval.ts";

const codes = ["P03", "P07", "P11"];
const prompts = codes.map((id) => "What is product " + id + "?");
async function evaluate() {
  if (offline && !process.argv.includes("--fixtures")) {
    execFileSync(process.execPath, ["scripts/test-sales.ts", "--eval"], {
      stdio: "inherit",
    });
    return;
  }
  const cases = z
    .array(
      z.strictObject({
        company: z.enum(["demo", "enterprise"]),
        question: z.string().min(1),
        expected: z.union([
          z.literal("abstain"),
          z.strictObject({
            document: z.string(),
            line: z.number().int().positive(),
          }),
        ]),
      }),
    )
    .length(12)
    .parse(JSON.parse(readFileSync("evals/retrieval.json", "utf8")));
  let hits = 0,
    abstentions = 0;
  const cutoff = threshold(offline);
  console.log(offline ? "Offline" : "bge-m3", "threshold", cutoff);
  for (const job of databases()) {
    const tests = cases.filter((t) => t.company === job.orgId);
    if (
      new Set(tests.map((t) => t.question)).size !== 6 ||
      tests.length !== 6 ||
      tests.filter((t) => t.expected === "abstain").length !== 1
    )
      throw Error("Invalid company question set");
    const batch = await vectors([
      ...tests.map((t) => t.question),
      ...(job.orgId === "demo" ? prompts : []),
    ]);
    await forTenant(job, async (c) => {
      if (!offline) await c.query("SET LOCAL ROLE stockroom_owner");
      for (const [i, { expected, question }] of tests.entries()) {
        const rows = await nearest(c, batch[i], offline);
        const target =
          expected === "abstain"
            ? rows[0]
            : rows.find(
                (r) =>
                  r.document === expected.document && r.line === expected.line,
              );
        const score = target?.similarity ?? -1;
        const pass = expected === "abstain" ? score < cutoff : score >= cutoff;
        if (pass) {
          if (expected === "abstain") abstentions++;
          else hits++;
        }
        console.log(
          job.orgId,
          pass ? "PASS" : "FAIL",
          score.toFixed(3),
          question,
        );
      }
      if (job.orgId === "demo")
        for (const [i, id] of codes.entries()) {
          const semantic = await rankProducts(c, batch[6 + i]);
          const hybrid = await rankProducts(c, batch[6 + i], prompts[i]);
          if (hybrid[0]?.product_id !== id) process.exitCode = 1;
          const words = await c.query(
            "SELECT product_id FROM products WHERE org_id=current_setting('app.tenant_id',true) AND lower(product_id)=ANY(regexp_split_to_array(lower($1),'[^a-z0-9-]+'))",
            [prompts[i]],
          );
          console.log(
            id,
            "words",
            words.rows.map((r) => r.product_id),
            "meaning",
            semantic.map((r) => r.product_id),
            "hybrid",
            hybrid.map((r) => r.product_id),
          );
        }
    });
  }
  console.log(
    "Found in top three",
    hits + "/10",
    "Correct abstentions",
    abstentions + "/2",
  );
  if (hits !== 10 || abstentions !== 2) process.exitCode = 1;
}
evaluate().catch((e) => {
  console.error("Evaluation failed", e.code ?? e.name);
  process.exitCode = 1;
});
