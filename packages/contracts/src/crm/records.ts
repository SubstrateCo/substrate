import type { RecordTypes } from "../records/registry.ts";

export const crmRecordKinds = ["company", "contact", "deal"] as const;

export const crmRecordTypes = {
  deal: {
    extensions: true,
    variants: true,
    label: "Deal",
    plural: "Deals",
    apps: ["crm"],
    sharing: "grants",
    context: true,
    search: true,
    managed: true,
    interfaceLink: true,
    archive: true,
    discuss: true,
    attach: true,
    share: true,
    delete: false,
    responsible: { label: "Owner", changed: "owner_changed" },
  },
} as const satisfies RecordTypes<"deal">;
