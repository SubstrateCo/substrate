import { RepositoryContext } from "../../../core/repository-context";
import { idempotentRequests } from "../../../core/requests/schema";
import { storedFiles } from "../../../core/storage/schema";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { dmToolsFixture } from "../../../testing/agent-work/mcp";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { libraryRepository } from "./library";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const repo = () =>
  libraryRepository(
    new RepositoryContext(f.db, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
      userId: "alice",
    }),
  );
async function upload(actorId: string, name: string, size: number) {
  const id = crypto.randomUUID();
  await f.db.insert(storedFiles).values({
    id,
    organizationId: f.orgA,
    uploadedBy: "alice",
    uploadedByActorEntityId: actorId,
    purpose: "file",
    filename: name,
    contentType: "text/plain",
    size,
    sha256: `test-${id}`,
    objectKey: `test/${id}`,
  });
  return { type: "uploaded_file" as const, fileId: id };
}

test("folder batches preserve distinct receipts, exact replay and current output access", async () => {
  const { call } = await dmToolsFixture(f);
  const input = {
    requestId: crypto.randomUUID(),
    records: [{ name: "First" }, { name: "Second" }],
  };
  const created = await call("create_folder", input);
  expect(created.records?.map(({ detail }) => detail.name)).toEqual(["First", "Second"]);
  expect(new Set(created.records!.map(({ recordId }) => recordId)).size).toBe(2);
  expect(await call("create_folder", input)).toEqual(created);
  const receipts = await f.db
    .select()
    .from(idempotentRequests)
    .where(eq(idempotentRequests.operation, "create_folder"));
  expect(receipts).toHaveLength(3);
  expect(receipts.find((row) => row.requestId === input.requestId)?.entityId).toBeNull();
  expect(
    receipts
      .filter((row) => row.entityId)
      .map((row) => row.entityId)
      .sort((a, b) => a!.localeCompare(b!)),
  ).toEqual(created.records!.map(({ recordId }) => recordId).sort((a, b) => a.localeCompare(b)));
  expect(
    await rejection(
      call("create_folder", { ...input, records: [{ name: "Changed" }, input.records[1]!] }),
    ),
  ).toBeInstanceOf(ConflictError);
  await repo().delete(created.records![1]!.recordId);
  expect(await rejection(call("create_folder", input))).toBeInstanceOf(AccessDeniedError);
});

test("later folder or save denial rolls back earlier records and receipts", async () => {
  const { call, agent } = await dmToolsFixture(f);
  const foreign = await f.forActor(f.outsider, f.orgB).library.createFolder({
    requestId: crypto.randomUUID(),
    name: "Foreign",
    parentFolderId: null,
  });
  const input = {
    requestId: crypto.randomUUID(),
    records: [
      { name: "Roll back", parentFolderId: null },
      { name: "Denied", parentFolderId: foreign.entityId },
    ],
  };
  expect(await rejection(call("create_folder", input))).toBeInstanceOf(AccessDeniedError);
  expect((await call("list_file_records", {})).items).toEqual([]);
  expect(
    await f.db
      .select()
      .from(idempotentRequests)
      .where(eq(idempotentRequests.requestId, input.requestId)),
  ).toEqual([]);
  const created = await call("create_folder", {
    ...input,
    records: [{ name: "Now valid" }, { name: "Also valid" }],
  });
  expect(created.records).toHaveLength(2);
  const first = await upload(agent.actorId, "first.txt", 1);
  const receipts = () =>
    f.db
      .select()
      .from(idempotentRequests)
      .orderBy(idempotentRequests.requestId, idempotentRequests.operation);
  const receiptsBefore = await receipts();
  expect(
    await rejection(
      call("save_file", {
        requestId: crypto.randomUUID(),
        records: [
          { file: first },
          { file: { type: "uploaded_file", fileId: crypto.randomUUID() } },
        ],
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await call("list_file_records", { kind: "file" })).items).toEqual([]);
  expect(await receipts()).toEqual(receiptsBefore);
  const [rolledBackUpload] = await f.db
    .select({ publishedAt: storedFiles.publishedAt })
    .from(storedFiles)
    .where(eq(storedFiles.id, first.fileId));
  expect(rolledBackUpload?.publishedAt).toBeNull();
});

test("save and move batches return final state and failed cycles undo earlier renames", async () => {
  const { call, agent } = await dmToolsFixture(f);
  const first = await upload(agent.actorId, "report.txt", 1);
  const second = await upload(agent.actorId, "report.txt", 2);
  const save = {
    requestId: crypto.randomUUID(),
    records: [
      { file: first, overwrite: false },
      { file: second, overwrite: true },
    ],
  };
  const saved = await call("save_file", save);
  expect(saved.records!.map(({ detail }) => detail.size)).toEqual([2, 2]);
  expect(saved.records![0]!.recordId).toBe(saved.records![1]!.recordId);
  expect(await call("save_file", save)).toEqual(saved);
  const root = await call("create_folder", { requestId: crypto.randomUUID(), name: "Root" });
  const child = await call("create_folder", {
    requestId: crypto.randomUUID(),
    name: "Child",
    parentFolderId: root.entityId,
  });
  const fileId = saved.entityId;
  const bad = {
    requestId: crypto.randomUUID(),
    updates: [
      {
        recordId: fileId,
        name: "Must roll back",
        parentFolderId: null,
        confirmAccessChange: false,
      },
      {
        recordId: root.entityId,
        name: "Cycle",
        parentFolderId: child.entityId,
        confirmAccessChange: true,
      },
    ],
  };
  expect(await rejection(call("update_file_record", bad))).toBeInstanceOf(ValidationError);
  expect((await repo().get(fileId)).name).toBe("report.txt");
  const move = {
    ...bad,
    updates: [
      {
        recordId: fileId,
        name: "report.txt",
        parentFolderId: child.entityId,
        confirmAccessChange: true,
      },
      {
        recordId: root.entityId,
        name: "Renamed root",
        parentFolderId: null,
        confirmAccessChange: false,
      },
    ],
  };
  const moved = await call("update_file_record", move);
  expect(moved.records![0]!.detail).toMatchObject({
    name: "report.txt",
    parentFolderId: child.entityId,
    accessEntityId: root.entityId,
  });
  expect(moved.records![1]!.detail.name).toBe("Renamed root");
  expect(await call("update_file_record", move)).toEqual(moved);
});
