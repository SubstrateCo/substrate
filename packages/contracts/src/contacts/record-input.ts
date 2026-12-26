import type { ActorType } from "../records/registry.ts";
import { createTaskFields } from "../tasks/input.ts";
import { exportFormat, recordListFields, workspaceInput } from "../workspace.ts";
import { contactsRecord } from "./input.ts";
import { z } from "zod";

export { contactRecordTypes } from "./records.ts";

export const contactRecordWrite = contactsRecord.extend({
  action: z.literal("createFollowUp"),
  requestId: z.uuid(),
  projectEntityId: z.uuid(),
  ...createTaskFields.shape,
  consentToTaskAudience: z.literal(true),
});
export type ContactRecordWrite = z.output<typeof contactRecordWrite>;

export const contactsExport = workspaceInput.extend({
  kind: z.enum(["contacts", "companies"]).default("contacts"),
  archived: recordListFields.archived,
  search: recordListFields.search,
  format: exportFormat.optional(),
});
export type ContactsExport = z.output<typeof contactsExport>;

/** An actor from an authoritative current-organization response. */
export type RecordActor = {
  entityId: string;
  userId: string | null;
  type: ActorType;
};
