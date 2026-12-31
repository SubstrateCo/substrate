import { createFolder, saveFile, updateFileRecord } from "@substrate/contracts/files/library";

import { RepositoryContext } from "../../../core/repository-context";
import { idempotentRequests } from "../../../core/requests/schema";
import { storedFiles } from "../../../core/storage/schema";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { dmToolsFixture } from "../../../testing/agent-work/mcp";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { writeLibraryBatch } from "./batch";
import { libraryRepository } from "./library";
import { expect, spyOn, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";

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
    objectKey: `objects/test/${id}`,
  });
  return { type: "uploaded_file" as const, fileId: id };
}

test("validated MCP file batches need no single-item parsing when assigning receipt IDs", async () => {
  const { call, agent } = await dmToolsFixture(f);
  const file = await upload(agent.actorId, "notes.txt", 1);
  const other = await upload(agent.actorId, "notes.txt", 2);
  const parses = [
    spyOn(createFolder, "parse"),
    spyOn(saveFile, "parse"),
    spyOn(updateFileRecord, "parse"),
  ];
  try {
    const folders = await call("create_folders", {
      requestId: crypto.randomUUID(),
      records: [{ name: "  First " }, { name: "Second" }],
    });
    expect(folders.records.map(({ detail }) => detail.name)).toEqual(["First", "Second"]);
    const saved = await call("create_files", {
      requestId: crypto.randomUUID(),
      records: [{ file }, { file: other }],
    });
    const recordIds = saved.records.map(({ recordId }) => recordId);
    expect(new Set(recordIds).size).toBe(2);
    const renamed = await call("update_file_records", {
      requestId: crypto.randomUUID(),
      recordIds,
      changes: { name: "  Minutes  " },
    });
    expect(renamed.records.map(({ detail }) => detail.name)).toEqual(["Minutes", "Minutes"]);
    expect(parses.map((parse) => parse.mock.calls.length)).toEqual([0, 0, 0]);
  } finally {
    for (const parse of parses) parse.mockRestore();
  }
});

test("folder batches preserve distinct receipts, exact replay and current output access", async () => {
  const { call } = await dmToolsFixture(f);
  const input = {
    requestId: crypto.randomUUID(),
    records: [{ name: "First" }, { name: "Second" }],
  };
  const created = await call("create_folders", input);
  expect(Object.keys(created)).toEqual(["records"]);
  expect(created.records.map(({ detail }) => detail.name)).toEqual(["First", "Second"]);
  expect(new Set(created.records!.map(({ recordId }) => recordId)).size).toBe(2);
  expect(await call("create_folders", input)).toEqual(created);
  const receipts = await f.db
    .select()
    .from(idempotentRequests)
    .where(inArray(idempotentRequests.operation, ["create_folders", "create_folder"]));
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
      call("create_folders", { ...input, records: [{ name: "Changed" }, input.records[1]!] }),
    ),
  ).toBeInstanceOf(ConflictError);
  await repo().delete(created.records![1]!.recordId);
  expect(await rejection(call("create_folders", input))).toBeInstanceOf(AccessDeniedError);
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
  expect(await rejection(call("create_folders", input))).toBeInstanceOf(AccessDeniedError);
  expect((await call("list_file_records", {})).items).toEqual([]);
  expect(
    await f.db
      .select()
      .from(idempotentRequests)
      .where(eq(idempotentRequests.requestId, input.requestId)),
  ).toEqual([]);
  const created = await call("create_folders", {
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
      call("create_files", {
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
  const saved = await call("create_files", save);
  expect(saved.records!.map(({ detail }) => detail.size)).toEqual([2, 2]);
  expect(saved.records![0]!.recordId).toBe(saved.records![1]!.recordId);
  expect(await call("create_files", save)).toEqual(saved);
  const compactFirst = await upload(agent.actorId, "report.txt", 3);
  const compactSecond = await upload(agent.actorId, "report.txt", 4);
  const compactSave = {
    requestId: crypto.randomUUID(),
    records: [
      { file: compactFirst, overwrite: true },
      { file: compactSecond, overwrite: true },
    ],
    returning: "ids" as const,
  };
  const compactSaved = await call("create_files", compactSave);
  expect(compactSaved).toEqual({
    records: [],
    recordIds: [saved.records[0]!.recordId, saved.records[0]!.recordId],
  });
  expect(await call("create_files", compactSave)).toEqual(compactSaved);
  const root = (await call("create_folders", { requestId: crypto.randomUUID(), name: "Root" }))
    .records[0]!.detail;
  const child = (
    await call("create_folders", {
      requestId: crypto.randomUUID(),
      name: "Child",
      parentFolderId: root.entityId,
    })
  ).records[0]!.detail;
  const fileId = saved.records[0]!.recordId;
  const bad = {
    requestId: crypto.randomUUID(),
    updates: [
      {
        recordId: fileId,
        changes: {
          name: "Must roll back",
          parentFolderId: null,
          confirmAccessChange: false,
        },
      },
      {
        recordId: root.entityId,
        changes: {
          name: "Cycle",
          parentFolderId: child.entityId,
          confirmAccessChange: true,
        },
      },
    ],
  };
  expect(await rejection(call("update_file_records", bad))).toBeInstanceOf(ValidationError);
  expect((await repo().get(fileId)).name).toBe("report.txt");
  const move = {
    ...bad,
    updates: [
      {
        recordId: fileId,
        changes: {
          name: "report.txt",
          parentFolderId: child.entityId,
          confirmAccessChange: true,
        },
      },
      {
        recordId: root.entityId,
        changes: {
          name: "Renamed root",
          parentFolderId: null,
          confirmAccessChange: false,
        },
      },
    ],
  };
  const moved = await call("update_file_records", move);
  expect(moved.records![0]!.detail).toMatchObject({
    name: "report.txt",
    parentFolderId: child.entityId,
    accessEntityId: root.entityId,
  });
  expect(moved.records![1]!.detail.name).toBe("Renamed root");
  expect(await call("update_file_records", move)).toEqual(moved);
});

test("shared changes and compact file results keep ordered IDs and check replay access", async () => {
  const { call } = await dmToolsFixture(f);
  const create = {
    requestId: crypto.randomUUID(),
    records: [{ name: "First" }, { name: "Second" }],
    returning: "ids" as const,
  };
  const created = await call("create_folders", create);
  expect(created.records).toEqual([]);
  expect(created.recordIds).toHaveLength(2);
  expect(await call("create_folders", create)).toEqual(created);
  const recordIds = created.recordIds!;
  const update = {
    requestId: crypto.randomUUID(),
    recordIds,
    changes: { name: "Renamed" },
    returning: "ids" as const,
  };
  expect(await call("update_file_records", update)).toEqual({ records: [], recordIds });
  for (const recordId of recordIds) expect((await repo().get(recordId)).name).toBe("Renamed");
  const single = await call("update_file_records", {
    requestId: crypto.randomUUID(),
    recordId: recordIds[0]!,
    changes: { name: "Only first" },
  });
  expect(single.records.map(({ recordId, detail }) => ({ recordId, name: detail.name }))).toEqual([
    { recordId: recordIds[0]!, name: "Only first" },
  ]);
  expect((await repo().get(recordIds[1]!)).name).toBe("Renamed");
  await repo().delete(recordIds[1]!);
  expect(await rejection(call("create_folders", create))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(call("update_file_records", update))).toBeInstanceOf(AccessDeniedError);
});

test("compact library writes spend zero final hydration reads while committing every item", async () => {
  const ctx = new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
    userId: "alice",
  });
  for (const size of [1, 3]) {
    let reads = 0;
    const result = await writeLibraryBatch(
      ctx,
      "create_folders",
      crypto.randomUUID(),
      Array.from({ length: size }, (_, index) => ({ name: `Folder ${size}-${index}` })),
      (tx, item, requestId) =>
        libraryRepository(tx).createFolder({ ...item, requestId, parentFolderId: null }),
      (tx, recordId) => {
        reads++;
        return libraryRepository(tx).get(recordId);
      },
      "ids",
    );
    expect(reads).toBe(0);
    expect(result.records).toEqual([]);
    expect(result.recordIds).toHaveLength(size);
    for (const [index, recordId] of result.recordIds!.entries())
      expect((await repo().get(recordId)).name).toBe(`Folder ${size}-${index}`);
  }
});
