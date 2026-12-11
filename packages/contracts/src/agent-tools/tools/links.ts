import { contextEntityTypes } from "../../context/input.ts";
import { relationDirections, relationTypes } from "../../records/relations.ts";
import { actor, excerpt, id, jsonRecord, messageRef, timestamp } from "./shared.ts";
import { z } from "zod";

export const linkKinds = ["origin", "mention", "attachment", "discussion"] as const;
/** How many links a record read shows before list_related is needed. */
export const linkPreview = { messages: 5, records: 50 } as const;

const recordType = z.enum(contextEntityTypes);
const kind = z
  .enum(linkKinds)
  .describe(
    "origin: the record was created from the message. mention: the message mentions the record. attachment: someone linked them by hand. discussion: the thread is the record's fixed main discussion and cannot be unlinked.",
  );

/** A record that a message references. */
export const messageRecord = z.object({ type: recordType, id, title: z.string(), kind });

const linkedMessage = messageRef.extend({ author: actor, ...excerpt, createdAt: timestamp, kind });

/** The explicit links of a task, project or CRM record that the reader can see. */
export const recordLinks = z
  .object({
    messages: z
      .array(linkedMessage)
      .describe(
        `The ${linkPreview.messages} newest message links. Use list_related when messageCount is larger.`,
      ),
    messageCount: z.number().int().describe("All message links you can read."),
    records: z
      .array(
        z.object({
          type: recordType,
          id,
          title: z.string(),
          relation: z.enum(relationTypes),
          direction: z
            .enum(relationDirections)
            .describe(
              "related_to has none. blocks and duplicates point from source to target. created_from points from the new record to the record it was created from.",
            ),
        }),
      )
      .describe(`Up to ${linkPreview.records} linked records, newest first.`),
    recordCount: z.number().int().describe("All linked records you can read."),
  })
  .describe(
    "Explicit links you can read. Structural relationships, such as a deal's company, are in the record itself. A link never grants access.",
  );

/** The detail of a contact, company or deal. */
export const linkedRecordDetail = z.object({ record: jsonRecord, linked: recordLinks });
