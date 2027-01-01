import {
  createFolder,
  listLibrary,
  saveFile,
  updateFileRecord,
} from "@substrate/contracts/files/library";

import { entities } from "../../../core/entities/schema";
import { linkRepository } from "../../../core/links/repository";
import { permissionRepository } from "../../../core/permissions/repository";
import { RepositoryContext } from "../../../core/repository-context";
import { createStorageRepository } from "../../../core/storage/repository";
import { storedFiles } from "../../../core/storage/schema";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { measureDatabaseWork } from "../../../measurement";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { setupDatabase } from "../../../testing/database/database";
import { backendOf, untilBlockedBy } from "../../../testing/locks";
import { rejection } from "../../../testing/rejection";
import { related } from "../../context/records/related";
import { resolveAgentAttachments } from "../agent-attachments";
import { attachmentReferences, createAttachmentRepository } from "../repository";
import { libraryRepository } from "./library";
import { libraryFiles } from "./library.schema";
import { expect, spyOn, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const ctx = (actor = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, {
    organizationId,
    actorEntityId: actor,
    userId: actor === f.alice ? "alice" : "bob",
  });
const repo = () => libraryRepository(ctx());
const folder = (name: string, parentFolderId?: string) =>
  repo().createFolder(createFolder.parse({ requestId: crypto.randomUUID(), name, parentFolderId }));
async function savedFile(parentFolderId?: string) {
  const id = crypto.randomUUID();
  await f.db.insert(storedFiles).values({
    id,
    organizationId: f.orgA,
    uploadedBy: "alice",
    purpose: "file",
    filename: "transcript.txt",
    contentType: "text/plain",
    size: 12,
    sha256: "abc",
    objectKey: `objects/test/${id}`,
  });
  return repo().save(
    saveFile.parse({
      requestId: crypto.randomUUID(),
      file: { type: "uploaded_file", fileId: id },
      parentFolderId,
    }),
  );
}

test("library operations consume normalized input once and preserve root filtering", async () => {
  const parses = [
    spyOn(createFolder, "parse"),
    spyOn(saveFile, "parse"),
    spyOn(updateFileRecord, "parse"),
    spyOn(listLibrary, "parse"),
  ];
  try {
    const root = await folder("  Reports  ");
    const file = await savedFile(root.entityId);
    const renamed = await repo().update(
      updateFileRecord.parse({
        requestId: crypto.randomUUID(),
        recordId: file.entityId,
        name: "  Notes  ",
      }),
    );
    const page = await repo().list(listLibrary.parse({ parentFolderId: null }));
    expect(renamed.name).toBe("Notes");
    expect(page.items.map((item) => item.name)).toEqual(["Reports"]);
    expect(parses.map((parse) => parse.mock.calls.length)).toEqual([1, 1, 1, 1]);
  } finally {
    for (const parse of parses) parse.mockRestore();
  }
});

test("folder expansion metadata counts subfolders, not files, and updates after deletion", async () => {
  const root = await folder("Projects");
  await savedFile(root.entityId);
  expect((await repo().get(root.entityId)).hasChildFolders).toBe(false);
  const child = await folder("Research", root.entityId);
  const page = await repo().list(listLibrary.parse({ parentFolderId: null, kind: "folder" }));
  expect(page.items.find((item) => item.entityId === root.entityId)?.hasChildFolders).toBe(true);
  expect((await repo().get(child.entityId)).hasChildFolders).toBe(false);
  await repo().delete(child.entityId);
  const updated = await repo().list(listLibrary.parse({ parentFolderId: null, kind: "folder" }));
  expect(updated.items.find((item) => item.entityId === root.entityId)?.hasChildFolders).toBe(
    false,
  );
});

test("nested folders inherit root access and retry once", async () => {
  const root = await folder("Meetings");
  const input = createFolder.parse({
    requestId: crypto.randomUUID(),
    name: "Product sync",
    parentFolderId: root.entityId,
  });
  const nested = await repo().createFolder(input);
  expect((await repo().createFolder(input)).entityId).toBe(nested.entityId);
  expect(nested.accessEntityId).toBe(root.entityId);
  await permissionRepository(ctx()).grant({
    entityId: root.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect((await libraryRepository(ctx(f.bob)).get(nested.entityId)).name).toBe("Product sync");
  expect(
    await rejection(
      libraryRepository(ctx(f.bob)).createFolder(
        createFolder.parse({
          requestId: crypto.randomUUID(),
          name: "Not allowed",
          parentFolderId: root.entityId,
        }),
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("private folders are not listed or readable across actors or organizations", async () => {
  const root = await folder("Private");
  expect((await libraryRepository(ctx(f.bob)).list(listLibrary.parse({}))).items).toEqual([]);
  expect(await rejection(libraryRepository(ctx(f.bob)).get(root.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(libraryRepository(ctx(f.outsider, f.orgB)).get(root.entityId)),
  ).toBeInstanceOf(AccessDeniedError);
});

test("file-record attachment sources require current file access", async () => {
  const root = await folder("Shared files");
  const file = await savedFile(root.entityId);
  const stored = await repo().content(file.entityId);
  const identity = { userId: "bob", organizationId: f.orgA, actorEntityId: f.bob };
  const resolve = (recordId: string) =>
    resolveAgentAttachments(ctx(f.bob), identity, [{ type: "file_record", recordId }]);
  expect(await rejection(resolve(file.entityId))).toBeInstanceOf(AccessDeniedError);
  await permissionRepository(ctx()).grant({
    entityId: root.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect(await resolve(file.entityId)).toEqual({
    fileIds: [stored.id],
    reusedFileIds: [stored.id],
  });
  expect(await rejection(resolve(root.entityId))).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(
      resolveAgentAttachments(
        ctx(f.outsider, f.orgB),
        { userId: "outsider", organizationId: f.orgB, actorEntityId: f.outsider },
        [{ type: "file_record", recordId: file.entityId }],
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  await repo().delete(file.entityId);
  expect(await rejection(resolve(file.entityId))).toBeInstanceOf(AccessDeniedError);
});

const moveInput = (recordId: string, parentFolderId: string | null, confirmAccessChange = false) =>
  updateFileRecord.parse({
    requestId: crypto.randomUUID(),
    recordId,
    parentFolderId,
    confirmAccessChange,
  });

async function setWorkspaceLevel(entityId: string, workspaceLevel: "view" | "edit" | null) {
  await f.forActor(f.alice).permissions.changeAudience(entityId, {
    expectedWorkspaceLevel: workspaceLevel === null ? "view" : null,
    workspaceLevel,
  });
}

test("workspace readers can browse shared folders and search their contents without a grant", async () => {
  const root = await folder("Reports");
  const nested = await folder("Drafts", root.entityId);
  const file = await savedFile(nested.entityId);
  await folder("Private");
  await setWorkspaceLevel(root.entityId, "view");
  const reader = libraryRepository(ctx(f.bob));
  const shared = listLibrary.parse({ view: "shared", parentFolderId: null });
  expect((await reader.list(shared)).items).toMatchObject([
    { entityId: root.entityId, level: "view" },
  ]);
  expect((await repo().list(shared)).items).toEqual([]);
  expect((await reader.list(listLibrary.parse({ view: "mine" }))).items).toEqual([]);
  const search = listLibrary.parse({ parentFolderId: root.entityId, query: "transcript" });
  expect((await reader.list(search)).items).toEqual([{ ...file, level: "view" }]);
  expect((await reader.content(file.entityId)).name).toBe(file.name);
  expect(await rejection(reader.update(moveInput(file.entityId, root.entityId)))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await libraryRepository(ctx(f.outsider, f.orgB)).list(shared)).items).toEqual([]);
  await setWorkspaceLevel(root.entityId, null);
  expect(await rejection(reader.content(file.entityId))).toBeInstanceOf(AccessDeniedError);
});

test("workspace edits and direct grants combine without giving editors ownership", async () => {
  const root = await folder("Reports");
  const file = await savedFile();
  await setWorkspaceLevel(root.entityId, "edit");
  await setWorkspaceLevel(file.entityId, "view");
  const editor = libraryRepository(ctx(f.bob));
  for (const [entityId, level] of [
    [root.entityId, "view"],
    [file.entityId, "edit"],
  ] as const)
    await permissionRepository(ctx()).grant({ entityId, actorEntityId: f.bob, level });
  const page = await editor.list(listLibrary.parse({ view: "shared" }));
  expect(page.items.map(({ level }) => level)).toEqual(["edit", "edit"]);
  const child = await editor.createFolder(
    createFolder.parse({
      requestId: crypto.randomUUID(),
      name: "Drafts",
      parentFolderId: root.entityId,
    }),
  );
  expect(child.level).toBe("edit");
  expect((await repo().get(child.entityId)).level).toBe("owner");
  expect(
    await rejection(editor.update(moveInput(file.entityId, child.entityId, true))),
  ).toBeInstanceOf(AccessDeniedError);
});

test("moving a workspace root replaces its sharing with the destination's after confirmation", async () => {
  const root = await folder("Reports");
  const file = await savedFile(root.entityId);
  const destination = await folder("Archive");
  await setWorkspaceLevel(root.entityId, "edit");
  await setWorkspaceLevel(destination.entityId, "view");
  const reader = libraryRepository(ctx(f.bob));
  expect(
    await rejection(repo().update(moveInput(root.entityId, destination.entityId))),
  ).toBeInstanceOf(ValidationError);
  expect((await reader.get(file.entityId)).level).toBe("edit");
  await repo().update(moveInput(root.entityId, destination.entityId, true));
  expect((await reader.get(file.entityId)).level).toBe("view");
  await repo().update(moveInput(root.entityId, null, true));
  expect(await rejection(reader.get(file.entityId))).toBeInstanceOf(AccessDeniedError);
  expect((await repo().get(file.entityId)).level).toBe("owner");
});

test("editors can move files and subtrees inside one access root without changing grants", async () => {
  const root = await folder("Shared");
  const source = await folder("Source", root.entityId);
  const target = await folder("Target", root.entityId);
  const file = await savedFile(root.entityId);
  await permissionRepository(ctx()).grant({
    entityId: root.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  const editor = libraryRepository(ctx(f.bob));
  expect((await editor.update(moveInput(file.entityId, source.entityId))).parentFolderId).toBe(
    source.entityId,
  );
  expect((await editor.update(moveInput(source.entityId, target.entityId))).parentFolderId).toBe(
    target.entityId,
  );
  expect(await editor.get(file.entityId)).toMatchObject({
    accessEntityId: root.entityId,
    level: "edit",
  });
  expect((await repo().get(file.entityId)).level).toBe("owner");
  expect(
    await rejection(editor.update(moveInput(target.entityId, source.entityId))),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(editor.update(moveInput(target.entityId, target.entityId))),
  ).toBeInstanceOf(ValidationError);
});

test("confirmation cannot let an editor move to another editable root or My files", async () => {
  const root = await folder("Shared");
  const target = await folder("Other");
  const file = await savedFile(root.entityId);
  for (const entityId of [root.entityId, target.entityId])
    await permissionRepository(ctx()).grant({ entityId, actorEntityId: f.bob, level: "edit" });
  const editor = libraryRepository(ctx(f.bob));
  const privateFolder = await editor.createFolder(
    createFolder.parse({ requestId: crypto.randomUUID(), name: "Bob only" }),
  );
  for (const destination of [target.entityId, privateFolder.entityId, null])
    expect(
      await rejection(editor.update(moveInput(file.entityId, destination, true))),
    ).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(repo().update(moveInput(file.entityId, null)))).toBeInstanceOf(
    ValidationError,
  );
  expect((await editor.get(file.entityId)).parentFolderId).toBe(root.entityId);
});

test("folders reject comment grants and viewers cannot move files", async () => {
  const root = await folder("Shared");
  const target = await folder("Target", root.entityId);
  const file = await savedFile(root.entityId);
  const targetGrant = { entityId: root.entityId, actorEntityId: f.bob };
  const permissions = permissionRepository(ctx());
  await permissions.grant({ ...targetGrant, level: "view" });
  expect(await rejection(permissions.grant({ ...targetGrant, level: "comment" }))).toBeInstanceOf(
    ValidationError,
  );
  const reader = libraryRepository(ctx(f.bob));
  const own = await reader.createFolder(
    createFolder.parse({ requestId: crypto.randomUUID(), name: "Mine" }),
  );
  for (const id of [own.entityId, file.entityId])
    expect(await rejection(reader.update(moveInput(id, target.entityId, true)))).toBeInstanceOf(
      AccessDeniedError,
    );
  expect((await reader.get(file.entityId)).level).toBe("view");
});

test("archived folders and access roots reject new folders and uploads", async () => {
  const root = await folder("Shared");
  const nested = await folder("Target", root.entityId);
  for (const id of [nested.entityId, root.entityId]) {
    await f.db.update(entities).set({ archivedAt: new Date() }).where(eq(entities.entityId, id));
    expect(await rejection(folder("Child", nested.entityId))).toBeInstanceOf(ValidationError);
    expect(await rejection(savedFile(nested.entityId))).toBeInstanceOf(ValidationError);
    expect(
      await rejection(
        f.forActor(f.alice).permissions.change({
          type: "file_folder",
          entityId: id,
          actorEntityId: f.bob,
          level: "view",
        }),
      ),
    ).toBeInstanceOf(ValidationError);
    expect(await rejection(libraryRepository(ctx(f.bob)).get(id))).toBeInstanceOf(
      AccessDeniedError,
    );
    const page = await repo().list(listLibrary.parse({ parentFolderId: nested.entityId }));
    expect(page.items).toHaveLength(0);
    await f.db.update(entities).set({ archivedAt: null }).where(eq(entities.entityId, id));
  }
});

test("moves respect archived destinations, sources and access roots", async () => {
  const root = await folder("Shared");
  const target = await folder("Target", root.entityId);
  const file = await savedFile(root.entityId);
  for (const id of [target.entityId, file.entityId, root.entityId]) {
    await f.db.update(entities).set({ archivedAt: new Date() }).where(eq(entities.entityId, id));
    if (id === root.entityId) {
      expect((await repo().get(file.entityId)).archived).toBe(true);
      const page = await repo().list(listLibrary.parse({ parentFolderId: root.entityId }));
      expect(page.items.find((item) => item.entityId === file.entityId)?.archived).toBe(true);
    }
    expect(
      await rejection(repo().update(moveInput(file.entityId, target.entityId))),
    ).toBeInstanceOf(ValidationError);
    await f.db.update(entities).set({ archivedAt: null }).where(eq(entities.entityId, id));
  }
});

test("a stale editor move cannot overwrite a concurrent move", async () => {
  const root = await folder("Shared");
  const target = await folder("Target", root.entityId);
  const other = await folder("Other", root.entityId);
  const file = await savedFile(root.entityId);
  await permissionRepository(ctx()).grant({
    entityId: root.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  let stale: Promise<unknown> | undefined;
  await f.db.transaction(async (tx) => {
    const owner = libraryRepository(
      new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
    );
    await owner.update(moveInput(file.entityId, target.entityId));
    stale = rejection(
      libraryRepository(ctx(f.bob)).update(moveInput(file.entityId, other.entityId)),
    );
    await untilBlockedBy(await backendOf(tx), stale);
  });
  expect(await stale).toBeInstanceOf(ConflictError);
  expect((await repo().get(file.entityId)).parentFolderId).toBe(target.entityId);
});

test("moving refuses cycles and requires confirmation when access changes", async () => {
  const root = await folder("Meetings");
  const child = await folder("Product sync", root.entityId);
  const target = await folder("Shared");
  const move = (recordId: string, parentFolderId: string, confirmAccessChange = false) =>
    repo().update(moveInput(recordId, parentFolderId, confirmAccessChange));
  expect(await rejection(move(root.entityId, child.entityId, true))).toBeInstanceOf(
    ValidationError,
  );
  expect(await rejection(move(child.entityId, target.entityId))).toBeInstanceOf(ValidationError);
  await move(child.entityId, target.entityId, true);
  expect((await repo().get(child.entityId)).accessEntityId).toBe(target.entityId);
});

test("a saved upload retains the same bytes and rename keeps its location", async () => {
  const root = await folder("Meetings");
  const id = crypto.randomUUID();
  await f.db.insert(storedFiles).values({
    id,
    organizationId: f.orgA,
    uploadedBy: "alice",
    purpose: "file",
    filename: "transcript.txt",
    contentType: "text/plain",
    size: 12,
    sha256: "abc",
    objectKey: `objects/test/${id}`,
  });
  const input = saveFile.parse({
    requestId: crypto.randomUUID(),
    file: { type: "uploaded_file", fileId: id },
    parentFolderId: root.entityId,
  });
  const saved = await repo().save(input);
  expect((await repo().content(saved.entityId)).id).toBe(id);
  expect((await repo().save(input)).entityId).toBe(saved.entityId);
  const renamed = await repo().update(
    updateFileRecord.parse({
      requestId: crypto.randomUUID(),
      recordId: saved.entityId,
      name: "Product sync.txt",
    }),
  );
  expect(renamed).toMatchObject({ name: "Product sync.txt", parentFolderId: root.entityId });
  expect(await rejection(repo().delete(root.entityId))).toBeInstanceOf(ValidationError);
});

test("moving a subtree changes every descendant's access and never grants access through its links", async () => {
  const root = await folder("Shared");
  const nested = await folder("Meetings", root.entityId);
  const leaf = await savedFile(nested.entityId);
  await permissionRepository(ctx()).grant({
    entityId: root.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  await linkRepository(ctx()).create({ entityId: leaf.entityId, otherEntityId: root.entityId });
  const agent = await ownedAgent(f, "bob");
  const assistant = libraryRepository(ctx(agent.actorId));
  expect((await assistant.get(leaf.entityId)).accessEntityId).toBe(root.entityId);
  expect((await libraryRepository(ctx(f.bob)).content(leaf.entityId)).filename).toBe(
    "transcript.txt",
  );
  await repo().update(
    updateFileRecord.parse({
      requestId: crypto.randomUUID(),
      recordId: nested.entityId,
      parentFolderId: null,
      confirmAccessChange: true,
    }),
  );
  expect((await repo().get(leaf.entityId)).accessEntityId).toBe(nested.entityId);
  expect(await rejection(assistant.get(leaf.entityId))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(libraryRepository(ctx(f.bob)).content(leaf.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  const context = await related(
    ctx(f.bob),
    { userId: "bob", organizationId: f.orgA },
    root.entityId,
    { group: "links" },
  );
  expect(context.links?.items).toEqual([]);
});

test("saved bytes survive cleanup and deleting a file leaves its existing attachments readable", async () => {
  const file = await savedFile();
  const bytes = await repo().content(file.entityId);
  await f.db
    .update(storedFiles)
    .set({ createdAt: new Date("2000-01-01") })
    .where(eq(storedFiles.id, bytes.id));
  const storage = createStorageRepository(f.db, attachmentReferences);
  await storage.pruneUnusedFiles(new Date());
  expect((await repo().content(file.entityId)).id).toBe(bytes.id);
  const project = await f.forActor(f.alice).projects.create({ name: "Launch" });
  const task = await f
    .forActor(f.alice)
    .tasks.create({ projectEntityId: project.entityId, title: "Review transcript" });
  const attachment = await createAttachmentRepository(ctx()).addResolvedFile(
    task.entityId,
    bytes.id,
    true,
  );
  const connections = await related(
    ctx(),
    { userId: "alice", organizationId: f.orgA },
    file.entityId,
    { group: "structure" },
  );
  expect(
    connections.structure?.items.some(
      (item) => item.entityId === task.entityId && item.relation === "attached_to",
    ),
  ).toBe(true);
  await repo().delete(file.entityId);
  expect((await createAttachmentRepository(ctx()).content(task.entityId, attachment.id)).id).toBe(
    bytes.id,
  );
  expect(await rejection(repo().get(file.entityId))).toBeInstanceOf(AccessDeniedError);
});

test("invalid saves and caller rollback leave no records or published uploads", async () => {
  const id = crypto.randomUUID();
  await f.db.insert(storedFiles).values({
    id,
    organizationId: f.orgA,
    uploadedBy: "bob",
    purpose: "file",
    filename: "private.txt",
    contentType: "text/plain",
    size: 12,
    sha256: "abc",
    objectKey: `objects/test/${id}`,
  });
  expect(
    await rejection(
      repo().save(
        saveFile.parse({
          requestId: crypto.randomUUID(),
          file: { type: "uploaded_file", fileId: id },
        }),
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(libraryFiles)).toEqual([]);
  const [original] = await f.db.select().from(storedFiles).where(eq(storedFiles.id, id));
  expect(original?.publishedAt).toBeNull();
  expect(
    await rejection(
      ctx().transaction(async (tx) => {
        await libraryRepository(tx).createFolder(
          createFolder.parse({ requestId: crypto.randomUUID(), name: "Rolled back" }),
        );
        throw new Error("rollback");
      }),
    ),
  ).toHaveProperty("message", "rollback");
  expect((await repo().list(listLibrary.parse({ query: "Rolled back" }))).items).toEqual([]);
  expect(await f.db.select().from(entities).where(eq(entities.title, "private.txt"))).toEqual([]);
});

test("listing pages folder contents without hidden records, and files cannot be parents", async () => {
  const root = await folder("Meetings");
  await folder("First", root.entityId);
  await folder("Second", root.entityId);
  const first = await repo().list(listLibrary.parse({ parentFolderId: root.entityId, limit: 1 }));
  const second = await repo().list(
    listLibrary.parse({ parentFolderId: root.entityId, limit: 1, cursor: first.nextCursor }),
  );
  expect(first.items).toHaveLength(1);
  expect(second.items).toHaveLength(1);
  expect(first.items[0]!.entityId).not.toBe(second.items[0]!.entityId);
  expect(second.nextCursor).toBeNull();
  const file = await savedFile();
  expect(await rejection(folder("Invalid", file.entityId))).toBeInstanceOf(AccessDeniedError);
});

test("global pagination sorts all folders before files by name with stable duplicate names", async () => {
  const zebra = await folder("Zebra");
  const alpha = await folder("alpha", zebra.entityId);
  const duplicate = await folder("ALPHA");
  const file = await savedFile(zebra.entityId);
  await repo().update(
    updateFileRecord.parse({
      requestId: crypto.randomUUID(),
      recordId: file.entityId,
      name: "A file.txt",
    }),
  );
  const expected = [
    ...[alpha.entityId, duplicate.entityId].toSorted(),
    zebra.entityId,
    file.entityId,
  ];
  const ids: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await repo().list(listLibrary.parse({ limit: 1, cursor }));
    ids.push(...page.items.map((item) => item.entityId));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  expect(ids).toEqual(expected);
});

test("folder search includes matching descendants but not siblings or the search root", async () => {
  const root = await folder("Match root");
  const nested = await folder("Nested", root.entityId);
  const match = await folder("Match deep", nested.entityId);
  const file = await savedFile(match.entityId);
  await folder("Match outside");
  expect(
    (
      await repo().list(listLibrary.parse({ parentFolderId: root.entityId, query: "Match" }))
    ).items.map((item) => item.entityId),
  ).toEqual([match.entityId]);
  expect(
    (
      await repo().list(listLibrary.parse({ parentFolderId: root.entityId, query: "transcript" }))
    ).items.map((item) => item.entityId),
  ).toEqual([file.entityId]);
  expect(
    (await repo().list(listLibrary.parse({ parentFolderId: null, query: "transcript" }))).items.map(
      (item) => item.entityId,
    ),
  ).toEqual([file.entityId]);
  expect(
    (await repo().list(listLibrary.parse({ parentFolderId: root.entityId }))).items.map(
      (item) => item.entityId,
    ),
  ).toEqual([nested.entityId]);
  expect(
    await rejection(
      libraryRepository(ctx(f.bob)).list(
        listLibrary.parse({ parentFolderId: root.entityId, query: "Match" }),
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("list and detail return root-first accessible ancestors without per-record queries", async () => {
  const root = await folder("Root");
  const nested = await folder("Nested", root.entityId);
  const leaf = await savedFile(nested.entityId);
  await permissionRepository(ctx()).grant({
    entityId: root.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  const reader = libraryRepository(ctx(f.bob));
  const path = [
    { entityId: root.entityId, name: "Root" },
    { entityId: nested.entityId, name: "Nested" },
  ];
  expect((await reader.get(root.entityId)).path).toEqual([]);
  expect((await reader.get(leaf.entityId)).path).toEqual(path);
  const measured = await measureDatabaseWork(() => reader.list(listLibrary.parse({})));
  expect(measured.result.items.find((item) => item.entityId === leaf.entityId)?.path).toEqual(path);
  expect(measured.statements).toBeLessThanOrEqual(1);
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, nested.entityId));
  expect((await reader.get(leaf.entityId)).path).toEqual([]);
  expect(
    (await reader.list(listLibrary.parse({}))).items.find((item) => item.entityId === leaf.entityId)
      ?.path,
  ).toEqual([]);
});

test("an overwrite replaces the content of the file with the same name and keeps its record", async () => {
  const root = await folder("Reports");
  const upload = async (filename: string) => {
    const id = crypto.randomUUID();
    await f.db.insert(storedFiles).values({
      id,
      organizationId: f.orgA,
      uploadedBy: "alice",
      purpose: "file",
      filename,
      contentType: "text/plain",
      size: 12,
      sha256: "abc",
      objectKey: `objects/test/${id}`,
    });
    return id;
  };
  const save = (fileId: string, options: { overwrite?: boolean; parentFolderId?: string } = {}) =>
    repo().save(
      saveFile.parse({
        requestId: crypto.randomUUID(),
        file: { type: "uploaded_file", fileId },
        parentFolderId: root.entityId,
        ...options,
      }),
    );
  const stored = async (entityId: string) =>
    (await f.db.select().from(libraryFiles).where(eq(libraryFiles.entityId, entityId)))[0]!
      .storedFileId;
  const [first, second, third] = [
    await upload("weekly.txt"),
    await upload("Weekly.txt"),
    await upload("weekly.txt"),
  ];
  const original = await save(first);
  await permissionRepository(ctx()).grant({
    entityId: root.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  await linkRepository(ctx()).create({
    entityId: original.entityId,
    otherEntityId: root.entityId,
  });
  const linksBefore = await linkRepository(ctx()).list(original.entityId);
  expect(linksBefore).toHaveLength(1);
  const elsewhere = await save(await upload("weekly.txt"), {
    overwrite: true,
    parentFolderId: undefined,
  });
  expect(elsewhere.entityId).not.toBe(original.entityId);
  expect(elsewhere.parentFolderId).toBeNull();
  const replaced = await save(second, { overwrite: true });
  expect(replaced.entityId).toBe(original.entityId);
  expect(replaced.accessEntityId).toBe(original.accessEntityId);
  expect(await stored(original.entityId)).toBe(second);
  expect(await linkRepository(ctx()).list(original.entityId)).toEqual(linksBefore);
  expect((await libraryRepository(ctx(f.bob)).content(original.entityId)).id).toBe(second);
  expect(
    (await repo().list(listLibrary.parse({ parentFolderId: root.entityId }))).items,
  ).toHaveLength(1);
  const copy = await save(third);
  expect(copy.entityId).not.toBe(original.entityId);
  const error = await rejection(save(await upload("weekly.txt"), { overwrite: true }));
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toContain("Several files");
});

test("an overwrite leaves a file that the caller cannot edit and saves a new one", async () => {
  const original = await savedFile();
  await permissionRepository(ctx()).grant({
    entityId: original.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  const id = crypto.randomUUID();
  await f.db.insert(storedFiles).values({
    id,
    organizationId: f.orgA,
    uploadedBy: "bob",
    purpose: "file",
    filename: "transcript.txt",
    contentType: "text/plain",
    size: 12,
    sha256: "abc",
    objectKey: `objects/test/${id}`,
  });
  const saved = await libraryRepository(ctx(f.bob)).save(
    saveFile.parse({
      requestId: crypto.randomUUID(),
      file: { type: "uploaded_file", fileId: id },
      overwrite: true,
    }),
  );
  expect(saved.entityId).not.toBe(original.entityId);
  const [row] = await f.db
    .select()
    .from(libraryFiles)
    .where(eq(libraryFiles.entityId, original.entityId));
  expect(row!.storedFileId).not.toBe(id);
});
