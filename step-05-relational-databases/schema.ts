import { DatabaseSync } from "node:sqlite";
import { makeAuth } from "./src/auth";
export const auth = makeAuth(
  new DatabaseSync(":memory:") as unknown as D1Database,
  "http://localhost:8787",
  crypto.randomUUID(),
);
