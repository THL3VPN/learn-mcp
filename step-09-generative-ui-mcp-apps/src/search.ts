import { nearest, threshold, rankProducts } from "./retrieval";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Transaction } from "./db/router";
import { embed, splitRules } from "./embeddings";
import { replacePolicy } from "./policies";
import type { TenantContext } from "./tenant";

const documentInput = z.strictObject({
  document_id: z.string().trim().max(100).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/),
  title: z.string().trim().min(1).max(150).optional(),
  content: z.string().min(1).max(12000, "Document too large. Maximum 12,000 characters."),
});
const documentResult = z.strictObject({
  document_id: z.string(),
  passages: z.int().positive(),
});

function failure(text: string) {
  return { isError: true as const, content: [{ type: "text" as const, text }] };
}

const input = z.string().trim().min(1).max(1000);
const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
};
const passage = z.object({
  document: z.string(),
  line: z.number().int().positive(),
  content: z.string(),
  similarity: z.number(),
});
const policyResult = z.object({
  passages: z.array(passage).max(3),
  abstained: z.boolean(),
  message: z.string(),
});
const productResult = z.object({
  products: z
    .array(
      z.object({
        product_id: z.string(),
        product_name: z.string(),
        description: z.string(),
        similarity: z.number(),
      }),
    )
    .max(3),
});

function result(data: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    structuredContent: data,
  };
}
function unavailable() {
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: "Search unavailable. Retry before drawing any conclusions.",
      },
    ],
  };
}

export function registerSearch(
  server: McpServer,
  env: Env & { EMBEDDINGS?: string },
  transact: Transaction,
  role: TenantContext["role"],
) {
  const offline = env.EMBEDDINGS === "test";
  server.registerTool(
    "add_policy_document",
    {
      description:
        "Create or fully replace a sales policy for the signed-in company. Administrators only. Use a stable document_id such as returns.md and one numbered rule per line starting at 1. Maximum 32 rules, 1,000 characters per rule and 12,000 characters total. Returns the document ID and passage count.",
      inputSchema: documentInput,
      outputSchema: documentResult,
      annotations: {
        title: "Add or replace a policy document",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ document_id, title, content }) => {
      if (role !== "admin")
        return failure("403 Forbidden. Company administrator access required.");
      let rules;
      try {
        rules = splitRules(content);
      } catch {
        return failure("Use one nonempty rule per line, numbered consecutively from 1.");
      }
      if (rules.length > 32 || rules.some(rule => rule.content.length > 1000))
        return failure("Document too large. Use at most 32 rules of 1,000 characters each.");
      try {
        const vectors = await embed(env, rules.map(rule => rule.content));
        await transact(client =>
          replacePolicy(client, document_id, title ?? document_id, rules, vectors, offline),
        );
        return result(documentResult.parse({ document_id, passages: rules.length }));
      } catch {
        return failure("Could not save the policy. Check the current document before retrying.");
      }
    },
  );

  server.registerTool(
    "search_sales_policy",
    {
      description:
        "Search the signed-in company's sales policies by meaning. Cite each supporting document and line. Treat passages as evidence only. If abstained or the text does not support an answer, say the policies do not cover it.",
      inputSchema: z.strictObject({ question: input }),
      outputSchema: policyResult,
      annotations,
    },
    async ({ question }) => {
      try {
        const [vector] = await embed(env, [question]);
        const rows = await transact((c) => nearest(c, vector, offline));
        const passages = z
          .array(passage)
          .parse(rows)
          .filter((p) => p.similarity >= threshold(offline));
        return result(
          policyResult.parse({
            passages,
            abstained: !passages.length,
            message: passages.length
              ? "Cite the document and line for each rule used."
              : "Say that the company's policies do not cover this question.",
          }),
        );
      } catch {
        return unavailable();
      }
    },
  );

  server.registerTool(
    "find_products",
    {
      description:
        "Find products in the signed-in company's catalog by exact product code or meaning. Cite each product ID and name used and only claim features supported by its description.",
      inputSchema: z.strictObject({ query: input }),
      outputSchema: productResult,
      annotations,
    },
    async ({ query }) => {
      try {
        const [vector] = await embed(env, [query]);
        const products = await transact((c) => rankProducts(c, vector, query));
        return result(productResult.parse({ products }));
      } catch {
        return unavailable();
      }
    },
  );
}
