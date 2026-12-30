import { storedConversationKind } from "../../messaging/input.ts";
import { sidebarSectionLimits } from "../../messaging/sidebar/sidebar.ts";
import { sidebarRecordTypes } from "../../records/registry.ts";
import { id, requestId } from "./shared.ts";
import { z } from "zod";

const sectionRef = z.object({ id, name: z.string() });
const sectionName = z.string().trim().min(1).max(sidebarSectionLimits.name);
const position = z
  .number()
  .int()
  .min(1)
  .max(sidebarSectionLimits.sections)
  .describe("Where the group goes: 1 is first. A number past the last group moves it last.");
const recordType = z
  .enum(sidebarRecordTypes)
  .optional()
  .describe(
    "The sidebar-capable record type. Omit for conversations. Groups are separate for each type.",
  );
const movedSection = sectionRef.extend({ created: z.boolean() }).nullable();
const groupResult = z.object({
  deleted: z.boolean(),
  sections: z.array(sectionRef).describe("Every group after the change, in sidebar order."),
});

export const sidebarTools = {
  list_sidebar_sections: {
    title: "List sidebar groups",
    description:
      "List the owner's private sidebar groups and their readable items in order, excluding built-in sections. Set recordType for a record sidebar; omit for conversations. Use update_sidebar_sections for membership and group edits.",
    readOnly: true,
    input: z.strictObject({ recordType }),
    output: z.union([
      z.object({
        sections: z.array(
          sectionRef.extend({
            conversations: z.array(
              z.object({ id, kind: storedConversationKind, name: z.string() }),
            ),
          }),
        ),
      }),
      z.object({
        sections: z.array(
          sectionRef.extend({
            records: z.array(z.object({ id, name: z.string() })),
          }),
        ),
      }),
    ]),
  },
  update_sidebar_sections: {
    title: "Update sidebar groups",
    description:
      "Organize only the owner's private sidebar, not record content or access. Set recordType and move recordIds for a record sidebar; omit recordType and move conversationIds for conversations. Move to a section name (created if missing); null restores built-in placement. Names are case-insensitive. Rename or reorder with position (1 first); delete dissolves a group without deleting its items. Updates run atomically in input order. Name each group once, including renamed aliases, and move each item once, at most 50 items total. Record moves need view access; conversation moves need owner membership and cannot include record discussions. Reuse requestId only for identical input.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    targets: [
      { field: "updates[].conversationIds[]", access: "conversation" },
      { field: "updates[].recordIds[]", access: "view", type: sidebarRecordTypes },
      { field: "updates[].afterRecordId", access: "view", type: sidebarRecordTypes },
    ],
    input: z
      .strictObject({
        requestId,
        recordType,
        updates: z
          .array(
            z.discriminatedUnion("action", [
              z.strictObject({
                action: z.literal("move"),
                conversationIds: z.array(id).min(1).max(50).optional(),
                recordIds: z.array(id).min(1).max(50).optional(),
                section: sectionName
                  .nullable()
                  .describe("Group name, created if missing; null ungroups."),
                afterRecordId: id
                  .nullable()
                  .optional()
                  .describe(
                    "For record moves only: place this batch after a record in the destination group. null places it first; omit to append.",
                  ),
              }),
              z.strictObject({
                action: z.literal("rename"),
                section: sectionName,
                name: sectionName,
                position: position.optional(),
              }),
              z.strictObject({ action: z.literal("reorder"), section: sectionName, position }),
              z.strictObject({ action: z.literal("delete"), section: sectionName }),
            ]),
          )
          .min(1)
          .max(50),
      })
      .superRefine((input, ctx) => {
        for (const [index, update] of input.updates.entries()) {
          if (update.action !== "move") continue;
          const records = input.recordType !== undefined;
          if (
            records
              ? !update.recordIds || update.conversationIds !== undefined
              : !update.conversationIds ||
                update.recordIds !== undefined ||
                update.afterRecordId !== undefined
          )
            ctx.addIssue({
              code: "custom",
              path: ["updates", index],
              message: records
                ? "With recordType, supply recordIds and omit conversationIds."
                : "For conversations, supply conversationIds and omit recordIds and afterRecordId.",
            });
        }
      }),
    output: z.strictObject({
      records: z.array(
        z.union([
          z.object({
            action: z.literal("move"),
            section: movedSection,
            conversationIds: z.array(id),
          }),
          z.object({ action: z.literal("move"), section: movedSection, recordIds: z.array(id) }),
          groupResult.extend({ action: z.literal("rename") }),
          groupResult.extend({ action: z.literal("reorder") }),
          groupResult.extend({ action: z.literal("delete") }),
        ]),
      ),
    }),
  },
} as const;
