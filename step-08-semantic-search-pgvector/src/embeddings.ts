import { z } from "zod";

export const model = "@cf/baai/bge-m3";
export const testModel = "test-lexicon-v1";
const vector = z
  .array(z.number().finite())
  .length(1024)
  .refine((v) => v.some((n) => n !== 0));

export function validateBatch(result: unknown, count: number): number[][] {
  const parsed = z
    .object({ data: z.array(vector).length(count) })
    .safeParse(result);
  if (!parsed.success)
    throw new Error(
      `Expected ${count} nonzero embeddings of 1,024 finite numbers each`,
    );
  return parsed.data.data;
}

// Offline bag of words for repeatable tests. Never store these alongside real vectors.
function lexical(text: string): number[] {
  const values = Array<number>(1024).fill(0);
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    let hash = 0;
    for (const ch of word) hash = Math.imul(hash, 31) + ch.codePointAt(0)!;
    values[hash & 1023]++;
  }
  return values;
}

type Environment = { AI?: Pick<Ai, "run">; EMBEDDINGS?: string };
export async function embed(
  env: Environment,
  text: string[],
): Promise<number[][]> {
  if (!text.length || text.some((t) => !t.trim()))
    throw new Error("Empty embedding input");
  if (env.EMBEDDINGS === "test")
    return validateBatch({ data: text.map(lexical) }, text.length);
  if (!env.AI) throw new Error("Missing Workers AI binding");
  return validateBatch(await env.AI.run(model, { text }), text.length);
}

export function splitRules(document: string) {
  return document
    .trim()
    .split(/\r?\n/)
    .map((row, index) => {
      const match = /^(\d+)\.\s+(.+)$/.exec(row);
      if (!match || Number(match[1]) !== index + 1 || !match[2].trim())
        throw new Error(`Expected one numbered rule on line ${index + 1}`);
      return { line: index + 1, content: match[2].trim() };
    });
}
