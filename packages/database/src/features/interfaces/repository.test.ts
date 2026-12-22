import { createInterface, updateInterface } from "@substrate/contracts/interfaces/definition";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, AppDisabledError, ConflictError, ValidationError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { interfacesRepository } from "./repository";
import { interfaces } from "./schema";
import { beforeEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import type { z } from "zod";

const f = setupDatabase();
const as = (actorEntityId: string) =>
  interfacesRepository(new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId }));
const definition = (text = "Pipeline") => ({
  spec: {
    root: "page",
    elements: {
      page: { type: "Stack", children: ["title"] },
      title: { type: "Heading", props: { text } },
    },
  },
});
const created = (name = "Pipeline board") =>
  as(f.alice).create(
    createInterface.parse({ requestId: crypto.randomUUID(), name, definition: definition() }),
  );
const update = (
  interfaceId: string,
  expectedVersion: number,
  changes: Pick<z.input<typeof updateInterface>, "name" | "definition">,
) =>
  as(f.alice).update(
    updateInterface.parse({
      requestId: crypto.randomUUID(),
      interfaceId,
      expectedVersion,
      ...changes,
    }),
  );

beforeEach(async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "interfaces", enabled: true });
  await f.verifyEmails();
});

test("creating an interface publishes version 1, makes the creator its owner and replays a retry", async () => {
  const input = createInterface.parse({
    requestId: crypto.randomUUID(),
    name: "Pipeline board",
    definition: definition(),
  });
  const first = await as(f.alice).create(input);
  expect(first).toMatchObject({ name: "Pipeline board", version: 1, level: "owner" });
  expect(first.definition.spec.elements.title?.props).toEqual({ text: "Pipeline" });
  expect((await as(f.alice).create(input)).entityId).toBe(first.entityId);
  expect(await f.db.select().from(interfaces)).toHaveLength(1);
});

test("an invalid definition is refused with every problem and stores nothing", async () => {
  const error = await rejection(
    as(f.alice).create(
      createInterface.parse({
        requestId: crypto.randomUUID(),
        name: "Broken",
        definition: {
          spec: {
            root: "page",
            elements: { page: { type: "Hero" }, extra: { type: "Separator" } },
          },
        },
      }),
    ),
  );
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toContain("spec.elements.page.type");
  expect(error.message).toContain("spec.elements.extra");
  expect(await f.db.select().from(interfaces)).toHaveLength(0);
});

test("an update publishes a new version, keeps omitted fields and refuses a stale version", async () => {
  const first = await created();
  const renamed = await update(first.entityId, 1, { name: "Orders board" });
  expect(renamed).toMatchObject({ name: "Orders board", version: 2 });
  expect(renamed.definition).toEqual(first.definition);
  const changed = await update(first.entityId, 2, { definition: definition("Orders") });
  expect(changed.definition.spec.elements.title?.props).toEqual({ text: "Orders" });
  expect(
    await rejection(update(first.entityId, 2, { definition: definition("Lost edit") })),
  ).toBeInstanceOf(ConflictError);
  expect((await as(f.alice).get(first.entityId)).definition).toEqual(changed.definition);
  await as(f.alice).requireVersion(first.entityId, 1);
});

test("a person reaches an interface only through a grant, and view access cannot publish", async () => {
  const board = await created();
  expect(await as(f.bob).list()).toEqual([]);
  expect(await rejection(as(f.bob).get(board.entityId))).toBeInstanceOf(AccessDeniedError);
  await as(f.alice).share({
    requestId: crypto.randomUUID(),
    interfaceId: board.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect((await as(f.bob).list()).map((item) => item.entityId)).toEqual([board.entityId]);
  expect((await as(f.bob).get(board.entityId)).level).toBe("view");
  expect(
    await rejection(
      as(f.bob).update(
        updateInterface.parse({
          requestId: crypto.randomUUID(),
          interfaceId: board.entityId,
          expectedVersion: 1,
          name: "Taken over",
        }),
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(
      as(f.bob).share({
        requestId: crypto.randomUUID(),
        interfaceId: board.entityId,
        actorEntityId: f.bob,
        level: "owner",
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("only an owner deletes an interface, and every reader loses it", async () => {
  const board = await created();
  await as(f.alice).share({
    requestId: crypto.randomUUID(),
    interfaceId: board.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  expect(await rejection(as(f.bob).delete(board.entityId))).toBeInstanceOf(AccessDeniedError);
  expect((await as(f.bob).get(board.entityId)).entityId).toBe(board.entityId);
  await as(f.alice).delete(board.entityId);
  for (const actor of [f.alice, f.bob]) {
    expect(await as(actor).list()).toEqual([]);
    expect(await rejection(as(actor).get(board.entityId))).toBeInstanceOf(AccessDeniedError);
  }
});

test("publishing tells the interface's open viewers to reload it", async () => {
  const board = await created();
  const committed = await (
    await f.forSession("alice")
  ).interfaces.update(
    updateInterface.parse({
      requestId: crypto.randomUUID(),
      interfaceId: board.entityId,
      expectedVersion: 1,
      name: "Renamed",
    }),
  );
  expect(committed.hints).toContainEqual({
    audience: realtimeKeys.entity(f.orgA, board.entityId),
    domain: "interfaces",
    entityId: board.entityId,
  });
});

test("a disabled Interfaces app blocks listing and creating", async () => {
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(eq(organizationApps.appId, "interfaces"));
  expect(await rejection(as(f.alice).list())).toBeInstanceOf(AppDisabledError);
  expect(await rejection(created())).toBeInstanceOf(AppDisabledError);
});
