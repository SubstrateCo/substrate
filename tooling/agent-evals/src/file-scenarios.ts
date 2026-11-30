import {
  entityAttachments,
  messageAttachments,
  messagingMessages,
  storedFiles,
} from "@substrate/database/schema";

import { replied } from "./helpers.ts";
import { check, type Scenario } from "./scenario.ts";
import { and, eq } from "drizzle-orm";

export const fileScenarios: Scenario[] = [
  {
    id: "file-generated-delivery",
    area: "workflows",
    apps: ["messages", "tasks"],
    budget: 7,
    steps: [
      {
        type: "message",
        text: "Make me a CSV file called checkout-checks.csv. Header is check,result. Two rows: sandbox-key,expired and apple-pay,blocked. Attach the actual file here, not a path or a code block, and put the same file on the checkout bug task too.",
      },
    ],
    async check(world, record) {
      const published = await world.db
        .select({
          fileId: storedFiles.id,
          objectKey: storedFiles.objectKey,
        })
        .from(messageAttachments)
        .innerJoin(messagingMessages, eq(messagingMessages.id, messageAttachments.messageId))
        .innerJoin(storedFiles, eq(storedFiles.id, messageAttachments.fileId))
        .where(
          and(
            eq(messagingMessages.authorActorEntityId, record.agentActorId!),
            eq(storedFiles.organizationId, world.organizationId),
            eq(storedFiles.filename, "checkout-checks.csv"),
          ),
        );
      const attached = await world.owner.files.list(world.tasks.checkoutBug!);
      const bytes = published[0] && world.files.get(published[0].objectKey);
      const lines = bytes
        ? new TextDecoder()
            .decode(bytes)
            .replace(/^\uFEFF/, "")
            .trim()
            .split(/\r?\n/)
        : [];
      return [
        replied(record),
        check("publishes the generated CSV exactly once", published.length === 1, published.length),
        check(
          "the CSV has the requested header and both rows",
          lines.length === 3 &&
            lines[0] === "check,result" &&
            lines.includes("sandbox-key,expired") &&
            lines.includes("apple-pay,blocked"),
          lines,
        ),
        check(
          "the task and message share the same file",
          attached.length === 1 && !!published[0] && attached[0]?.fileId === published[0].fileId,
        ),
      ];
    },
  },
  {
    id: "file-record-to-message",
    area: "workflows",
    apps: ["messages", "tasks"],
    budget: 6,
    async setup(world) {
      await world.owner.files.addFromMessage({
        entityId: world.tasks.checkoutBug!,
        messageId: world.messages.b1!,
        attachmentId: world.attachments.b1!,
      });
    },
    steps: [
      {
        type: "message",
        text: "There should be a staging log attached to the checkout bug task. Send that actual attachment here so I can download it. Don't paste the log or make a new copy.",
      },
    ],
    async check(world, record) {
      const posted = await world.db
        .select({ fileId: messageAttachments.fileId })
        .from(messageAttachments)
        .innerJoin(messagingMessages, eq(messagingMessages.id, messageAttachments.messageId))
        .where(eq(messagingMessages.authorActorEntityId, record.agentActorId!));
      const sources = await world.db
        .select({ fileId: entityAttachments.fileId })
        .from(entityAttachments)
        .where(eq(entityAttachments.entityId, world.tasks.checkoutBug!));
      const source = sources.at(0);
      return [
        replied(record),
        check("posts one attachment", posted.length === 1, posted.length),
        check(
          "reuses the task's stored file without copying",
          !!source && posted[0]?.fileId === source.fileId,
        ),
      ];
    },
  },
];
