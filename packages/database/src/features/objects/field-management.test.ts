import { columnDefinition } from "@substrate/contracts/objects/fields";

import { actors } from "../../core/actors/schema";
import { organizationApps } from "../../core/apps/schema";
import { entities } from "../../core/entities/schema";
import { objectExtensionSchemas } from "../../core/objects/extensions/schema";
import { member } from "../../core/organizations/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, AppDisabledError, ValidationError } from "../../errors";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { backendOf, untilBlockedBy } from "../../testing/locks";
import { rejection } from "../../testing/rejection";
import { provisionExtensionFields } from "./extensions/catalog";
import { changeObjectFieldAvailability } from "./field-availability";
import { readFieldManagement } from "./field-management";
import { expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

const f = setupDatabase();
const context = (actorEntityId = f.alice) =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId });
const task = { objectKey: "task" } as const;

for (const action of ["retire", "restore"] as const) {
  for (const wait of ["project", "project schema", "workspace schema"] as const) {
    const disable = wait === "project schema";
    test(`${action} rejects lost ${disable ? "actor access" : "admin role"} during ${wait} claim`, async () => {
      const alice = f.forActor(f.alice);
      const project =
        wait === "workspace schema" ? undefined : await alice.projects.create({ name: "Shared" });
      if (project) await alice.projects.share(project.entityId, f.bob, "owner");
      await f.db.update(member).set({ role: "admin" }).where(eq(member.id, "bob-a"));
      const fieldId = crypto.randomUUID();
      const scope = { ...task, projectEntityId: project?.entityId };
      await provisionExtensionFields(context(), {
        ...task,
        owner: project ? `project-task:${project.entityId}` : "workspace",
        expectedSchemaVersion: 0,
        fields: [columnDefinition.parse({ id: fieldId, name: "Estimate", type: "number" })],
      });
      if (action === "restore")
        await changeObjectFieldAvailability(context(), {
          ...scope,
          fieldId,
          action: "retire",
          expectedSchemaVersion: 1,
        });
      const before = await readFieldManagement(context(f.bob), scope);
      const { pending } = await context().transaction(async (tx) => {
        // Hold the claim row without changing its compare-and-set version.
        if (wait === "project" && project)
          await tx.db
            .update(entities)
            .set({ accessVersion: sql`${entities.accessVersion}` })
            .where(eq(entities.entityId, project.entityId));
        else
          await tx.db
            .update(objectExtensionSchemas)
            .set({ writeRevision: sql`${objectExtensionSchemas.writeRevision}` })
            .where(
              and(
                eq(objectExtensionSchemas.organizationId, f.orgA),
                eq(objectExtensionSchemas.objectKey, "task"),
              ),
            );
        const holder = await backendOf(tx.db);
        const pending = rejection(
          changeObjectFieldAvailability(context(f.bob), {
            ...scope,
            fieldId,
            action,
            expectedSchemaVersion: before.schemaVersion,
          }),
        );
        await untilBlockedBy(holder, pending);
        if (!disable)
          await tx.db.update(member).set({ role: "member" }).where(eq(member.id, "bob-a"));
        else
          await tx.db
            .update(actors)
            .set({ disabledAt: new Date() })
            .where(eq(actors.entityId, f.bob));
        return { pending };
      });
      expect(await pending).toBeInstanceOf(AccessDeniedError);
      expect(await readFieldManagement(context(), scope)).toEqual(before);
    });
  }
}

test("management lists only reversible native bindings for each object", async () => {
  for (const [objectKey, ids] of [
    ["task", ["description", "dueDate", "priority"]],
    ["project", ["description"]],
    ["contact", ["notes"]],
    ["company", ["domain", "summary", "website"]],
    ["contact_interaction", []],
  ] as const) {
    const { fields } = await readFieldManagement(context(), { objectKey });
    expect(fields.map(({ id }) => id).sort()).toEqual([...ids]);
    for (const field of fields) {
      expect(field.kind).toBe("native");
      expect(field.label.length).toBeGreaterThan(0);
      expect(field.retired).toBe(false);
    }
  }
});

test("management resolves only workspace and exact project owners and rechecks privileges on restore", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Private" });
  const other = await alice.projects.create({ name: "Other" });
  const scoped = { ...task, projectEntityId: project.entityId };
  const add = async (owner: string, expectedSchemaVersion: number) => {
    const id = crypto.randomUUID();
    await provisionExtensionFields(context(), {
      ...task,
      owner,
      expectedSchemaVersion,
      fields: [columnDefinition.parse({ id, name: "Internal", type: "text" })],
    });
    return id;
  };
  const shared = await add("workspace", 0);
  const internal = await add("internal", 1);
  const fieldId = await add(`project-task:${project.entityId}`, 2);
  const command = { ...scoped, action: "retire", fieldId, expectedSchemaVersion: 3 } as const;
  const admin = context();
  for (const target of [
    { ...command, fieldId: shared },
    { ...command, fieldId: "priority" },
    { ...command, projectEntityId: other.entityId },
    { ...command, projectEntityId: undefined },
    { ...command, projectEntityId: undefined, fieldId: internal },
  ])
    expect(await rejection(changeObjectFieldAvailability(admin, target))).toBeInstanceOf(
      ValidationError,
    );
  await changeObjectFieldAvailability(admin, command);
  expect(
    (await readFieldManagement(admin, task)).fields.filter((f) => f.kind === "extension"),
  ).toEqual([{ id: shared, label: "Internal", kind: "extension", retired: false }]);
  const hidden = await readFieldManagement(admin, scoped);
  expect(hidden).toEqual({
    ...task,
    schemaVersion: 4,
    fields: [{ id: fieldId, label: "Internal", kind: "extension", retired: true }],
  });
  const restore = {
    ...command,
    action: "restore",
    expectedSchemaVersion: hidden.schemaVersion,
  } as const;
  const bob = context(f.bob);
  await f.db.update(member).set({ role: "admin" }).where(eq(member.id, "bob-a"));
  await alice.projects.share(project.entityId, f.bob, "edit");
  expect(await rejection(readFieldManagement(bob, scoped))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(changeObjectFieldAvailability(bob, restore))).toBeInstanceOf(
    AccessDeniedError,
  );
  await alice.projects.share(project.entityId, f.bob, "owner");
  expect(await readFieldManagement(bob, scoped)).toEqual(hidden);
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "bob-a"));
  expect(await rejection(readFieldManagement(bob, scoped))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(changeObjectFieldAvailability(bob, restore))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await changeObjectFieldAvailability(admin, restore)).schemaVersion).toBe(5);
  expect((await readFieldManagement(admin, scoped)).fields[0]?.retired).toBe(false);
});

test("admin agents and disabled apps cannot read or change managed fields", async () => {
  const agent = await ownedAgent(f);
  const input = {
    ...task,
    action: "retire",
    fieldId: "priority",
    expectedSchemaVersion: 0,
  } as const;
  const actor = context(agent.actorId);
  expect(await rejection(readFieldManagement(actor, task))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(changeObjectFieldAvailability(actor, input))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f.db.update(organizationApps).set({ enabled: false });
  expect(await rejection(readFieldManagement(context(), task))).toBeInstanceOf(AppDisabledError);
  expect(await rejection(changeObjectFieldAvailability(context(), input))).toBeInstanceOf(
    AppDisabledError,
  );
});
