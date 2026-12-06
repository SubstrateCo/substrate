import type { TurnContext } from "@substrate/contracts/agent-tools";
import { mcpTools, type ServerToolName } from "@substrate/contracts/agent-tools/tools";
import { turnMachine } from "@substrate/contracts/agent-work";
import type { JsonObject } from "@substrate/contracts/harness-runtime";

import {
  agentTurns,
  storageCandidates,
  storedFiles,
} from "../../../../../packages/database/src/schema";
import { mcpFixture } from "../../../../../packages/database/src/testing/agent-work/mcp";
import { dmTurn, routineTurn } from "../../../../../packages/database/src/testing/agent-work/turns";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { scopeFixture } from "../../test-support";
import { createSharpImageCodec } from "../files/images/image";
import { createMcpService } from "./service";
import { memoryStorage } from "./test-support";
import { expect, test } from "bun:test";
import { and, eq, inArray } from "drizzle-orm";

const f = setupDatabase();

async function fixture() {
  const base = await mcpFixture(f);
  const storage = memoryStorage();
  const service = createMcpService({
    db: f.db,
    storage,
    images: createSharpImageCodec(),
    publish: async (committed) => committed.result,
  });
  const current = await base.turn(dmTurn(base.dm.id));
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
  const question = await base.alice.sendMessage(base.dm.id, "Share the report");
  const to = { conversationId: base.dm.id, threadId: question.id };
  return { ...base, storage, call, current, to };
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

test("an agent uploads once, publishes exact bytes, and can reuse the result on a record", async () => {
  const { agent, call, storage, to } = await fixture();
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
        to,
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
      await call("create_contact", {
        requestId: crypto.randomUUID(),
        displayName: "Reports",
      }),
    ),
  );
  const attached = mcpTools.attach_file.output.parse(
    data(
      await call("attach_file", {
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
      to: other.to,
      attachments: [uploaded.file],
    }),
  ).toMatchObject({ success: false });
  const project = mcpTools.create_project.output.parse(
    data(
      await owner.call("create_project", {
        requestId: crypto.randomUUID(),
        name: "Reports",
      }),
    ),
  );
  const task = mcpTools.create_task.output.parse(
    data(
      await owner.call("create_task", {
        requestId: crypto.randomUUID(),
        projectId: project.id,
        title: "Review",
      }),
    ),
  );
  const input = { requestId: crypto.randomUUID(), recordId: task.id, file: uploaded.file };
  const attached = mcpTools.attach_file.output.parse(data(await owner.call("attach_file", input)));
  expect(attached.changed).toBe(true);
  expect(data(await owner.call("attach_file", input))).toEqual(attached);
  expect(
    mcpTools.attach_file.output.parse(
      data(
        await owner.call("attach_file", {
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
  const background = await turn(routineTurn(null));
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
