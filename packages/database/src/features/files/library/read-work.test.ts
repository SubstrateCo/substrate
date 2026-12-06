import { createFolder, listLibrary, saveFile } from "@substrate/contracts/files/library";

import { RepositoryContext } from "../../../core/repository-context";
import { storedFiles } from "../../../core/storage/schema";
import { measureDatabaseWork } from "../../../measurement";
import { setupDatabase } from "../../../testing/database/database";
import { explainAnalyze, rowsVisited } from "../../../testing/plans";
import { pageStatement, recordQueries } from "../../../testing/queries";
import { libraryRepository } from "./library";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();

test("a library page checks each record once and does not read unrelated records", async () => {
  const alice = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const project = await f.forActor(f.alice).projects.create({ name: "Launch" });
  const shared: string[] = [];
  for (let index = 0; index < 30; index++) {
    const folder = await libraryRepository(alice).createFolder(
      createFolder.parse({ requestId: crypto.randomUUID(), name: `Folder ${index}` }),
    );
    if (index % 3) continue;
    shared.push(folder.entityId);
    await f
      .forActor(f.alice)
      .permissions.grant({ entityId: folder.entityId, actorEntityId: f.bob, level: "view" });
  }
  const pages: Record<string, { ids: string[]; rows: number }[]> = {};
  for (const tasks of [1000, 4000]) {
    // Tasks with random IDs fall between the folders in ID order.
    await f.db
      .execute(sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id)
      SELECT gen_random_uuid(), ${f.orgA}, 'task', ${project.entityId}::uuid
      FROM generate_series(1, ${tasks}::int)`);
    await f.db.execute(sql`ANALYZE entities`);
    for (const [name, actorEntityId, view] of [
      ["all", f.alice, undefined],
      ["mine", f.alice, "mine"],
      ["shared", f.bob, "shared"],
    ] as const) {
      const recorded = recordQueries();
      const ctx = new RepositoryContext(recorded.db, { organizationId: f.orgA, actorEntityId });
      const page = await libraryRepository(ctx).list(listLibrary.parse({ limit: 8, view }));
      const statement = pageStatement(recorded, "entities");
      (pages[name] ??= []).push({
        ids: page.items.map((item) => item.entityId),
        rows: rowsVisited(await explainAnalyze(statement.query, statement.parameters)),
      });
    }
  }
  // Bob's shared view lists the first of the folders that Alice shared with him.
  expect(pages.shared![0]!.ids).toEqual(shared.toSorted().slice(0, 8));
  for (const [first, second] of Object.values(pages)) {
    expect(second!.ids).toEqual(first!.ids);
    expect(first!.ids).toHaveLength(8);
    // 3,000 more tasks in Alice's project add no rows to a page of folders.
    expect(second!.rows).toBe(first!.rows);
  }
});

test("file content names the record with one access check and one read", async () => {
  const alice = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const id = crypto.randomUUID();
  await f.db.insert(storedFiles).values({
    id,
    organizationId: f.orgA,
    uploadedByActorEntityId: f.alice,
    purpose: "file",
    filename: "upload.txt",
    contentType: "text/plain",
    size: 10,
    objectKey: `test/${id}`,
    sha256: "test",
  });
  const saved = await libraryRepository(alice).save(
    saveFile.parse({
      requestId: crypto.randomUUID(),
      file: { type: "uploaded_file", fileId: id },
      name: "Board notes.txt",
    }),
  );
  const measured = await measureDatabaseWork(() =>
    libraryRepository(alice).content(saved.entityId),
  );
  expect(measured.result).toMatchObject({
    id,
    objectKey: `test/${id}`,
    name: "Board notes.txt",
  });
  expect(measured.statements).toBe(2);
});
