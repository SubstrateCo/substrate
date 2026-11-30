import { contactFields, messageRecordSource } from "../contacts/input.ts";
import { accountFields, dealFields } from "./input.ts";
import { z } from "zod";

export const crmFromMessage = z.discriminatedUnion("kind", [
  messageRecordSource
    .extend({ kind: z.literal("account"), fields: accountFields.strict() })
    .strict(),
  messageRecordSource
    .extend({ kind: z.literal("contact"), fields: contactFields.strict() })
    .strict(),
  messageRecordSource.extend({ kind: z.literal("deal"), fields: dealFields.strict() }).strict(),
]);
export type CrmFromMessage = z.output<typeof crmFromMessage>;
export type CrmFromMessageInput = z.input<typeof crmFromMessage>;

export interface CrmFromMessageResult {
  entityId: string;
  entityType: "account" | "contact" | "deal";
}
