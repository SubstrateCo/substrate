import type { EntityRules } from "../access/entity-rules.ts";

export const tableEntityRules = {
  table: { apps: ["tables"], sharing: "grants" },
  table_row: { apps: ["tables"], parent: "table" },
} as const satisfies EntityRules<"table" | "table_row">;
