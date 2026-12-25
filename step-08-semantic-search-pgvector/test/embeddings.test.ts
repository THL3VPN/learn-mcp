import { env } from "cloudflare:workers";
import { expect, test, vi } from "vitest";
import { embed, model, splitRules, validateBatch } from "../src/embeddings.ts";

test("offline test binding produces repeatable vectors", async () => {
  expect((env as Env & { EMBEDDINGS?: string }).EMBEDDINGS).toBe("test");
  const batch = ["first order", "opened returns"];
  const vectors = await embed(env, batch);
  expect(vectors).toEqual(await embed(env, batch));
  expect(vectors[0]).toHaveLength(1024);
  expect(vectors[1]).not.toEqual(vectors[0]);
});

test("real binding contract checks every vector and batch length", async () => {
  const valid = Array(1024).fill(1);
  const run = vi.fn().mockResolvedValue({ data: [valid] });
  await expect(embed({ AI: { run } }, ["returns"])).resolves.toEqual([valid]);
  expect(run).toHaveBeenCalledWith(model, { text: ["returns"] });
  for (const bad of [
    [],
    valid.slice(1),
    [...valid, 1],
    Array(1024).fill(0),
    [...valid.slice(1), Infinity],
    [...valid.slice(1), "1"],
  ])
    expect(() => validateBatch({ data: [valid, bad] }, 2)).toThrow("1,024");
  expect(() => validateBatch({ data: [valid] }, 2)).toThrow("1,024");
});

test("each numbered rule is one citation", () => {
  expect(splitRules("1. First.\r\n2. Second.\n")).toEqual([
    { line: 1, content: "First." },
    { line: 2, content: "Second." },
  ]);
  expect(() => splitRules("1. First\n3. Third")).toThrow();
});
