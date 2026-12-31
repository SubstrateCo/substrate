import { createFolder, listLibrary, saveFile } from "@substrate/contracts/files/library";

import { RepositoryContext } from "../../../core/repository-context";
import { storedFiles } from "../../../core/storage/schema";
import { measureDatabaseWork } from "../../../measurement";
import { setupDatabase } from "../../../testing/database/database";
import { explainAnalyze, rowsVisited } from "../../../testing/plans";
import { pageStatement, recordQueries } from "../../../testing/queries";
import { readBaseline } from "../../../testing/read-baseline";
import { libraryRepository } from "./library";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();

test("a library page checks each record once and does not read unrelated records", async () => {
  const alice = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const project = await f.forActor(f.alice).projects.create({ name: "Launch" });
  const shared: { entityId: string; name: string }[] = [];
  for (let index = 0; index < 30; index++) {
    const folder = await libraryRepository(alice).createFolder(
      createFolder.parse({ requestId: crypto.randomUUID(), name: `Folder ${index}` }),
    );
    if (index % 3) continue;
    shared.push({ entityId: folder.entityId, name: folder.name });
    await f
      .forActor(f.alice)
      .permissions.grant({ entityId: folder.entityId, actorEntityId: f.bob, level: "view" });
  }
  const pages: Record<
    string,
    { ids: string[]; rows: number; entityRows: number; libraryRows: number }[]
  > = {};
  for (const tasks of [300, 1200]) {
    // Tasks with random IDs fall between the folders in ID order.
    await f.db
      .execute(sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id)
      SELECT gen_random_uuid(), ${f.orgA}, 'task', ${project.entityId}::uuid
      FROM generate_series(1, ${tasks}::int)`);
    await f.db.execute(sql`ANALYZE entities, file_folders, library_files, entity_grants`);
    for (const [name, actorEntityId, view] of [
      ["all", f.alice, undefined],
      ["mine", f.alice, "mine"],
      ["shared", f.bob, "shared"],
    ] as const) {
      const recorded = recordQueries();
      const ctx = new RepositoryContext(recorded.db, { organizationId: f.orgA, actorEntityId });
      const page = await libraryRepository(ctx).list(listLibrary.parse({ limit: 8, view }));
      const statement = pageStatement(recorded, "entities");
      const plan = await explainAnalyze(statement.query, statement.parameters);
      (pages[name] ??= []).push({
        ids: page.items.map((item) => item.entityId),
        rows: rowsVisited(plan),
        entityRows: rowsVisited(plan, (node) => node["Relation Name"] === "entities"),
        libraryRows: rowsVisited(
          plan,
          (node) =>
            node["Relation Name"] === "file_folders" || node["Relation Name"] === "library_files",
        ),
      });
    }
  }
  expect(pages.shared![0]!.ids).toEqual(
    shared
      .toSorted((a, b) => a.name.localeCompare(b.name))
      .slice(0, 8)
      .map((item) => item.entityId),
  );
  for (const [first, second] of Object.values(pages)) {
    expect(second!.ids).toEqual(first!.ids);
    expect(first!.ids).toHaveLength(8);
    expect(second!.rows).toBe(first!.rows);
    for (const page of [first!, second!]) {
      // At most one header and container read per library candidate, plus the active actor.
      expect(page.entityRows).toBeLessThanOrEqual(30 * 2 + 1);
      expect(page.libraryRows).toBeLessThanOrEqual(30);
    }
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
    objectKey: `objects/test/${id}`,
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
    objectKey: `objects/test/${id}`,
    name: "Board notes.txt",
  });
  expect(measured.statements).toBeLessThanOrEqual(2);
});

test("listing a folder uses parent indexes instead of scanning unrelated folders", async () => {
  const alice = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const target = await libraryRepository(alice).createFolder(
    createFolder.parse({ requestId: crypto.randomUUID(), name: "Target" }),
  );
  const child = await libraryRepository(alice).createFolder(
    createFolder.parse({
      requestId: crypto.randomUUID(),
      name: "Inside",
      parentFolderId: target.entityId,
    }),
  );
  const other = await libraryRepository(alice).createFolder(
    createFolder.parse({ requestId: crypto.randomUUID(), name: "Noise" }),
  );
  await f.db.execute(sql`WITH ids AS (SELECT gen_random_uuid() AS id FROM generate_series(1, 500)),
    e AS (
      INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title)
      SELECT id, ${f.orgA}, 'file_folder', ${other.entityId}::uuid, 'Noise folder'
      FROM ids RETURNING entity_id)
    INSERT INTO file_folders (organization_id, entity_id, parent_folder_entity_id)
    SELECT ${f.orgA}, entity_id, ${other.entityId}::uuid FROM e`);
  await f.db.execute(sql`ANALYZE entities, file_folders, library_files`);

  const recorded = recordQueries();
  const ctx = new RepositoryContext(recorded.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const input = listLibrary.parse({ parentFolderId: target.entityId, limit: 20 });
  const page = await libraryRepository(ctx).list(input);
  expect(page.items.map((item) => item.entityId)).toEqual([child.entityId]);
  const reader = libraryRepository(alice);
  await readBaseline("folder listing, 500 unrelated folders", () => reader.list(input), page);
  const statement = pageStatement(recorded, "entities");
  const plan = await explainAnalyze(statement.query, statement.parameters);
  // Before replacing coalesce(file_folders.parent, library_files.parent) = $1 with indexed UNION ALL,
  // listing one folder scanned all 500+ file_folder entities in the org.
  expect(rowsVisited(plan, (node) => node["Relation Name"] === "entities")).toBeLessThan(25);
});
