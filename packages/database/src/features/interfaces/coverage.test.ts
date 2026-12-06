import { createInterface, shareInterface } from "@substrate/contracts/interfaces/definition";
import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { organizationApps } from "../../core/apps/schema";
import { setupDatabase } from "../../testing/database/database";
import { beforeEach, expect, test } from "bun:test";

/**
 * The web keeps interface reads fresh while realtime is live (`queries/realtime/stale-time.ts`),
 * trusting that every write below hints the interface's readers. A new write method fails the
 * first test until its hint is checked here and the list grows.
 */
const reads = ["get", "list", "people", "requireVersion"];
const hintedWrites = ["create", "delete", "share", "update"];

const f = setupDatabase();

beforeEach(async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "interfaces", enabled: true });
  await f.verifyEmails();
});

const definition = {
  spec: { root: "page", elements: { page: { type: "Stack", children: [] } } },
};

test("every interface write is one whose hints are checked", async () => {
  const repository = (await f.forSession("alice")).interfaces;
  const writes = Object.keys(repository).filter((name) => !reads.includes(name));
  expect(writes.sort()).toEqual(hintedWrites);
});

test("creating, sharing and deleting an interface hint its readers", async () => {
  const repository = (await f.forSession("alice")).interfaces;
  const created = await repository.create(
    createInterface.parse({ requestId: crypto.randomUUID(), name: "Board", definition }),
  );
  const interfaceId = created.result.entityId;
  const changed: RealtimeHint = {
    audience: realtimeKeys.entity(f.orgA, interfaceId),
    domain: "interfaces",
    entityId: interfaceId,
  };
  expect(created.hints).toContainEqual(changed);
  const shared = await repository.share(
    shareInterface.parse({
      requestId: crypto.randomUUID(),
      interfaceId,
      actorEntityId: f.bob,
      level: "view",
    }),
  );
  // The new reader learns through the access hint; current readers through the interface hint.
  expect(shared.hints).toContainEqual(changed);
  expect(shared.hints).toContainEqual({
    audience: realtimeKeys.actor(f.orgA, f.bob),
    domain: "access",
  });
  // A deleted interface has no readers left: each reader hears that access changed.
  const deleted = await repository.delete(interfaceId);
  for (const actor of [f.alice, f.bob])
    expect(deleted.hints).toContainEqual({
      audience: realtimeKeys.actor(f.orgA, actor),
      domain: "access",
    });
});
