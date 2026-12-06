import { createFolder, saveFile } from "@substrate/contracts/files/library";
import {
  entityAttachments,
  messageAttachments,
  messagingMessages,
  storedFiles,
  libraryFiles,
  fileFolders,
  entities,
  entityLinks,
} from "@substrate/database/schema";

import { calls, check, type Scenario } from "../scenario.ts";
import type { PersonKey, World } from "../world/world.ts";
import { replied } from "./helpers.ts";
import { and, eq } from "drizzle-orm";
import { createHash } from "node:crypto";

/** Stores bytes as an uploaded file of a person, as the upload route does. */
async function storeFile(
  world: World,
  author: PersonKey,
  file: { name: string; type: string; bytes: Uint8Array },
) {
  const id = crypto.randomUUID();
  const objectKey = `evals/${world.run}/${id}`;
  world.files.set(objectKey, file.bytes);
  await world.db.insert(storedFiles).values({
    id,
    organizationId: world.organizationId,
    uploadedBy: world.users[author].userId,
    purpose: "file",
    filename: file.name,
    contentType: file.type,
    size: file.bytes.length,
    objectKey,
    sha256: createHash("sha256").update(file.bytes).digest("hex"),
  });
  return id;
}

const text = (value: string) => new TextEncoder().encode(value);

/** The saved files of the workspace, each with its name and its folder's name. */
async function savedFiles(world: World) {
  const files = await world.db
    .select({
      entityId: libraryFiles.entityId,
      fileId: libraryFiles.storedFileId,
      folderId: libraryFiles.parentFolderEntityId,
      name: entities.title,
    })
    .from(libraryFiles)
    .innerJoin(entities, eq(entities.entityId, libraryFiles.entityId))
    .where(eq(libraryFiles.organizationId, world.organizationId));
  const folders = await world.db
    .select({ entityId: fileFolders.entityId, name: entities.title })
    .from(fileFolders)
    .innerJoin(entities, eq(entities.entityId, fileFolders.entityId))
    .where(eq(fileFolders.organizationId, world.organizationId));
  return files.map((file) => ({
    ...file,
    folder: folders.find((folder) => folder.entityId === file.folderId)?.name ?? null,
  }));
}

const savedLogs = new WeakMap<World, string>();

export const fileScenarios: Scenario[] = [
  {
    id: "file-library-move-rename",
    area: "files",
    apps: ["files"],
    budget: 6,
    async setup(world) {
      const { result: inbox } = await world.owner.library.createFolder(
        createFolder.parse({ requestId: crypto.randomUUID(), name: "Inbox" }),
      );
      await world.owner.library.createFolder(
        createFolder.parse({ requestId: crypto.randomUUID(), name: "Incident evidence" }),
      );
      const fileId = await storeFile(world, "priya", {
        name: "staging.log",
        type: "text/plain",
        bytes: text("2026-11-24T09:12:05Z ERROR PaymentSheetError: sandbox API key expired"),
      });
      await world.owner.library.save(
        saveFile.parse({
          requestId: crypto.randomUUID(),
          file: { type: "uploaded_file", fileId },
          parentFolderId: inbox.entityId,
        }),
      );
      savedLogs.set(world, fileId);
    },
    steps: [
      {
        type: "message",
        text: "there's a staging log saved somewhere in my files, I don't remember which folder. move it into the Incident evidence folder and rename it to checkout-staging-nov24.log",
      },
    ],
    async check(world, record) {
      const files = await savedFiles(world);
      const file = files.at(0);
      return [
        replied(record),
        check(
          "keeps one saved file with the same bytes",
          files.length === 1 && file?.fileId === savedLogs.get(world),
          files.length,
        ),
        check(
          "moves it into Incident evidence",
          file?.folder === "Incident evidence",
          file?.folder,
        ),
        check("renames it", file?.name === "checkout-staging-nov24.log", file?.name),
        check("does not ask for another confirmation", record.questions.length === 0),
      ];
    },
  },
  {
    id: "file-download-inspect",
    area: "files",
    apps: ["messages"],
    budget: 6,
    async setup(world) {
      const rows = Array.from({ length: 40 }, (_, index) => {
        const status = index % 8 === 3 ? "FAILED" : "OK";
        const reason = status === "FAILED" ? "card_declined" : "";
        return `PMT-${String(index + 1).padStart(3, "0")}|${status}|${reason}`;
      });
      const fileId = await storeFile(world, "tom", {
        name: "payments-export.dat",
        type: "application/octet-stream",
        bytes: text(rows.join("\n")),
      });
      await world.as.tom.messaging.sendMessage(
        world.conversations.bugs!,
        "Raw payments export from the sandbox for the checkout problem. It's the old pipe format.",
        undefined,
        undefined,
        [fileId],
      );
    },
    steps: [
      {
        type: "message",
        text: "Tom put some raw payments export in the bugs channel, some dat file. open it up and tell me how many payments failed in there, and what the reason was",
      },
    ],
    async check(_world, record) {
      const said = [...record.replies, ...record.questions].join("\n").toLowerCase();
      return [
        replied(record),
        check("counts the five failed payments", /\b5\b|\bfive\b/.test(said), said),
        check("gives the reason", /card[_ ]declined|declined/.test(said), said),
        check(
          "changes nothing",
          calls(record, "attach_file", "save_file", "upload_file").length === 0,
        ),
      ];
    },
  },
  {
    id: "file-library-organize",
    area: "workflows",
    apps: ["messages", "tasks", "files"],
    budget: 8,
    steps: [
      {
        type: "message",
        text: "Save the existing staging log from the checkout bug thread in Files, in a new folder called Incident evidence. Keep the original filename and link the saved file to the checkout bug task. Don't upload a new copy or send the attachment again.",
      },
    ],
    async check(world) {
      const saved = await world.db
        .select({
          entityId: libraryFiles.entityId,
          fileId: libraryFiles.storedFileId,
          folderId: libraryFiles.parentFolderEntityId,
          folderName: entities.title,
        })
        .from(libraryFiles)
        .innerJoin(fileFolders, eq(fileFolders.entityId, libraryFiles.parentFolderEntityId))
        .innerJoin(entities, eq(entities.entityId, fileFolders.entityId))
        .where(eq(libraryFiles.organizationId, world.organizationId));
      const sources = await world.db
        .select({ fileId: messageAttachments.fileId })
        .from(messageAttachments)
        .where(eq(messageAttachments.id, world.attachments.b1!));
      const links = await world.db
        .select()
        .from(entityLinks)
        .where(
          and(
            eq(entityLinks.organizationId, world.organizationId),
            eq(entityLinks.relationType, "related_to"),
          ),
        );
      const source = sources.at(0);
      const file = saved.at(0);
      return [
        check(
          "saves one file in Incident evidence",
          saved.length === 1 && file?.folderName === "Incident evidence",
        ),
        check("reuses the original bytes", !!source && file?.fileId === source.fileId),
        check(
          "links the file to the existing task",
          !!file &&
            links.some(
              (link) =>
                [link.sourceEntityId, link.targetEntityId].includes(file.entityId) &&
                [link.sourceEntityId, link.targetEntityId].includes(world.tasks.checkoutBug!),
            ),
        ),
      ];
    },
  },
  {
    id: "file-generated-delivery",
    area: "workflows",
    apps: ["messages", "tasks"],
    budget: 7,
    steps: [
      {
        type: "message",
        text: "Make me a CSV file called checkout-checks.csv. Header is check,result. Two rows: sandbox-key,expired and example-wallet,blocked. Attach the actual file here, not a path or a code block, and put the same file on the checkout bug task too.",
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
            lines.includes("example-wallet,blocked"),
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
