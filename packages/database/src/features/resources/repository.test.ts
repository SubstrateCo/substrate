import { createInterface } from "@substrate/contracts/interfaces/definition";
import { realtimeKeys } from "@substrate/contracts/realtime";
import { createTable, mutateRows } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { commit } from "../../core/effects";
import { member } from "../../core/organizations/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../errors";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { resourceRepository } from "./repository";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const resources = (actorEntityId = f.alice, organizationId = f.orgA) =>
  resourceRepository(new RepositoryContext(f.db, { organizationId, actorEntityId }));

test("resource management returns only root metadata and preserves the project archive-first rule", async () => {
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({
    name: "Private project",
    description: "Secret description",
  });
  await bob.tasks.create({ projectEntityId: project.entityId, title: "Secret task" });
  const admin = resources();
  expect(await rejection(f.forActor(f.alice).projects.getDetail(project.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await admin.list()).toEqual([
    { entityId: project.entityId, type: "project", name: "Private project", archived: false },
  ]);
  const input = { organizationId: f.orgA, entityId: project.entityId, type: "project" as const };
  expect(await rejection(admin.manage({ ...input, action: "delete" }))).toBeInstanceOf(
    ValidationError,
  );
  await admin.manage({ ...input, action: "archive" });
  expect(await rejection(f.forActor(f.alice).projects.getDetail(project.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await bob.projects.get(project.entityId)).archivedAt).not.toBeNull();
  await admin.manage({ ...input, action: "restore" });
  expect((await bob.projects.get(project.entityId)).archivedAt).toBeNull();
  await admin.manage({ ...input, action: "archive" });
  await admin.manage({ ...input, action: "delete" });
  expect(await admin.list()).toEqual([]);
  expect(await rejection(bob.projects.get(project.entityId))).toBeInstanceOf(AccessDeniedError);
});

test("cleanup hints the resource's readers and the admins, not every member", async () => {
  const bob = f.forActor(f.bob);
  const buyer = await bob.contacts.createContact({ displayName: "Buyer" });
  const [stage] = await bob.crm.ensurePipeline();
  const deal = await bob.crm.createDeal({
    title: "Private deal",
    contactEntityIds: [buyer.entityId],
    stageId: stage!.id,
  });
  const { hints } = await commit(f.db, (tx) =>
    resourceRepository(
      new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
    ).manage({ organizationId: f.orgA, entityId: deal.entityId, type: "deal", action: "archive" }),
  );
  const access = hints.filter((hint) => hint.domain === "access");
  expect(access).toHaveLength(2);
  expect(access).toEqual(
    expect.arrayContaining([
      { audience: realtimeKeys.actor(f.orgA, f.bob), domain: "access" },
      { audience: realtimeKeys.actor(f.orgA, f.alice), domain: "access" },
    ]),
  );
  expect(hints.some((hint) => hint.audience[0] === "organization")).toBe(false);
});

test("table and interface cleanup removes containers without granting content access or touching linked resources", async () => {
  await f.db.insert(organizationApps).values([
    { organizationId: f.orgA, appId: "tables", enabled: true },
    { organizationId: f.orgA, appId: "interfaces", enabled: true },
  ]);
  const bob = f.forActor(f.bob);
  const table = await bob.tables.create(
    createTable.parse({ requestId: crypto.randomUUID(), name: "Private tracker" }),
  );
  const written = await bob.tables.mutate(
    mutateRows.parse({
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: [{ action: "create" }],
    }),
  );
  const panel = await bob.interfaces.create(
    createInterface.parse({
      requestId: crypto.randomUUID(),
      name: "Private interface",
      definition: {
        spec: {
          root: "heading",
          elements: { heading: { type: "Heading", props: { text: "Secret" } } },
        },
      },
    }),
  );
  const alice = f.forActor(f.alice);
  expect(await rejection(alice.tables.get(table.entityId))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(alice.interfaces.get(panel.entityId))).toBeInstanceOf(AccessDeniedError);
  const admin = resources();
  expect((await admin.list()).map((row) => row.entityId).sort()).toEqual(
    [panel.entityId, table.entityId].sort(),
  );
  const input = { organizationId: f.orgA, entityId: table.entityId, type: "table" as const };
  expect(await rejection(admin.manage({ ...input, action: "archive" }))).toBeInstanceOf(
    ValidationError,
  );
  await admin.manage({ ...input, action: "delete" });
  expect(
    await rejection(bob.tables.getRow(table.entityId, written.rows[0]!.entityId)),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await bob.interfaces.get(panel.entityId)).name).toBe("Private interface");
  await admin.manage({
    organizationId: f.orgA,
    entityId: panel.entityId,
    type: "interface",
    action: "delete",
  });
  expect(await rejection(bob.interfaces.get(panel.entityId))).toBeInstanceOf(AccessDeniedError);
  expect(await admin.list()).toEqual([]);
});

test("cleanup checks live human admin authority, organization, root and type", async () => {
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Private" });
  const task = await bob.tasks.create({ projectEntityId: project.entityId, title: "Child" });
  const input = {
    organizationId: f.orgA,
    entityId: project.entityId,
    type: "project" as const,
    action: "archive" as const,
  };
  expect(await rejection(resources(f.bob).list())).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(resources(f.bob).manage(input))).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(resources(f.outsider, f.orgB).manage({ ...input, organizationId: f.orgB })),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(resources().manage({ ...input, entityId: task.entityId }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(resources().manage({ ...input, type: "deal" }))).toBeInstanceOf(
    AccessDeniedError,
  );
  const agent = await ownedAgent(f);
  expect(await rejection(resources(agent.actorId).list())).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(resources(agent.actorId).manage(input))).toBeInstanceOf(AccessDeniedError);
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  expect(await rejection(resources().manage(input))).toBeInstanceOf(AccessDeniedError);
});

test("CRM cleanup supports archive and restore, not permanent deletion", async () => {
  const bob = f.forActor(f.bob);
  const buyer = await bob.contacts.createContact({ displayName: "Buyer" });
  const [stage] = await bob.crm.ensurePipeline();
  const account = await bob.crm.createDeal({
    title: "Private deal",
    contactEntityIds: [buyer.entityId],
    stageId: stage!.id,
  });
  const input = { organizationId: f.orgA, entityId: account.entityId, type: "deal" as const };
  await resources().manage({ ...input, action: "archive" });
  expect(await resources().list()).toMatchObject([{ entityId: account.entityId, archived: true }]);
  expect(await rejection(resources().manage({ ...input, action: "delete" }))).toBeInstanceOf(
    ValidationError,
  );
  await resources().manage({ ...input, action: "restore" });
  expect(await resources().list()).toMatchObject([{ entityId: account.entityId, archived: false }]);
});
