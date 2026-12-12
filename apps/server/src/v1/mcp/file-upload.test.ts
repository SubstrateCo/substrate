import type { TurnContext } from "@substrate/contracts/agent-tools";
import { mcpTools, type ServerToolName } from "@substrate/contracts/agent-tools/tools";
import { turnMachine } from "@substrate/contracts/agent-work";
import { desktopInstallationHeader } from "@substrate/contracts/desktop/links";
import { STORAGE_BYTES_PER_MEMBER } from "@substrate/contracts/files/input";
import type { JsonObject } from "@substrate/contracts/harness-runtime";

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
import { createTestScopes, scopeFixture } from "../../test-support";
import { createWorkRoutes } from "../agent-work/work-routes";
import { createWorkService } from "../agent-work/work-service";
import { createSharpImageCodec } from "../files/images/image";
import { createMcpService } from "./service";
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
    readOnlyDb: f.db,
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
  const { session } = scope;
  session.user.id = session.session.userId = scope.userId;
  session.session.activeOrganizationId = f.orgA;
  const app = createWorkRoutes(
    createWorkService(deps),
    createTestScopes({
      api: {
        getSession: async () => session,
        getActiveMemberRole: async () => ({ role: "owner" }),
      },
    }),
  );
  const instruct = async (
    tool: ServerToolName,
    input: JsonObject,
    expectedUserId = scope.userId,
  ) => {
    const response = await app.request(`/turns/${current.turnId}/instruct`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [desktopInstallationHeader]: scope.installationId,
      },
      body: JSON.stringify({
        tool,
        input,
        expectedUserId,
        agentId: base.agent.agentId,
        organizationId: f.orgA,
        attempt: current.attempt,
      }),
    });
    const result = await response.json();
    if (!result.success) return result;
    return { success: true, data: result.data.output };
  };
  const to = { conversationId: base.dm.id, threadId: question.id };
  return { ...base, storage, call, instruct, current, to };
}

const uploadInput = () => ({
  requestId: crypto.randomUUID(),
  filename: "report.txt",
  contentType: "text/plain",
  data: Buffer.from("report").toString("base64"),
});

function data(result: Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>["call"]>>) {
  if ("pending" in result || !result.success) throw new Error(JSON.stringify(result));
  return result.data;
}

test("an owner instruction can edit a routine but the revised schedule still waits for approval", async () => {
  const { call, instruct } = await fixture();
  const input = { name: "Digest", prompt: "Summarize.", cron: "0 9 * * 1-5", timezone: "UTC" };
  expect(await call("create_routine", input)).toMatchObject({
    success: false,
    error: { code: "INVALID_INPUT" },
  });
  const created = mcpTools.create_routine.output.parse(
    data(await instruct("create_routine", input)),
  );
  expect(created.approval).toMatchObject({ status: "pending", revision: 1 });
  const edit = { routineId: created.routineId, changes: { cron: "0 10 * * 1-5" } };
  expect(await call("update_routine", edit)).toMatchObject({
    success: false,
    error: { code: "INVALID_INPUT" },
  });
  expect(data(await instruct("update_routine", edit))).toMatchObject({
    approved: false,
    cron: edit.changes.cron,
    approval: { status: "pending", revision: 2 },
  });
});

test("an agent uploads once, publishes exact bytes, and can reuse the result on a record", async () => {
  const { agent, call, instruct, storage } = await fixture();
  const input = uploadInput();
  const uploaded = mcpTools.upload_file.output.parse(data(await call("upload_file", input)));
  expect(data(await call("upload_file", input))).toEqual(uploaded);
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
        attachments: [uploaded.file],
      }),
    ),
  );
  expect(reply.attachments.map((file) => file.filename)).toEqual(["report.txt"]);
  const read = mcpTools.read_file.output.parse(
    data(await call("read_file", { file: reply.attachments[0]!.file })),
  );
  expect(read.content).toMatchObject({ kind: "text", text: "report" });
  const contact = mcpTools.create_contact.output.parse(
    data(
      await instruct("create_contact", {
        requestId: crypto.randomUUID(),
        displayName: "Reports",
      }),
    ),
  );
  const attached = mcpTools.attach_file.output.parse(
    data(
      await instruct("attach_file", {
        requestId: crypto.randomUUID(),
        recordId: contact.record.entityId,
        file: reply.attachments[0]!.file,
      }),
    ),
  );
  const record = mcpTools.get_record.output.parse(
    data(await call("get_record", { recordId: contact.record.entityId })),
  );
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
      attachments: [uploaded.file],
    }),
  ).toMatchObject({ success: false });
  const project = mcpTools.create_project.output.parse(
    data(
      await owner.instruct("create_project", {
        requestId: crypto.randomUUID(),
        name: "Reports",
      }),
    ),
  );
  const task = mcpTools.create_task.output.parse(
    data(
      await owner.instruct("create_task", {
        requestId: crypto.randomUUID(),
        projectId: project.id,
        title: "Review",
      }),
    ),
  );
  const input = { requestId: crypto.randomUUID(), recordId: task.id, file: uploaded.file };
  expect(await owner.call("attach_file", input)).toMatchObject({
    success: false,
    error: { code: "INVALID_INPUT" },
  });
  expect(await owner.instruct("attach_file", input, "bob")).toMatchObject({
    success: false,
    error: { code: "FORBIDDEN" },
  });
  const attached = mcpTools.attach_file.output.parse(
    data(await owner.instruct("attach_file", input)),
  );
  expect(attached.changed).toBe(true);
  expect(data(await owner.instruct("attach_file", input))).toEqual(attached);
  expect(
    mcpTools.attach_file.output.parse(
      data(
        await owner.instruct("attach_file", {
          ...input,
          requestId: crypto.randomUUID(),
        }),
      ),
    ),
  ).toMatchObject({ changed: false, file: attached.file });
});

test("upload authorization and invalid bytes fail before storage; background turns cannot share files", async () => {
  const { call, storage, current, turn, to } = await fixture();
  expect(
    await call("upload_file", uploadInput(), { ...current, attempt: current.attempt + 1 }),
  ).toMatchObject({ success: false });
  const background = await turn({ ...routineTurn(to), approvedReport: true });
  expect(await call("upload_file", uploadInput(), background)).toMatchObject({ success: false });
  expect(await call("upload_file", { ...uploadInput(), data: "Zh==" })).toMatchObject({
    success: false,
  });
  expect(storage.objects.size).toBe(0);
  expect(await f.db.select().from(storedFiles)).toEqual([]);
  const uploaded = mcpTools.upload_file.output.parse(
    data(await call("upload_file", uploadInput())),
  );
  expect(
    await call(
      "reply",
      {
        requestId: crypto.randomUUID(),
        body: "Report",
        to,
        attachments: [uploaded.file],
      },
      background,
    ),
  ).toMatchObject({ success: false });
  expect((await f.db.select().from(storedFiles))[0]?.publishedAt).toBeNull();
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
  expect(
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

test("an agent upload counts once toward the organization's storage, even when replayed", async () => {
  const { call } = await fixture();
  const input = uploadInput();
  await call("upload_file", input);
  await call("upload_file", input);
  expect(await storageUsed()).toBe(Buffer.from("report").length);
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
  expect(
    (await f.db.select().from(storageCandidates)).map((candidate) => candidate.objectKey),
  ).toEqual([...storage.objects.keys()]);
});

test("the full 5 MiB limit is accepted and excess bytes are refused", async () => {
  const { call } = await fixture();
  const bytes = Buffer.alloc(5 * 1024 * 1024, 42);
  const input = { ...uploadInput(), data: bytes.toString("base64") };
  const uploaded = mcpTools.upload_file.output.parse(data(await call("upload_file", input)));
  expect(uploaded.size).toBe(bytes.length);
  expect(
    await call("upload_file", {
      ...input,
      requestId: crypto.randomUUID(),
      data: Buffer.concat([bytes, Buffer.from([42])]).toString("base64"),
    }),
  ).toMatchObject({ success: false });
  expect(await f.db.select().from(storedFiles)).toHaveLength(1);
});
