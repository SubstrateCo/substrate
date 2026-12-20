import { createFolder, updateFileRecord } from "@substrate/contracts/files/library";

import { RepositoryContext } from "../../../../core/repository-context";
import { entityActivity } from "../../../../schema";
import { subscriptionFixture } from "../../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../../testing/database/database";
import { libraryRepository } from "../../../files/library/library";
import { bindObjectFields } from "../object-bindings";
import { subscriptionEventBodies } from "./delivery";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const context = () =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice, userId: "alice" });

async function fixture() {
  await f.verifyEmails();
  const x = await subscriptionFixture(f);
  const files = libraryRepository(context());
  const folder = await files.createFolder(
    createFolder.parse({ requestId: crypto.randomUUID(), name: "Before" }),
  );
  const rename = () =>
    files.update(
      updateFileRecord.parse({
        requestId: crypto.randomUUID(),
        recordId: folder.entityId,
        name: "After",
      }),
    );
  return { ...x, folder, rename };
}

test("ordinary file title watches keep historical filters and delivery envelopes", async () => {
  const x = await fixture();
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.folder.entityId,
    groups: ["content"],
    changedFields: ["title"],
    instructions: "Report renames.",
  });
  await x.rename();
  const [item] = await x.items();
  if (item?.sourceRef.source !== "subscription_event")
    throw new Error("Missing subscription event.");
  const [audit] = await f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.id, item.sourceRef.activityIds[0]!));
  expect(audit).toMatchObject({ action: "updated", changedFields: ["title"] });
  expect(item!.sourceRef).toMatchObject({
    source: "subscription_event",
    subscriptionId: subscription.id,
    activityIds: [audit!.id],
    messageIds: [],
  });
  const bodies = await subscriptionEventBodies(f.db, [item!]);
  expect(bodies.get(item!.id)).toContain(
    `file_folder ${x.folder.entityId}: Updated record (Title)`,
  );
});

test("explicit Files name bindings match native title audits", async () => {
  const x = await fixture();
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.folder.entityId,
    groups: ["content"],
    changedFields: ["title"],
    instructions: "Report approved name changes.",
  });
  await bindObjectFields(context(), subscription.id, {
    definitionId: "file_folder",
    expectedRevision: 0,
    fields: [{ id: "name", type: "text" }],
  });
  await x.rename();
  const items = await x.items();
  expect(items).toHaveLength(1);
  expect(items[0]!.sourceRef).toMatchObject({ subscriptionId: subscription.id });
});

test("stable field aliases do not expand an ordinary watch's historical name filter", async () => {
  const x = await fixture();
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.folder.entityId,
    groups: ["content"],
    changedFields: ["name"],
    instructions: "Keep historical matching.",
  });
  await x.rename();
  expect(await x.items()).toEqual([]);
  expect(await x.reload(subscription)).toMatchObject({ status: "active", eventsMatched: 0 });
});
