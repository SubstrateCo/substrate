import { saveFile } from "@substrate/contracts/files/library";
import { AccessDeniedError } from "@substrate/database";

import { storedFiles } from "../../../../../packages/database/src/schema";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { rejection } from "../../../../../packages/database/src/testing/rejection";
import { createTestServices, scopeFixture } from "../../test-support";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("attaching a library file requires source read and destination edit independently", async () => {
  await f.verifyEmails();
  const fileId = crypto.randomUUID();
  await f.db.insert(storedFiles).values({
    id: fileId,
    organizationId: f.orgA,
    uploadedBy: "alice",
    purpose: "file",
    filename: "launch.txt",
    contentType: "text/plain",
    size: 6,
    objectKey: `objects/${crypto.randomUUID()}`,
    sha256: "a".repeat(64),
  });
  const alice = await f.forSession("alice");
  const { result: source } = await alice.library.save(
    saveFile.parse({ requestId: crypto.randomUUID(), file: { type: "uploaded_file", fileId } }),
  );
  const project = await f.forActor(f.bob).projects.create({ name: "Launch" });
  const task = await f
    .forActor(f.bob)
    .tasks.create({ projectEntityId: project.entityId, title: "Ship" });
  const { library } = createTestServices();
  const attach = (userId: string, repositories: typeof alice) =>
    library.attachToRecord(
      { ...scopeFixture(), userId, organizationId: f.orgA, repositories },
      task.entityId,
      source.entityId,
    );
  const bob = await f.forSession("bob");
  expect(await rejection(attach("alice", alice))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(attach("bob", bob))).toBeInstanceOf(AccessDeniedError);
  expect(await bob.files.list(task.entityId)).toEqual([]);

  await f.forActor(f.alice).permissions.grant({
    entityId: source.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  const { result } = await attach("bob", bob);
  expect(result.changed).toBe(true);
  expect(await bob.files.list(task.entityId)).toMatchObject([
    { id: result.id, filename: "launch.txt" },
  ]);
});
