import {
  createInterface,
  updateInterface,
  type InterfaceDefinition,
} from "@substrate/contracts/interfaces";
import { createTable, columnDefinition } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { entities } from "../../core/entities/schema";
import { entityGrants } from "../../core/permissions/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { entityActivity } from "../activity/schema";
import { messageEntityReferences } from "../context/schema";
import { objectsRepository } from "../objects/discovery";
import { resourceRepository } from "../resources/repository";
import { interfaceRepository, requireSources } from "./repository";
import { interfaceVersions, interfaces } from "./schema";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const ctx = (actorEntityId = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, {
    organizationId,
    actorEntityId,
    userId: new Map([
      [f.alice, "alice"],
      [f.bob, "bob"],
      [f.outsider, "outsider"],
    ]).get(actorEntityId),
  });
const repo = (actorEntityId = f.alice, organizationId = f.orgA) =>
  interfaceRepository(ctx(actorEntityId, organizationId));
const definition = (sources: InterfaceDefinition["sources"] = []): InterfaceDefinition => ({
  sources,
  root: { type: "Text", props: { text: "Hello" }, children: [] },
});
const input = (sources: InterfaceDefinition["sources"] = []) =>
  createInterface.parse({
    requestId: crypto.randomUUID(),
    name: "Service overview",
    description: "Quarterly overview",
    definition: definition(sources),
  });
async function source(actorEntityId = f.alice, organizationId = f.orgA) {
  await f.db
    .insert(organizationApps)
    .values({ organizationId, appId: "tables", enabled: true })
    .onConflictDoNothing();
  const column = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Orders",
    type: "number",
  });
  const table = await f.forActor(actorEntityId, organizationId).tables.create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Orders",
      columns: [column],
    }),
  );
  return { tableId: table.entityId, columns: [column.id], key: "orders", optional: false };
}
const versions = (interfaceId: string) =>
  f.db
    .select()
    .from(interfaceVersions)
    .where(eq(interfaceVersions.interfaceEntityId, interfaceId))
    .orderBy(interfaceVersions.version);

test("authoring reads each source's authorization once and still rejects archived sources", async () => {
  const dependency = await source();
  const recorded = recordQueries();
  const reader = new RepositoryContext(recorded.db, ctx().scope);
  await requireSources(reader, definition([dependency]));
  const accesses = recorded.queries.filter(
    (query) => /^\s*select/i.test(query) && query.includes('"access_container"'),
  );
  expect(accesses).toHaveLength(1);
  await f.forActor(f.alice).tables.archive(dependency.tableId, true);
  expect(await rejection(requireSources(reader, definition([dependency])))).toMatchObject({
    message: "Restore the table first.",
  });
});

test("sharing reuses the checked interface while retaining the final owner claim", async () => {
  const first = await repo().create(input());
  const [before] = await f.db
    .select({ accessVersion: entities.accessVersion })
    .from(entities)
    .where(eq(entities.entityId, first.interfaceId));
  const recorded = recordQueries();
  const measured = interfaceRepository(new RepositoryContext(recorded.db, ctx().scope));
  expect(await measured.previewShare(first.interfaceId, f.bob)).toEqual({
    ready: true,
    missing: [],
  });
  const accessReads = () =>
    recorded.queries.filter(
      (query) => /^\s*select/i.test(query) && query.includes('"access_container"'),
    ).length;
  expect(accessReads()).toBe(1);
  recorded.queries.length = 0;
  const share = {
    requestId: crypto.randomUUID(),
    interfaceId: first.interfaceId,
    actorEntityId: f.bob,
    level: "view" as const,
  };
  expect(await measured.share(share)).toEqual({ interfaceId: first.interfaceId });
  expect(accessReads()).toBe(2);
  expect((await repo(f.bob).get(first.interfaceId)).name).toBe(first.name);
  expect(
    (await f.db.select().from(entities).where(eq(entities.entityId, first.interfaceId)))[0]!
      .accessVersion,
  ).toBe(before!.accessVersion + 1);
  await measured.share(share);
  expect(
    (
      await f.db.select().from(entityActivity).where(eq(entityActivity.entityId, first.interfaceId))
    ).filter((event) => event.action === "shared"),
  ).toHaveLength(1);
});

test("updating an interface reuses its edit authorization and retains the version claim", async () => {
  const first = await repo().create(input());
  const recorded = recordQueries();
  const measured = interfaceRepository(new RepositoryContext(recorded.db, ctx().scope));
  const update = updateInterface.parse({
    requestId: crypto.randomUUID(),
    interfaceId: first.interfaceId,
    expectedVersion: first.version,
    name: "Updated",
  });
  expect(await measured.update(update)).toMatchObject({ name: "Updated", version: 2 });
  expect(
    recorded.queries.filter(
      (query) => /^\s*select/i.test(query) && query.includes('"access_container"'),
    ),
  ).toHaveLength(1);
  expect(
    await rejection(measured.update({ ...update, requestId: crypto.randomUUID() })),
  ).toBeInstanceOf(ConflictError);
  expect(await versions(first.interfaceId)).toHaveLength(2);
});

test("Interfaces are private core records; create/update retries publish once and preserve immutable definitions", async () => {
  const create = input();
  const first = await repo().create(create);
  expect(await repo().create(create)).toEqual(first);
  expect(await repo(f.bob).list()).toEqual([]);
  expect(await rejection(repo(f.bob).get(first.interfaceId))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(repo(f.outsider, f.orgB).get(first.interfaceId))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(repo().create({ ...create, name: "Changed request" }))).toBeInstanceOf(
    ConflictError,
  );
  const change = updateInterface.parse({
    requestId: crypto.randomUUID(),
    interfaceId: first.interfaceId,
    expectedVersion: 1,
    name: "Renamed",
    definition: { sources: [], script: 'return Text("Updated")' },
  });
  const updated = await repo().update(change);
  expect(updated).toMatchObject({ name: "Renamed", description: first.description, version: 2 });
  expect(await repo().update(change)).toEqual(updated);
  expect((await versions(first.interfaceId)).map((row) => row.definition)).toEqual([
    first.definition,
    updated.definition,
  ]);
  expect(
    await rejection(repo().update({ ...change, requestId: crypto.randomUUID() })),
  ).toBeInstanceOf(ConflictError);
  expect(await versions(first.interfaceId)).toHaveLength(2);
  expect(
    (
      await f.db.select().from(entityActivity).where(eq(entityActivity.entityId, first.interfaceId))
    ).map((row) => row.action),
  ).toEqual(["created", "updated"]);
  expect(await f.forActor(f.alice).interfaces.get(first.interfaceId)).toEqual(updated);
});

test("only editors publish, revoked retries fail closed, and concurrent publishers cannot overwrite each other", async () => {
  const first = await repo().create(input());
  const grant = { entityId: first.interfaceId, actorEntityId: f.bob };
  const change = updateInterface.parse({
    requestId: crypto.randomUUID(),
    interfaceId: first.interfaceId,
    expectedVersion: 1,
    name: "By editor",
  });
  await f.forActor(f.alice).permissions.grant({ ...grant, level: "view" });
  expect(
    await rejection(f.forActor(f.alice).permissions.grant({ ...grant, level: "comment" })),
  ).toBeInstanceOf(ValidationError);
  expect(await rejection(repo(f.bob).update(change))).toBeInstanceOf(AccessDeniedError);
  await f.forActor(f.alice).permissions.grant({ ...grant, level: "edit" });
  expect((await repo(f.bob).update(change)).version).toBe(2);
  await f.forActor(f.alice).permissions.revoke(grant);
  expect(await rejection(repo(f.bob).update(change))).toBeInstanceOf(AccessDeniedError);
  const results = await Promise.allSettled(
    ["First", "Second"].map((name) =>
      repo().update(
        updateInterface.parse({
          requestId: crypto.randomUUID(),
          interfaceId: first.interfaceId,
          expectedVersion: 2,
          name,
        }),
      ),
    ),
  );
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
  expect(await versions(first.interfaceId)).toHaveLength(3);
});

test("authoring rejects hidden, foreign, archived and invalid source columns without partial publication", async () => {
  const own = await source();
  const hidden = await source(f.bob);
  const foreign = await source(f.outsider, f.orgB);
  for (const dependency of [hidden, foreign, { ...own, columns: [crypto.randomUUID()] }]) {
    expect(await rejection(repo().create(input([dependency])))).toBeInstanceOf(
      dependency.tableId === own.tableId ? ValidationError : AccessDeniedError,
    );
  }
  expect(await repo().list()).toEqual([]);
  const first = await repo().create(input([own]));
  expect(
    await rejection(
      repo().update(
        updateInterface.parse({
          requestId: crypto.randomUUID(),
          interfaceId: first.interfaceId,
          expectedVersion: 1,
          name: "Should roll back",
          definition: definition([hidden]),
        }),
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await repo().get(first.interfaceId)).toEqual(first);
  expect(await versions(first.interfaceId)).toHaveLength(1);
  await f.forActor(f.alice).tables.archive(own.tableId, true);
  expect(await rejection(repo().create(input([own])))).toBeInstanceOf(ValidationError);
});

test("sharing reviews required/optional whole-table access and never grants sources implicitly", async () => {
  const dependency = await source();
  const required = await repo().create(input([dependency]));
  expect(await repo().previewShare(required.interfaceId, f.bob)).toEqual({
    ready: false,
    missing: [{ tableId: dependency.tableId, name: "Orders", optional: false, canGrant: true }],
  });
  const share = {
    requestId: crypto.randomUUID(),
    interfaceId: required.interfaceId,
    actorEntityId: f.bob,
    level: "view" as const,
  };
  expect(await rejection(repo().share(share))).toBeInstanceOf(ValidationError);
  expect(await repo(f.bob).list()).toEqual([]);
  const optional = await repo().create(input([{ ...dependency, optional: true }]));
  expect((await repo().previewShare(optional.interfaceId, f.bob)).ready).toBe(true);
  await repo().share({
    ...share,
    requestId: crypto.randomUUID(),
    interfaceId: optional.interfaceId,
  });
  expect((await repo(f.bob).get(optional.interfaceId)).interfaceId).toBe(optional.interfaceId);
  expect(await rejection(f.forActor(f.bob).tables.get(dependency.tableId))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f
    .forActor(f.alice)
    .permissions.grant({ entityId: dependency.tableId, actorEntityId: f.bob, level: "view" });
  expect(await repo().previewShare(required.interfaceId, f.bob)).toEqual({
    ready: true,
    missing: [],
  });
  await repo().share(share);
  await repo().share(share);
  expect((await repo(f.bob).get(required.interfaceId)).interfaceId).toBe(required.interfaceId);
  expect(await rejection(repo(f.bob).previewShare(required.interfaceId, f.alice))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(repo().previewShare(required.interfaceId, f.outsider))).toBeInstanceOf(
    AccessDeniedError,
  );
  const agent = await ownedAgent(f, "bob");
  expect(await rejection(repo().previewShare(required.interfaceId, agent.actorId))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("sharing review cannot offer a grant for an archived source table", async () => {
  const dependency = await source();
  const first = await repo().create(input([dependency]));
  await f.forActor(f.alice).tables.archive(dependency.tableId, true);
  expect(await repo().previewShare(first.interfaceId, f.bob)).toEqual({
    ready: false,
    missing: [{ tableId: dependency.tableId, name: "Orders", optional: false, canGrant: false }],
  });
});

test("sharing review redacts source metadata once the author loses access", async () => {
  const dependency = await source(f.bob);
  await f
    .forActor(f.bob)
    .permissions.grant({ entityId: dependency.tableId, actorEntityId: f.alice, level: "view" });
  const first = await repo().create(input([dependency]));
  await f
    .forActor(f.bob)
    .permissions.revoke({ entityId: dependency.tableId, actorEntityId: f.alice });
  expect(await repo().previewShare(first.interfaceId, f.bob)).toEqual({
    ready: false,
    missing: [{ tableId: null, name: null, optional: false, canGrant: false }],
  });
});

test("message provenance is structured and invalid provenance rolls back the entire create", async () => {
  const chat = f.messaging("alice");
  const channel = await chat.createConversation({ kind: "channel", name: "Source" });
  const message = await chat.sendMessage(channel.id, "Create a service overview");
  const first = await repo().create({ ...input(), sourceMessageId: message.id });
  expect(
    await f.db
      .select()
      .from(messageEntityReferences)
      .where(eq(messageEntityReferences.entityId, first.interfaceId)),
  ).toMatchObject([{ messageId: message.id, purpose: "source", entityType: "interface" }]);
  expect(
    await rejection(repo().create({ ...input(), sourceMessageId: crypto.randomUUID() })),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await repo().list()).toHaveLength(1);
  expect(await f.db.select().from(interfaceVersions)).toHaveLength(1);
});

test("source context and backlinks follow the current definition and check both ends", async () => {
  const dependency = await source();
  const first = await repo().create(input([dependency]));
  const structure = async (id: string, userId = "alice") =>
    (await f.context(userId).related(id, { group: "structure" })).structure!.items;
  expect(await structure(first.interfaceId)).toMatchObject([
    { entityId: dependency.tableId, relation: "source_table" },
  ]);
  expect(await structure(dependency.tableId)).toMatchObject([
    { entityId: first.interfaceId, relation: "used_by_interface" },
  ]);
  await f
    .forActor(f.alice)
    .permissions.grant({ entityId: first.interfaceId, actorEntityId: f.bob, level: "view" });
  expect(await structure(first.interfaceId, "bob")).toEqual([]);
  await repo().update(
    updateInterface.parse({
      requestId: crypto.randomUUID(),
      interfaceId: first.interfaceId,
      expectedVersion: 1,
      definition: definition(),
    }),
  );
  expect(await structure(first.interfaceId)).toEqual([]);
  expect(await structure(dependency.tableId)).toEqual([]);
});

test("archive/delete use shared lifecycle; admin cleanup has no content access; metadata is discoverable", async () => {
  const first = await repo(f.bob).create(input());
  const admin = resourceRepository(ctx());
  expect(await rejection(repo().get(first.interfaceId))).toBeInstanceOf(AccessDeniedError);
  await admin.manage({
    organizationId: f.orgA,
    type: "interface",
    entityId: first.interfaceId,
    action: "archive",
  });
  expect(
    await rejection(
      repo(f.bob).update(
        updateInterface.parse({
          requestId: crypto.randomUUID(),
          interfaceId: first.interfaceId,
          expectedVersion: 1,
          name: "Archived",
        }),
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  await repo(f.bob).archive(first.interfaceId, false);
  const object = await objectsRepository(ctx()).get({ kind: "builtin", key: "interface" });
  expect(object.fields.map((field) => field.id)).toEqual(["name", "description", "version"]);
  expect(
    object.fields.every(
      (field) => field.protected && field.operations.every((operation) => operation === "read"),
    ),
  ).toBe(true);
  expect(await rejection(repo(f.bob).delete(first.interfaceId))).toMatchObject({
    message: "Archive the interface first.",
  });
  await repo(f.bob).archive(first.interfaceId, true);
  await repo(f.bob).delete(first.interfaceId);
  expect(await rejection(repo(f.bob).get(first.interfaceId))).toBeInstanceOf(AccessDeniedError);
  expect(
    await f.db.select().from(interfaces).where(eq(interfaces.entityId, first.interfaceId)),
  ).toHaveLength(1);
  expect(
    await f.db
      .select()
      .from(entityGrants)
      .where(
        and(eq(entityGrants.entityId, first.interfaceId), eq(entityGrants.actorEntityId, f.bob)),
      ),
  ).toHaveLength(1);
  expect(
    (await f.db.select().from(entities).where(eq(entities.entityId, first.interfaceId)))[0]!
      .deletedAt,
  ).not.toBeNull();
});
