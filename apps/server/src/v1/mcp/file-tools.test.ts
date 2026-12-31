import { fileTextPage } from "@substrate/contracts/agent-tools/tools";
import type { MimeType } from "@substrate/contracts/files/mime";
import type { FinalObjectKey } from "@substrate/contracts/files/object-keys";
import type { TurnKind } from "@substrate/contracts/harness-runtime";

import { AccessDeniedError, ValidationError } from "../../../../../packages/database/src/errors";
import { storedFiles } from "../../../../../packages/database/src/schema";
import { detail } from "../../../../../packages/database/src/testing/agent-work/mcp";
import { dmTurn, routineTurn } from "../../../../../packages/database/src/testing/agent-work/turns";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { rejection } from "../../../../../packages/database/src/testing/rejection";
import { agentWorkFixture } from "./test-support";
import { expect, test } from "bun:test";
import sharp from "sharp";

const f = setupDatabase();

async function tools() {
  const fixture = await agentWorkFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const call = <K extends Parameters<typeof fixture.call>[0]>(
    tool: K,
    input: Parameters<typeof fixture.call>[1],
    kind: TurnKind = "interactive",
  ) => fixture.call(tool, input, kind === "interactive" ? turn : routineTurn(turn.origin));
  async function stored(
    filename: string,
    contentType: MimeType,
    bytes: Uint8Array | null,
    userId = "alice",
  ) {
    const objectKey: FinalObjectKey = `objects/${crypto.randomUUID()}`;
    if (bytes) fixture.storage.objects.set(objectKey, bytes);
    const [file] = await f.db
      .insert(storedFiles)
      .values({
        id: crypto.randomUUID(),
        organizationId: f.orgA,
        uploadedBy: userId,
        purpose: "file",
        filename,
        contentType,
        size: bytes?.length || 1,
        objectKey,
        sha256: "a".repeat(64),
      })
      .returning();
    return file!;
  }
  async function project() {
    return (
      await call("create_projects", { requestId: crypto.randomUUID(), records: [{ name: "Bugs" }] })
    ).records[0]!.detail;
  }
  return { ...fixture, turn, call, stored, project };
}

const png = () =>
  sharp({ create: { width: 64, height: 32, channels: 3, background: "#c00" } })
    .png()
    .toBuffer();

test("a bug filed from a message with a screenshot keeps the image visible to the agent", async () => {
  const { alice, call, stored, project } = await tools();
  const channel = await alice.createConversation({ kind: "channel", name: "bugs" });
  const screenshot = await stored("icons.png", "image/png", await png());
  const report = await alice.sendMessage(
    channel.id,
    "Human and agent icons look the same",
    undefined,
    undefined,
    [screenshot.id],
  );
  const file = {
    type: "message_attachment",
    messageId: report.id,
    attachmentId: report.attachments[0]!.id,
  } as const;

  const thread = await call("read_thread", { messageId: report.id });
  expect(thread.root.attachments).toEqual([
    { file, filename: "icons.png", contentType: "image/png", size: screenshot.size },
  ]);
  const conversation = await call("read_conversation", { conversationId: channel.id });
  expect(conversation.items[0]!.attachments.map((item) => item.file)).toEqual([file]);

  const read = await call("read_file", { file });
  if (read.content.kind !== "image") throw new Error(`Expected an image, got ${read.content.kind}`);
  const preview = await sharp(Buffer.from(read.content.data, "base64")).metadata();
  expect(preview).toMatchObject({ format: "webp", width: 64, height: 32 });

  const { id: projectId } = await project();
  const task = (
    await call("create_tasks", {
      requestId: crypto.randomUUID(),
      records: [
        {
          projectId,
          title: "Fix human and agent icons",
          sourceMessageId: report.id,
        },
      ],
    })
  ).records[0]!.detail;
  expect(task.attachments).toEqual([]);
  expect(task.sourceAttachments.map((item) => item.file)).toEqual([file]);
  expect(
    detail("task", await call("get_records", { recordId: task.id })).sourceAttachments,
  ).toEqual(thread.root.attachments);
});

test("read_file pages text, reports unsupported and missing files, and download_file returns the bytes", async () => {
  const { alice, call, stored } = await tools();
  const channel = await alice.createConversation({ kind: "channel", name: "logs" });
  const log = "é".repeat(fileTextPage) + "tail";
  const text = await stored("crash.log", "text/plain", new TextEncoder().encode(log));
  const pdf = await stored("spec.pdf", "application/pdf", new Uint8Array([37, 80, 68, 70]));
  const gone = await stored("gone.txt", "text/plain", null);
  const broken = await stored("broken.png", "image/png", new Uint8Array([1, 2, 3]));
  const message = await alice.sendMessage(channel.id, "Files", undefined, undefined, [
    text.id,
    pdf.id,
    gone.id,
    broken.id,
  ]);
  const [textFile, pdfFile, goneFile, brokenFile] = message.attachments.map((attachment) => ({
    type: "message_attachment",
    messageId: message.id,
    attachmentId: attachment.id,
  }));
  if (!textFile || !pdfFile) throw new Error("Expected the text and PDF attachments.");
  if (!goneFile || !brokenFile) throw new Error("Expected the missing and broken attachments.");

  const first = await call("read_file", { file: textFile });
  expect(first.content).toEqual({
    kind: "text",
    text: "é".repeat(fileTextPage),
    offset: 0,
    nextOffset: fileTextPage,
  });
  expect((await call("read_file", { file: textFile, offset: fileTextPage })).content).toEqual({
    kind: "text",
    text: "tail",
    offset: fileTextPage,
    nextOffset: null,
  });
  for (const file of [pdfFile, goneFile, brokenFile])
    expect((await call("read_file", { file })).content.kind).toBe("unavailable");

  const download = await call("download_file", { file: pdfFile });
  expect(Buffer.from(download.data, "base64")).toEqual(Buffer.from([37, 80, 68, 70]));
  expect(await rejection(call("download_file", { file: goneFile }))).toBeInstanceOf(
    ValidationError,
  );
});

test("files of messages and records the owner cannot open stay closed and unlisted", async () => {
  const { alice, bob, call, stored, project } = await tools();
  const secret = await bob.createConversation({ kind: "channel", name: "private", private: true });
  const hidden = await stored("secret.png", "image/png", await png(), "bob");
  const message = await bob.sendMessage(secret.id, "Private", undefined, undefined, [hidden.id]);
  const file = {
    type: "message_attachment",
    messageId: message.id,
    attachmentId: message.attachments[0]!.id,
  };
  for (const tool of ["read_file", "download_file"] as const)
    expect(await rejection(call(tool, { file }))).toBeInstanceOf(AccessDeniedError);

  const open = await alice.createConversation({ kind: "channel", name: "open" });
  const visible = await stored("visible-notes.txt", "text/plain", new TextEncoder().encode("ok"));
  const posted = await alice.sendMessage(open.id, "Notes", undefined, undefined, [visible.id]);
  expect(
    await rejection(
      call("read_file", {
        file: { ...file, messageId: posted.id },
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);

  const { id: projectId } = await project();
  const task = (
    await call("create_tasks", {
      requestId: crypto.randomUUID(),
      records: [{ projectId, title: "T" }],
    })
  ).records[0]!.detail;
  const listed = await call("list_files", {});
  expect(listed.items.map((item) => item.filename)).toEqual(["visible-notes.txt"]);
  expect(
    (await call("list_files", { query: "notes", mediaType: "text/" })).items.map(
      (item) => item.filename,
    ),
  ).toEqual(["visible-notes.txt"]);
  expect((await call("list_files", { mediaType: "image/" })).items).toEqual([]);
  expect((await call("list_files", { attachedTo: "record" })).items).toEqual([]);

  const attached = await call("attach_files", {
    requestId: crypto.randomUUID(),
    recordId: task.id,
    file: {
      type: "message_attachment",
      messageId: posted.id,
      attachmentId: posted.attachments[0]!.id,
    },
  });
  if ("records" in attached) throw new Error("Expected one attachment.");
  expect(attached).toMatchObject({
    file: { type: "record_attachment", recordId: task.id },
    filename: "visible-notes.txt",
    changed: true,
  });
  const [taskFile] = detail("task", await call("get_records", { recordId: task.id })).attachments;
  expect(taskFile!.file).toEqual(attached.file);
  expect(
    (await call("list_files", { attachedTo: "record" })).items.map((item) => item.file),
  ).toEqual([taskFile!.file]);
  expect((await call("read_file", { file: taskFile!.file })).content).toMatchObject({ text: "ok" });
});

test("attach_files shares a readable message file in either work mode without duplicating it", async () => {
  const { alice, bob, call, stored, project } = await tools();
  const { id: projectId } = await project();
  const task = (
    await call("create_tasks", {
      requestId: crypto.randomUUID(),
      records: [{ projectId, title: "T" }],
    })
  ).records[0]!.detail;
  const channel = await alice.createConversation({ kind: "channel", name: "bugs" });
  const image = await stored("bug.png", "image/png", await png());
  const message = await alice.sendMessage(channel.id, "Bug", undefined, undefined, [image.id]);
  const input = {
    recordId: task.id,
    file: {
      type: "message_attachment",
      messageId: message.id,
      attachmentId: message.attachments[0]!.id,
    },
  };

  const first = await call(
    "attach_files",
    { ...input, requestId: crypto.randomUUID() },
    "unattended",
  );
  if ("records" in first) throw new Error("Expected one attachment.");
  const again = await call("attach_files", { ...input, requestId: crypto.randomUUID() });
  expect(first.changed).toBe(true);
  expect(again).toEqual({ ...first, changed: false });
  expect(detail("task", await call("get_records", { recordId: task.id })).attachments).toHaveLength(
    1,
  );

  const secret = await bob.createConversation({ kind: "channel", name: "private", private: true });
  const hidden = await stored("secret.png", "image/png", await png(), "bob");
  const privateMessage = await bob.sendMessage(secret.id, "x", undefined, undefined, [hidden.id]);
  expect(
    await rejection(
      call("attach_files", {
        requestId: crypto.randomUUID(),
        recordId: task.id,
        file: {
          type: "message_attachment",
          messageId: privateMessage.id,
          attachmentId: privateMessage.attachments[0]!.id,
        },
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(detail("task", await call("get_records", { recordId: task.id })).attachments).toHaveLength(
    1,
  );
});

test("reply can share an accessible attachment and replay without posting twice", async () => {
  const { alice, dm, call, stored } = await tools();
  const channel = await alice.createConversation({ kind: "channel", name: "reports" });
  const text = await stored("report.txt", "text/plain", new TextEncoder().encode("report"));
  const original = await alice.sendMessage(channel.id, "Report", undefined, undefined, [text.id]);
  const question = await alice.sendMessage(dm.id, "Share the report");
  const input = {
    requestId: crypto.randomUUID(),
    body: "",
    to: { conversationId: dm.id, threadId: question.id },
    attachments: [
      {
        type: "message_attachment",
        messageId: original.id,
        attachmentId: original.attachments[0]!.id,
      },
    ],
  };
  const first = await call("reply", input);
  const replay = await call("reply", input);
  expect(replay).toEqual(first);
  const thread = await call("read_thread", { messageId: first.messageId });
  const posted = thread.replies.items.find((message) => message.id === first.messageId)!;
  expect(thread.replies.items).toHaveLength(1);
  expect(posted.attachments.map((file) => file.filename)).toEqual(["report.txt"]);
  expect((await call("read_file", { file: posted.attachments[0]!.file })).content).toMatchObject({
    kind: "text",
    text: "report",
  });
});

test("record attachments can be reused on records and replies without copying bytes", async () => {
  const { alice, dm, call, stored, project } = await tools();
  const channel = await alice.createConversation({ kind: "channel", name: "files" });
  const question = await alice.sendMessage(dm.id, "Share the report");
  const to = { conversationId: dm.id, threadId: question.id };
  const text = await stored("report.txt", "text/plain", new TextEncoder().encode("report"));
  const message = await alice.sendMessage(channel.id, "Report", undefined, undefined, [text.id]);
  const { id: projectId } = await project();
  const first = (
    await call("create_tasks", {
      requestId: crypto.randomUUID(),
      records: [{ projectId, title: "First" }],
    })
  ).records[0]!.detail;
  const second = (
    await call("create_tasks", {
      requestId: crypto.randomUUID(),
      records: [{ projectId, title: "Second" }],
    })
  ).records[0]!.detail;
  const original = {
    type: "message_attachment",
    messageId: message.id,
    attachmentId: message.attachments[0]!.id,
  };
  const source = await call("attach_files", {
    requestId: crypto.randomUUID(),
    recordId: first.id,
    file: original,
  });
  if ("records" in source) throw new Error("Expected one attachment.");
  const attached = await call("attach_files", {
    requestId: crypto.randomUUID(),
    recordId: second.id,
    file: source.file,
  });
  if ("records" in attached) throw new Error("Expected one attachment.");
  expect(
    (await call("get_records", { recordId: second.id })).attachments.map((file) => file.file),
  ).toEqual([attached.file]);
  const sent = await call("reply", {
    requestId: crypto.randomUUID(),
    body: "",
    to,
    attachments: [source.file],
  });
  expect((await call("read_file", { file: sent.attachments[0]!.file })).content).toMatchObject({
    kind: "text",
    text: "report",
  });
  expect(await f.db.select().from(storedFiles)).toHaveLength(1);
  expect(
    await rejection(
      call("reply", {
        requestId: crypto.randomUUID(),
        body: "Duplicates",
        to,
        attachments: [source.file, original],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
});

test("reply refuses private sources and files outside an accessible source record", async () => {
  const { alice, bob, dm, call, stored, project } = await tools();
  const channel = await bob.createConversation({ kind: "channel", name: "private", private: true });
  const question = await alice.sendMessage(dm.id, "Share the file");
  const to = { conversationId: dm.id, threadId: question.id };
  const text = await stored("secret.txt", "text/plain", new TextEncoder().encode("secret"), "bob");
  const message = await bob.sendMessage(channel.id, "Private", undefined, undefined, [text.id]);
  expect(
    await rejection(
      call("reply", {
        requestId: crypto.randomUUID(),
        body: "Share",
        to,
        attachments: [
          {
            type: "message_attachment",
            messageId: message.id,
            attachmentId: message.attachments[0]!.id,
          },
        ],
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  const { id: projectId } = await project();
  const task = (
    await call("create_tasks", {
      requestId: crypto.randomUUID(),
      records: [{ projectId, title: "Empty" }],
    })
  ).records[0]!.detail;
  expect(
    await rejection(
      call("reply", {
        requestId: crypto.randomUUID(),
        body: "Share",
        to,
        attachments: [
          {
            type: "record_attachment",
            recordId: task.id,
            attachmentId: message.attachments[0]!.id,
          },
        ],
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(call("list_files", { recordId: task.id, conversationId: channel.id })),
  ).toBeInstanceOf(ValidationError);
});
