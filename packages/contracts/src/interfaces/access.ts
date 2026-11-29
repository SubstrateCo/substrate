import type { EntityRules } from "../access/entity-rules.ts";

export const interfaceEntityRules = {
  interface: { apps: ["interfaces"], sharing: "grants" },
} as const satisfies EntityRules<"interface">;
