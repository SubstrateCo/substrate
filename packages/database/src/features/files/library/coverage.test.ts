import { createFolder, saveFile, updateFileRecord } from "@substrate/contracts/files/library";
import type { RealtimeHint } from "@substrate/contracts/realtime";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { storedFiles } from "../../../core/storage/schema";
import { setupDatabase } from "../../../testing/database/database";
import { beforeEach, expect, test } from "bun:test";

/**
 * The web keeps file library reads fresh while realtime is live (`queries/realtime/stale-time.ts`).
 * Every write below hints the readers of what it changes; sharing goes through the permission
 * writes, which send access hints, and previews never change. A new write method fails the first
 * test until its hints are checked here.
 */
const reads = ["access", "content", "get", "list"];
const hintedWrites = ["createFolder", "delete", "save", "update"];

const f = setupDatabase();

beforeEach(async () => {
  await f.verifyEmails();
});

const aspectsOf = (hints: RealtimeHint[], entityId: string) =>
  new Set(
    hints.flatMap((hint) =>
      hint.domain === "records" && hint.entityId === entityId ? hint.aspects : [],
    ),
  );

test("every library write is one whose hints are checked", async () => {
  const library = (await f.forSession("alice")).library;
  const writes = Object.keys(library).filter((name) => !reads.includes(name));
  expect(writes.sort()).toEqual(hintedWrites);
});

test("each library write hints the readers of what it changes", async () => {
  const library = (await f.forSession("alice")).library;
  const folder = await library.createFolder(
    createFolder.parse({ requestId: crypto.randomUUID(), name: "Contracts" }),
  );
  expect(aspectsOf(folder.hints, folder.result.entityId)).toContain("detail");
  const id = crypto.randomUUID();
  await f.db.insert(storedFiles).values({
    id,
    organizationId: f.orgA,
    uploadedBy: "alice",
    purpose: "file",
    filename: "plan.txt",
    contentType: "text/plain",
    size: 4,
    objectKey: `test/${id}`,
    sha256: "a".repeat(64),
  });
  const saved = await library.save(
    saveFile.parse({ requestId: crypto.randomUUID(), file: { type: "uploaded_file", fileId: id } }),
  );
  const file = saved.result.entityId;
  expect(aspectsOf(saved.hints, file)).toContain("detail");
  const renamed = await library.update(
    updateFileRecord.parse({ requestId: crypto.randomUUID(), recordId: file, name: "Plan.txt" }),
  );
  expect(aspectsOf(renamed.hints, file)).toContain("detail");
  const deleted = await library.delete(file);
  expect(aspectsOf(deleted.hints, file)).toContain("detail");
  expect(deleted.hints).toContainEqual({
    audience: realtimeKeys.entity(f.orgA, file),
    domain: "access",
  });
});
