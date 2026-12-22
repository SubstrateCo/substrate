import {
  companyFields,
  contactFromMessage as contactSource,
  messageRecordSource,
} from "./input.ts";
import { z } from "zod";

export const contactFromMessage = z.union([
  messageRecordSource
    .extend({ kind: z.literal("company"), fields: companyFields.strict() })
    .strict(),
  contactSource.extend({ kind: z.literal("contact").default("contact") }),
]);
export type ContactFromMessage = z.output<typeof contactFromMessage>;
export type ContactFromMessageInput = z.input<typeof contactFromMessage>;

export interface ContactFromMessageResult {
  entityId: string;
  entityType: ContactFromMessage["kind"];
}
