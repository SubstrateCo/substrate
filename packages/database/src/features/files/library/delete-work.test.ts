import { createFolder, saveFile } from "@substrate/contracts/files/library";

import { RepositoryContext } from "../../../core/repository-context";
import { storedFiles } from "../../../core/storage/schema";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { setupDatabase } from "../../../testing/database/database";
import { backendOf, untilBlockedBy } from "../../../testing/locks";
import { explainAnalyze, rowsVisited } from "../../../testing/plans";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { libraryRepository } from "./library";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();
const context = () =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
const folder = (name: string, parentFolderId?: string) =>
  createFolder.parse({ requestId: crypto.randomUUID(), name, parentFolderId });

test("rejecting a non-empty folder does not enumerate its descendants", async () => {
  const repo = libraryRepository(context());
  const root = await repo.createFolder(folder("Root"));
  const child = await repo.createFolder(folder("Child", root.entityId));
  await f.db.execute(sql`WITH made AS (
    INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title)
    SELECT gen_random_uuid(), ${f.orgA}, 'file_folder', ${root.entityId}::uuid, 'Descendant'
    FROM generate_series(1, 200) RETURNING entity_id
  ) INSERT INTO file_folders (entity_id, organization_id, parent_folder_entity_id)
    SELECT entity_id, ${f.orgA}, ${child.entityId}::uuid FROM made`);
  const recorded = recordQueries();
  const error = await rejection(
    libraryRepository(
      new RepositoryContext(recorded.db, { organizationId: f.orgA, actorEntityId: f.alice }),
    ).delete(root.entityId),
  );
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toBe("Move or delete this folder's contents first.");
  const index = recorded.queries.findIndex((query) => query.includes('"file_folders"'));
  expect(index).toBeGreaterThanOrEqual(0);
  const query = recorded.queries[index]!;
  const parameters = recorded.parameters[index]!;
  // SAFETY: these parameters belong to the unchanged recorded read.
  const rows = await f.db.$client.unsafe(query, parameters as never[]);
  const bytes = Buffer.byteLength(JSON.stringify(rows));
  const visited = rowsVisited(await explainAnalyze(query, parameters));
  console.log("FOLDER_DELETE_WORK", { rows: rows.length, bytes, visited });
  expect(rows.length).toBeLessThanOrEqual(1);
  expect(bytes).toBeLessThan(100);
  expect(visited).toBeLessThan(20);
  expect((await repo.get(child.entityId)).parentFolderId).toBe(root.entityId);
});

test("folder deletion checks file children and permits an empty folder", async () => {
  const repo = libraryRepository(context());
  const root = await repo.createFolder(folder("Files"));
  const empty = await repo.createFolder(folder("Empty"));
  const id = crypto.randomUUID();
  await f.db.insert(storedFiles).values({
    id,
    organizationId: f.orgA,
    uploadedByActorEntityId: f.alice,
    purpose: "file",
    filename: "notes.txt",
    contentType: "text/plain",
    size: 10,
    objectKey: `objects/test/${id}`,
    sha256: "test",
  });
  const file = await repo.save(
    saveFile.parse({
      requestId: crypto.randomUUID(),
      parentFolderId: root.entityId,
      file: { type: "uploaded_file", fileId: id },
    }),
  );
  expect(await rejection(repo.delete(root.entityId))).toBeInstanceOf(ValidationError);
  await repo.delete(empty.entityId);
  expect((await repo.get(file.entityId)).parentFolderId).toBe(root.entityId);
  expect(await rejection(repo.get(empty.entityId))).toBeInstanceOf(AccessDeniedError);
});

test("folder deletion keeps the structural claim when a child is created concurrently", async () => {
  const repo = libraryRepository(context());
  const root = await repo.createFolder(folder("Root"));
  const inserted = Promise.withResolvers<{ pid: number; childId: string }>();
  const release = Promise.withResolvers<void>();
  const creating = f.db.transaction(async (tx) => {
    const child = await libraryRepository(
      new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
    ).createFolder(folder("Concurrent", root.entityId));
    inserted.resolve({ pid: await backendOf(tx), childId: child.entityId });
    await release.promise;
  });
  const { pid, childId } = await inserted.promise;
  const deleting = rejection(repo.delete(root.entityId));
  try {
    await untilBlockedBy(pid, deleting);
  } finally {
    release.resolve();
  }
  await creating;
  expect(await deleting).toBeInstanceOf(ConflictError);
  expect((await repo.get(childId)).parentFolderId).toBe(root.entityId);
  expect((await repo.get(root.entityId)).entityId).toBe(root.entityId);
});
