// Allowlist shared by the router and the operator's migration runner.
export const targets = {
  HYPERDRIVE: { tier: "shared", variable: "MIGRATION_DATABASE_URL" },
  HYPERDRIVE_ENTERPRISE: {
    tier: "enterprise",
    variable: "ENTERPRISE_MIGRATION_DATABASE_URL",
  },
} as const;
export type Binding = keyof typeof targets;
