CREATE TABLE "ssoProvider" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "issuer" TEXT NOT NULL,
  "oidcConfig" TEXT,
  "samlConfig" TEXT,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "providerId" TEXT UNIQUE NOT NULL,
  "organizationId" TEXT REFERENCES "organization"("id") ON DELETE CASCADE,
  "domain" TEXT NOT NULL
);
-- Keep the first admission after member removal. Only an explicit re-invite restores access.
CREATE TABLE "ssoAdmission" (
  "organizationId" TEXT NOT NULL REFERENCES "organization"("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  PRIMARY KEY ("organizationId", "userId")
);
