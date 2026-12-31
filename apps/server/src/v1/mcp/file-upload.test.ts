import type { TurnContext } from "@substrate/contracts/agent-tools";
import { mcpTools, type ServerToolName } from "@substrate/contracts/agent-tools/tools";
import { turnMachine } from "@substrate/contracts/agent-work";
import { STORAGE_BYTES_PER_MEMBER } from "@substrate/contracts/files/input";
import type { JsonObject } from "@substrate/contracts/harness-runtime";
import { executeOwnerInstruction } from "@substrate/database/mcp";

import {
  agentTurns,
  organizationStorage,
  storageCandidates,
  storedFiles,
} from "../../../../../packages/database/src/schema";
import { hostWork } from "../../../../../packages/database/src/testing/agent-work/agent-work";
import { hostFixture } from "../../../../../packages/database/src/testing/agent-work/host";
import { routineTurn } from "../../../../../packages/database/src/testing/agent-work/turns";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { serviceResult } from "../../shared/service-result";
import { scopeFixture } from "../../test-support";
import { storageFileReader } from "../files/agent-file-reader";
import { createSharpImageCodec } from "../files/images/image";
import { createMcpService, type McpService } from "./service";
import { memoryStorage } from "./test-support";
import { expect, test } from "bun:test";
import { and, eq, inArray } from "drizzle-orm";

const f = setupDatabase();

async function fixture() {
  const base = await hostFixture(f, `Research ${crypto.randomUUID()}`);
  const storage = memoryStorage();
  const deps: Parameters<typeof createMcpService>[0] = {
    rateLimiter: { consume: async () => ({ allowed: true, retryAfterSeconds: 0 }) },
    db: f.db,
    storage,
    images: createSharpImageCodec(),
    publish: async (committed) => committed.result,
  };
  const service = createMcpService(deps);
  const question = await base.alice.sendMessage(base.dm.id, "Share the report");
  const [claim] = await base.claim();
  const current = { turnId: claim!.turn.id, attempt: 1 };
  const host = await hostWork(f.db, base.agent.identity);
  await host.start(current.turnId, { attempt: 1, droppedItemIds: [] });
  const scope = {
    ...scopeFixture(),
    userId: "alice",
    organizationId: f.orgA,
    installationId: base.agent.identity.installationId,
  };
  const call = (tool: ServerToolName, input: JsonObject, turn: TurnContext = current) =>
    service.callAgentTool(scope, {
      tool,
      input,
      organizationId: f.orgA,
      agentId: base.agent.agentId,
      turn,
    });
  const instruct = (tool: ServerToolName, input: JsonObject) =>
    serviceResult(async () => {
      const owner = { userId: "alice", organizationId: f.orgA };
      const result = await deps.publish(
        await executeOwnerInstruction(
          f.db,
          owner,
          {
            ...owner,
            installationId: base.agent.identity.installationId,
            userAgentId: base.agent.agentId,
          },
          tool,
          input,
          current,
          storageFileReader(storage, deps.images),
        ),
      );
      return "pending" in result ? undefined : result.output;
    });
  const to = { conversationId: base.dm.id, threadId: question.id };
  return { ...base, storage, call, instruct, current, to };
}

const uploadInput = () => ({
  requestId: crypto.randomUUID(),
  files: [
    {
      filename: "report.txt",
      contentType: "text/plain",
      data: Buffer.from("report").toString("base64"),
    },
  ],
});

function data(result: Awaited<ReturnType<McpService["callAgentTool"]>>) {
  if ("pending" in result || !result.success) throw new Error(JSON.stringify(result));
  return result.data;
}

test("authorized routine creation and edits return runnable revisions without reapproval", async () => {
  const { call, instruct } = await fixture();
  const input = { name: "Digest", prompt: "Summarize.", cron: "0 9 * * 1-5", timezone: "UTC" };
  const created = mcpTools.create_routine.output.parse(data(await call("create_routine", input)));
  expect(created.approval).toMatchObject({ status: "approved", revision: 1 });
  const edit = { routineId: created.routineId, changes: { cron: "0 10 * * 1-5" } };
  expect(data(await instruct("update_routine", edit))).toMatchObject({
    approved: true,
    cron: edit.changes.cron,
    approval: { status: "approved", revision: 2 },
  });
});

test("an agent uploads once, publishes exact bytes, and can reuse the result on a record", async () => {
  const { agent, call, instruct, storage } = await fixture();
  const input = uploadInput();
  const uploaded = mcpTools.upload_file.output.parse(data(await call("upload_file", input)));
  expect(data(await call("upload_file", input))).toEqual(uploaded);
  expect(storage.objects.size).toBe(1);
  const files = await f.db.select().from(storedFiles);
  expect(files).toHaveLength(1);
  expect(files[0]).toMatchObject({
    uploadedBy: null,
    uploadedByActorEntityId: agent.actorId,
    publishedAt: null,
  });
  expect(storage.objects.get(files[0]!.objectKey)).toEqual(Buffer.from("report"));
  const reply = mcpTools.reply.output.parse(
    data(
      await call("reply", {
        requestId: crypto.randomUUID(),
        body: "",
        attachments: [uploaded.files[0]!.file],
      }),
    ),
  );
  expect(reply.attachments.map((file) => file.filename)).toEqual(["report.txt"]);
  const read = mcpTools.read_file.output.parse(
    data(await call("read_file", { file: reply.attachments[0]!.file })),
  );
  expect(read.content).toMatchObject({ kind: "text", text: "report" });
  const contact = mcpTools.create_contacts.output.parse(
    data(
      await instruct("create_contacts", {
        requestId: crypto.randomUUID(),
        records: [{ displayName: "Reports" }],
      }),
    ),
  ).records[0]!.detail;
  const attached = mcpTools.attach_files.output.parse(
    data(
      await instruct("attach_files", {
        requestId: crypto.randomUUID(),
        recordId: contact.record.entityId,
        file: reply.attachments[0]!.file,
      }),
    ),
  );
  if ("records" in attached) throw new Error("Expected one attachment.");
  const record = mcpTools.get_records.output.parse(
    data(await call("get_records", { recordId: contact.record.entityId })),
  );
  if (!("attachments" in record)) throw new Error("Expected full contact details.");
  expect(record.attachments).toEqual([
    { file: attached.file, filename: "report.txt", contentType: "text/plain", size: 6 },
  ]);
  const listed = mcpTools.list_files.output.parse(
    data(await call("list_files", { recordId: contact.record.entityId })),
  );
  expect(listed.items.map((file) => file.file)).toEqual([attached.file]);
  expect(await f.db.select().from(storedFiles)).toHaveLength(1);
});

test("an unpublished upload can go directly to a record and not to another agent", async () => {
  const owner = await fixture();
  const uploaded = mcpTools.upload_file.output.parse(
    data(await owner.call("upload_file", uploadInput())),
  );
  const other = await fixture();
  expect(
    await other.call("reply", {
      requestId: crypto.randomUUID(),
      body: "Not mine",
      attachments: [uploaded.files[0]!.file],
    }),
  ).toMatchObject({ success: false });
  const project = mcpTools.create_projects.output.parse(
    data(
      await owner.instruct("create_projects", {
        requestId: crypto.randomUUID(),
        records: [{ name: "Reports" }],
      }),
    ),
  ).records[0]!.detail;
  const task = mcpTools.create_tasks.output.parse(
    data(
      await owner.instruct("create_tasks", {
        requestId: crypto.randomUUID(),
        records: [{ projectId: project.id, title: "Review" }],
      }),
    ),
  ).records[0]!.detail;
  const input = {
    requestId: crypto.randomUUID(),
    recordId: task.id,
    file: uploaded.files[0]!.file,
  };
  const attached = mcpTools.attach_files.output.parse(
    data(await owner.call("attach_files", input)),
  );
  if ("records" in attached) throw new Error("Expected one attachment.");
  expect(attached.changed).toBe(true);
  expect(data(await owner.instruct("attach_files", input))).toEqual(attached);
  expect(
    mcpTools.attach_files.output.parse(
      data(
        await owner.instruct("attach_files", {
          ...input,
          requestId: crypto.randomUUID(),
        }),
      ),
    ),
  ).toMatchObject({ changed: false, file: attached.file });
});

test("invalid uploads fail before storage while background turns can upload and share files", async () => {
  const { call, storage, current, turn, to } = await fixture();
  expect(
    await call("upload_file", uploadInput(), { ...current, attempt: current.attempt + 1 }),
  ).toMatchObject({ success: false });
  expect(
    await call("upload_file", {
      ...uploadInput(),
      files: [{ ...uploadInput().files[0]!, data: "Zh==" }],
    }),
  ).toMatchObject({
    success: false,
  });
  expect(storage.objects.size).toBe(0);
  expect(await f.db.select().from(storedFiles)).toEqual([]);
  const background = await turn(routineTurn(to));
  const uploaded = mcpTools.upload_file.output.parse(
    data(await call("upload_file", uploadInput(), background)),
  );
  expect(
    await call(
      "reply",
      {
        requestId: crypto.randomUUID(),
        body: "Report",
        to,
        attachments: [uploaded.files[0]!.file],
      },
      background,
    ),
  ).toMatchObject({ success: true });
  expect(storage.objects.size).toBe(1);
  expect((await f.db.select().from(storedFiles))[0]?.publishedAt).not.toBeNull();
});

test("a turn cancelled during storage I/O cannot commit an upload", async () => {
  const { call, current, storage } = await fixture();
  const put = storage.putImmutable.bind(storage);
  storage.putImmutable = async (...args) => {
    await put(...args);
    await f.db
      .update(agentTurns)
      .set({
        status: turnMachine.events.cancel.to,
        finishedAt: new Date(),
        leaseDeviceId: null,
        leaseExpiresAt: null,
      })
      .where(
        and(
          eq(agentTurns.id, current.turnId),
          inArray(agentTurns.status, [...turnMachine.from("cancel")]),
        ),
      );
  };
  expect(await call("upload_file", uploadInput())).toMatchObject({ success: false });
  expect(await f.db.select().from(storedFiles)).toEqual([]);
  expect(storage.objects.size).toBe(1);
  expect<string[]>(
    (await f.db.select().from(storageCandidates)).map((candidate) => candidate.objectKey),
  ).toEqual([...storage.objects.keys()]);
});

const storageUsed = async () =>
  (
    await f.db
      .select({ usedBytes: organizationStorage.usedBytes })
      .from(organizationStorage)
      .where(eq(organizationStorage.organizationId, f.orgA))
  )[0]?.usedBytes ?? 0;
const fillStorage = (usedBytes: number) =>
  f.db
    .insert(organizationStorage)
    .values({ organizationId: f.orgA, usedBytes })
    .onConflictDoUpdate({ target: organizationStorage.organizationId, set: { usedBytes } });
const quota = 2 * STORAGE_BYTES_PER_MEMBER;

test("an upload that filled storage replays without another object or charge", async () => {
  const { call, storage } = await fixture();
  const input = uploadInput();
  await fillStorage(quota - Buffer.from("report").length);
  const first = data(await call("upload_file", input));
  expect(data(await call("upload_file", input))).toEqual(first);
  expect(
    await call("upload_file", {
      ...input,
      files: [{ ...input.files[0]!, filename: "different.txt" }],
    }),
  ).toMatchObject({
    success: false,
    error: { code: "CONFLICT" },
  });
  expect(await storageUsed()).toBe(quota);
  expect(storage.objects.size).toBe(1);
  expect(await f.db.select().from(storageCandidates)).toHaveLength(1);
});

test("an agent upload that does not fit is refused before storage with a readable error", async () => {
  const { call, storage } = await fixture();
  await fillStorage(quota - 5);
  const refused = await call("upload_file", uploadInput());
  expect(refused).toMatchObject({
    success: false,
    error: {
      code: "STORAGE_QUOTA_EXCEEDED",
      message: expect.stringContaining("does not fit in the workspace's 20 GB of file storage"),
    },
  });
  expect(storage.objects.size).toBe(0);
  expect(await f.db.select().from(storedFiles)).toEqual([]);
  expect(await storageUsed()).toBe(quota - 5);
});

test("an agent upload that loses the race for the last bytes stores no file", async () => {
  const { call, storage } = await fixture();
  await fillStorage(quota - 6);
  const put = storage.putImmutable.bind(storage);
  storage.putImmutable = async (...args) => {
    await put(...args);
    await fillStorage(quota - 5);
  };
  expect(await call("upload_file", uploadInput())).toMatchObject({
    success: false,
    error: { code: "STORAGE_QUOTA_EXCEEDED" },
  });
  expect(await f.db.select().from(storedFiles)).toEqual([]);
  expect(await storageUsed()).toBe(quota - 5);
  expect<string[]>(
    (await f.db.select().from(storageCandidates)).map((candidate) => candidate.objectKey),
  ).toEqual([...storage.objects.keys()]);
});

test("the full 5 MiB limit is accepted and excess bytes are refused", async () => {
  const { call } = await fixture();
  const bytes = Buffer.alloc(5 * 1024 * 1024, 42);
  const input = {
    ...uploadInput(),
    files: [{ ...uploadInput().files[0]!, data: bytes.toString("base64") }],
  };
  const uploaded = mcpTools.upload_file.output.parse(data(await call("upload_file", input)));
  expect(uploaded.files[0]!.size).toBe(bytes.length);
  expect(
    await call("upload_file", {
      ...input,
      requestId: crypto.randomUUID(),
      files: [
        { ...input.files[0]!, data: Buffer.concat([bytes, Buffer.from([42])]).toString("base64") },
      ],
    }),
  ).toMatchObject({ success: false });
  expect(await f.db.select().from(storedFiles)).toHaveLength(1);
});

test("a file batch returns ordered locators and replays without storing or charging twice", async () => {
  const { call, storage } = await fixture();
  const input = {
    ...uploadInput(),
    files: ["first.txt", "second.txt", "third.txt", "fourth.txt", "fifth.txt"].map((filename) => ({
      filename,
      contentType: "text/plain",
      data: Buffer.from(filename).toString("base64"),
    })),
  };
  const uploaded = mcpTools.upload_file.output.parse(data(await call("upload_file", input)));
  expect(uploaded.files.map((file) => file.filename)).toEqual(
    input.files.map((file) => file.filename),
  );
  expect(data(await call("upload_file", input))).toEqual(uploaded);
  expect(storage.objects.size).toBe(5);
  expect(await storageUsed()).toBe(
    input.files.reduce((sum, file) => sum + file.filename.length, 0),
  );
  const reply = mcpTools.reply.output.parse(
    data(
      await call("reply", {
        requestId: crypto.randomUUID(),
        body: "",
        attachments: uploaded.files.map((file) => file.file),
      }),
    ),
  );
  for (const attachment of reply.attachments) {
    const read = mcpTools.read_file.output.parse(
      data(await call("read_file", { file: attachment.file })),
    );
    expect(read.content).toMatchObject({ kind: "text", text: attachment.filename });
  }
});

test("a bad later file rejects the batch before any object or metadata is stored", async () => {
  const { call, storage } = await fixture();
  expect(
    await call("upload_file", {
      ...uploadInput(),
      files: [
        uploadInput().files[0]!,
        { ...uploadInput().files[0]!, filename: "invalid.txt", data: "Zh==" },
      ],
    }),
  ).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(storage.objects.size).toBe(0);
  expect(await f.db.select().from(storedFiles)).toEqual([]);
  expect(await storageUsed()).toBe(0);
});

test("an upload accepts twenty files and refuses twenty-one before storage", async () => {
  const { call, storage } = await fixture();
  const files = Array.from({ length: 20 }, (_, index) => ({
    ...uploadInput().files[0]!,
    filename: `report-${index}.txt`,
  }));
  const uploaded = mcpTools.upload_file.output.parse(
    data(
      await call("upload_file", {
        requestId: crypto.randomUUID(),
        files,
      }),
    ),
  );
  expect(uploaded.files.map((file) => file.filename)).toEqual(files.map((file) => file.filename));
  expect(
    await call("upload_file", {
      requestId: crypto.randomUUID(),
      files: [...files, { ...files[0]!, filename: "excess.txt" }],
    }),
  ).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(storage.objects.size).toBe(20);
  expect(await f.db.select().from(storedFiles)).toHaveLength(20);
  expect(await storageUsed()).toBe(20 * Buffer.byteLength("report"));
});

test("a batch checks the combined storage quota before storing any object", async () => {
  const { call, storage } = await fixture();
  await fillStorage(quota - 10);
  expect(
    await call("upload_file", {
      ...uploadInput(),
      files: [uploadInput().files[0]!, { ...uploadInput().files[0]!, filename: "second.txt" }],
    }),
  ).toMatchObject({ success: false, error: { code: "STORAGE_QUOTA_EXCEEDED" } });
  expect(storage.objects.size).toBe(0);
  expect(await f.db.select().from(storedFiles)).toEqual([]);
  expect(await storageUsed()).toBe(quota - 10);
});

test("a batch that loses the quota race rolls back all metadata and its charge", async () => {
  const { call, storage } = await fixture();
  await fillStorage(quota - 12);
  const put = storage.putImmutable.bind(storage);
  storage.putImmutable = async (...args) => {
    await put(...args);
    await fillStorage(quota - 11);
  };
  expect(
    await call("upload_file", {
      ...uploadInput(),
      files: [uploadInput().files[0]!, { ...uploadInput().files[0]!, filename: "second.txt" }],
    }),
  ).toMatchObject({ success: false, error: { code: "STORAGE_QUOTA_EXCEEDED" } });
  expect(await f.db.select().from(storedFiles)).toEqual([]);
  expect(await storageUsed()).toBe(quota - 11);
  expect<string[]>(
    (await f.db.select().from(storageCandidates)).map((candidate) => candidate.objectKey).sort(),
  ).toEqual([...storage.objects.keys()].sort());
});
