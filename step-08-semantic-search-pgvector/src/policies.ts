import type { Client } from "pg";
import { model, testModel, type splitRules } from "./embeddings.ts";

// The parent upsert locks this document until the caller's tenant transaction commits.
export async function replacePolicy(
  client: Client,
  document: string,
  title: string,
  rules: ReturnType<typeof splitRules>,
  vectors: number[][],
  offline: boolean,
) {
  if (!rules.length || rules.length !== vectors.length) throw new Error("Incomplete policy embeddings");
  await client.query(
    `INSERT INTO public.policy_documents (org_id, document_id, title)
     VALUES (current_setting('app.tenant_id'), $1, $2)
     ON CONFLICT (org_id, document_id) DO UPDATE
     SET title = excluded.title, updated_at = now()`,
    [document, title],
  );
  await client.query(
    `DELETE FROM public.policy_passages
     WHERE org_id = current_setting('app.tenant_id') AND document_id = $1`,
    [document],
  );
  await client.query(
    `INSERT INTO public.policy_passages (org_id, document_id, line, content, embedding, embedding_model)
     SELECT current_setting('app.tenant_id'), $1, rule.line, rule.content, rule.vector::vector, $2
     FROM unnest($3::int[], $4::text[], $5::text[]) AS rule(line, content, vector)`,
    [
      document,
      offline ? testModel : model,
      rules.map(rule => rule.line),
      rules.map(rule => rule.content),
      vectors.map(vector => JSON.stringify(vector)),
    ],
  );
}
