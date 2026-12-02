import { recordListFields } from "../workspace.ts";
import { crmWorkspace } from "./input.ts";
import { z } from "zod";

export const crmExport = crmWorkspace.extend({
  kind: z.enum(["companies", "contacts", "deals"]),
  archived: recordListFields.archived,
  search: recordListFields.search,
  format: z.enum(["csv", "json"]).optional(),
});
export type CrmExport = z.output<typeof crmExport>;
export const crmRecordExport = crmExport.extend({ kind: z.literal("deals") });
export const contactsExport = crmExport.extend({
  kind: z.enum(["contacts", "companies"]).default("contacts"),
});
