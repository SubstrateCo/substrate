import type { EntityRules } from "../access/entity-rules.ts";

export const interfaceEntityRules = {
  interface: { apps: ["interfaces"], sharing: "admins" },
} as const satisfies EntityRules<"interface">;
