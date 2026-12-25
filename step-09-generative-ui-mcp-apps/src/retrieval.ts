import type { Client } from "pg";
import { model, testModel } from "./embeddings.ts";
export const threshold = (offline: boolean) => (offline ? 0.3 : 0.62);
export async function nearest(c: Client, vector: number[], offline: boolean) {
  return (
    await c.query<{
      document: string;
      line: number;
      content: string;
      similarity: number;
    }>(
      `SELECT document_id AS document, line, content, 1 - (embedding <=> $1::vector) AS similarity
         FROM public.policy_passages
         WHERE org_id = current_setting('app.tenant_id',true) AND embedding_model=$2
         ORDER BY embedding <=> $1::vector, document_id, line LIMIT 3`,
      [JSON.stringify(vector), offline ? testModel : model],
    )
  ).rows;
}
export async function rankProducts(c: Client, vector: number[], query = "") {
  return (
    await c.query<{
      product_id: string;
      product_name: string;
      description: string;
      similarity: number;
    }>(
      `SELECT product_id, product_name, description, 1 - (description_embedding <=> $1::vector) AS similarity
         FROM public.products
         WHERE org_id = current_setting('app.tenant_id',true)
           AND description_embedding IS NOT NULL AND description IS NOT NULL
         ORDER BY (lower(product_id) = ANY(regexp_split_to_array(lower($2), '[^a-z0-9-]+'))) DESC, description_embedding <=> $1::vector, product_id LIMIT 3`,
      [JSON.stringify(vector), query],
    )
  ).rows;
}
