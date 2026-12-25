import { hashPassword } from "better-auth/crypto";
import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
const accounts = ["alice", "bob"].map((name) => ({
  name,
  email: name + "@stockroom.example",
  password: randomBytes(24).toString("base64url"),
  id: randomUUID(),
}));
const now = new Date().toISOString();
const sql = await Promise.all(
  accounts.map(
    async ({ id, name, email, password }) =>
      `INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt) VALUES ('${id}','${name}','${email}',1,'${now}','${now}');
INSERT INTO account(id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES ('${randomUUID()}','${id}','credential','${id}','${await hashPassword(password)}','${now}','${now}');`,
  ),
);
// Match the two operator-provisioned Step 09 routes. No passwords in SQL.
sql.unshift(`INSERT INTO organization(id,name,slug,createdAt) VALUES
  ('demo','North Supply','north-supply','${now}'),
  ('enterprise','South Retail','south-retail','${now}');`);
for (const [org, person, role] of [
  ["demo", accounts[0], "member"],
  ["enterprise", accounts[0], "admin"],
  ["enterprise", accounts[1], "member"],
] as const) {
  sql.push(`INSERT INTO member(id,organizationId,userId,role,createdAt)
    VALUES ('${randomUUID()}','${org}','${person.id}','${role}','${now}');`);
}
writeFileSync(".dev.vars.accounts", JSON.stringify(accounts, null, 2), {
  mode: 0o600,
  flag: "wx",
});
writeFileSync(".dev.vars.seed.sql", sql.join("\n"), {
  mode: 0o600,
  flag: "wx",
});
