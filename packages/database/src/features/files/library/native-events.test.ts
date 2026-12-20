import { createFolder, saveFile, updateFileRecord } from "@substrate/contracts/files/library";

import { RepositoryContext } from "../../../core/repository-context";
import { storedFiles } from "../../../core/storage/schema";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { bindObjectFields } from "../../agent-work/subscriptions/object-bindings";
import { libraryRepository } from "./library";
import { expect, test } from "bun:test";

const f = setupDatabase();

for (const overwrite of [false, true])
  test(`${overwrite ? "file overwrite" : "folder rename"} emits a normalized name patch on the existing audit`, async () => {
    await f.verifyEmails();
    const x = await subscriptionFixture(f);
    const ctx = new RepositoryContext(f.db, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
      userId: "alice",
    });
    const library = libraryRepository(ctx);
    const fileId = crypto.randomUUID();
    if (overwrite)
      await f.db.insert(storedFiles).values({
        id: fileId,
        organizationId: f.orgA,
        uploadedBy: "alice",
        purpose: "file",
        filename: "before.txt",
        contentType: "text/plain",
        size: 4,
        objectKey: `test/${fileId}`,
        sha256: "a".repeat(64),
      });
    const record = overwrite
      ? await library.save(
          saveFile.parse({
            requestId: crypto.randomUUID(),
            file: { type: "uploaded_file", fileId },
          }),
        )
      : await library.createFolder(
          createFolder.parse({ requestId: crypto.randomUUID(), name: "before.txt" }),
        );
    const subscription = await x.subscribe({
      scope: "record",
      recordId: record.entityId,
      groups: ["content"],
      instructions: "Report approved name changes.",
    });
    await bindObjectFields(ctx, subscription.id, {
      definitionId: record.entityType,
      expectedRevision: 0,
      fields: [{ id: "name", type: "text" }],
      conditions: [{ fieldId: "name", operator: "equals", value: "BEFORE.txt" }],
    });
    const name = "  BEFORE.txt  ";
    if (overwrite) {
      const input = saveFile.parse({
        requestId: crypto.randomUUID(),
        file: { type: "file_record", recordId: record.entityId },
        name,
        overwrite: true,
      });
      expect((await library.save(input)).entityId).toBe(record.entityId);
      await library.save(input);
    } else {
      const input = updateFileRecord.parse({
        requestId: crypto.randomUUID(),
        recordId: record.entityId,
        name,
      });
      await library.update(input);
      await library.update(input);
    }
    expect((await library.get(record.entityId)).name).toBe("BEFORE.txt");
    expect(await x.items()).toHaveLength(1);
    const activity = await x.alice.activity.list(record.entityId);
    expect(activity.items.map(({ action }) => action)).toEqual(["updated", "created"]);
    expect(activity.items[0]).toMatchObject({
      changedFields: overwrite ? [] : ["title"],
    });
    expect(activity.items[0]).not.toHaveProperty("changes");
    expect(activity.items[0]).not.toHaveProperty("objectChanges");
  });
