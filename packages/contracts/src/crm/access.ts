import type { EntityRules } from "../access/entity-rules.ts";

export const crmEntityRules = {
  account: { apps: ["crm"], sharing: "grants" },
  deal: { apps: ["crm"], sharing: "grants" },
} as const satisfies EntityRules<"account" | "deal">;
