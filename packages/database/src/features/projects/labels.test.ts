import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { ActorRepositories } from "../../repositories";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("a label-only edit preserves project content and records only label activity", async () => {
  const r = f.forActor(f.alice);
  const project = await r.projects.create({ name: "Launch", description: "Keep this" });
  await r.projects.update(project.entityId, {
    taskLabelChanges: { add: [{ name: "Bug", color: "#ef4444" }] },
  });
  expect(await r.projects.get(project.entityId)).toMatchObject({
    name: "Launch",
    description: "Keep this",
    taskLabels: [{ name: "Bug" }],
  });
  const activity = await r.activity.list(project.entityId);
  expect(activity.items.map((item) => item.action).sort()).toEqual(["created", "labels_changed"]);
});

test("project field updates with unchanged labels use one access boundary within seven queries", async () => {
  const r = f.forActor(f.alice);
  const project = await r.projects.create({
    name: "Labels",
    taskLabels: [{ name: "Bug", color: "#ef4444" }],
  });
  const { db, queries } = recordQueries();
  const repos = new ActorRepositories(db, { organizationId: f.orgA, actorEntityId: f.alice });
  const updated = await repos.transaction((tx) =>
    tx.projects.update(project.entityId, {
      name: "Renamed",
      description: "New scope",
      taskLabelChanges: { update: [{ id: project.taskLabels[0]!.id, name: "Bug" }] },
    }),
  );
  expect(updated.result).toMatchObject({
    name: "Renamed",
    description: "New scope",
    taskLabels: project.taskLabels,
  });
  expect(updated.hints.length).toBeGreaterThan(0);
  expect(queries.length).toBeLessThanOrEqual(7);

  queries.length = 0;
  const unchanged = await repos.transaction((tx) =>
    tx.projects.update(project.entityId, {
      name: "Renamed",
      description: "New scope",
      taskLabelChanges: { update: [{ id: project.taskLabels[0]!.id, name: "Bug" }] },
    }),
  );
  expect(unchanged.result).toMatchObject(updated.result);
  expect(unchanged.hints).toEqual([]);
  expect(queries.length).toBeLessThanOrEqual(7);
});

test("project fields, labels and task label removals roll back together", async () => {
  const r = f.forActor(f.alice);
  const project = await r.projects.create({
    name: "Labels",
    description: "Original scope",
    taskLabels: [{ name: "Bug", color: "#ef4444" }],
  });
  const labelId = project.taskLabels[0]!.id;
  const task = await r.tasks.create({
    projectEntityId: project.entityId,
    title: "Fix it",
    labelIds: [labelId],
  });
  const abort = new Error("Abort project update");
  expect(
    await rejection(
      r.transaction(async (tx) => {
        await tx.projects.update(project.entityId, {
          name: "Renamed",
          description: "New scope",
          taskLabelChanges: { remove: [labelId] },
        });
        throw abort;
      }),
    ),
  ).toBe(abort);
  expect(await r.projects.get(project.entityId)).toMatchObject({
    name: project.name,
    description: project.description,
    taskLabels: project.taskLabels,
  });
  expect((await r.tasks.get(task.entityId)).labelIds).toEqual([labelId]);
});

test("project labels keep their identity through rename and are removed from archived tasks", async () => {
  const r = f.forActor(f.alice);
  const project = await r.projects.create({
    name: "Labels",
    taskLabels: [{ name: "Bug", color: "#ef4444" }],
  });
  const label = project.taskLabels[0]!;
  const task = await r.tasks.create({
    projectEntityId: project.entityId,
    title: "Fix it",
    labelIds: [label.id],
  });
  await r.tasks.setArchived(task.entityId, true);
  const renamed = await r.projects.update(project.entityId, {
    name: "Renamed",
    description: "New scope",
    taskLabelChanges: { update: [{ id: label.id, name: "Defect" }] },
  });
  expect(renamed).toMatchObject({
    name: "Renamed",
    description: "New scope",
    taskLabels: [{ ...label, name: "Defect" }],
  });
  expect((await r.tasks.get(task.entityId)).labelIds).toEqual([label.id]);
  await r.projects.update(project.entityId, {
    name: project.name,
    description: "",
    taskLabelChanges: { remove: [label.id] },
  });
  expect((await r.projects.get(project.entityId)).taskLabels).toEqual([]);
  expect((await r.tasks.get(task.entityId)).labelIds).toEqual([]);
});

test("task labels validate project membership and replace only when supplied", async () => {
  const r = f.forActor(f.alice);
  const project = await r.projects.create({
    name: "Labels",
    taskLabels: [{ name: "Bug", color: "#ef4444" }],
  });
  const labelId = project.taskLabels[0]!.id;
  const task = await r.tasks.create({
    projectEntityId: project.entityId,
    title: "Fix it",
    labelIds: [labelId],
  });
  expect((await r.tasks.update(task.entityId, { title: "Fix this" })).labelIds).toEqual([labelId]);
  for (const labelIds of [[crypto.randomUUID()], [labelId, labelId]])
    expect(await rejection(r.tasks.update(task.entityId, { labelIds }))).toBeInstanceOf(
      ValidationError,
    );
  expect((await r.tasks.get(task.entityId)).labelIds).toEqual([labelId]);
  expect((await r.tasks.update(task.entityId, { labelIds: [] })).labelIds).toEqual([]);
  const other = await r.projects.create({ name: "Other" });
  expect(
    await rejection(
      r.tasks.create({ projectEntityId: other.entityId, title: "Bad", labelIds: [labelId] }),
    ),
  ).toBeInstanceOf(ValidationError);
});

test("moving to another project clears labels on the whole subtree, but reparenting keeps them", async () => {
  const r = f.forActor(f.alice);
  const from = await r.projects.create({
    name: "From",
    taskLabels: [{ name: "Bug", color: "#ef4444" }],
  });
  const to = await r.projects.create({ name: "To" });
  const labelIds = [from.taskLabels[0]!.id];
  const root = await r.tasks.create({ projectEntityId: from.entityId, title: "Root", labelIds });
  const child = await r.tasks.create({
    projectEntityId: from.entityId,
    title: "Child",
    parentTaskEntityId: root.entityId,
    labelIds,
  });
  await r.tasks.move(child.entityId, from.entityId, from.entityId, null);
  expect((await r.tasks.get(child.entityId)).labelIds).toEqual(labelIds);
  await r.tasks.move(child.entityId, from.entityId, from.entityId, root.entityId);
  await r.tasks.move(root.entityId, from.entityId, to.entityId, null);
  for (const id of [root.entityId, child.entityId])
    expect((await r.tasks.get(id)).labelIds).toEqual([]);
});

test("label catalogs reject duplicate names and invalid operations without changing the project", async () => {
  const r = f.forActor(f.alice);
  const project = await r.projects.create({
    name: "Labels",
    taskLabels: [{ name: "Bug", color: "#ef4444" }],
  });
  for (const taskLabelChanges of [
    { add: [{ name: " bug ", color: "#000000" }] },
    { add: [{ name: "Other", color: "red" }] },
    { update: [{ id: crypto.randomUUID(), name: "Missing" }] },
    { remove: [crypto.randomUUID()] },
  ]) {
    expect(
      await rejection(
        r.projects.update(project.entityId, {
          name: "Must roll back",
          description: "",
          taskLabelChanges,
        }),
      ),
    ).toBeInstanceOf(ValidationError);
    expect(await r.projects.get(project.entityId)).toMatchObject({
      name: "Labels",
      taskLabels: project.taskLabels,
    });
  }
});

test("managing labels requires edit access and an unarchived project", async () => {
  const r = f.forActor(f.alice);
  const project = await r.projects.create({ name: "Labels" });
  const update = () => ({
    name: "Labels",
    description: "",
    taskLabelChanges: { add: [{ name: "Bug", color: "#ef4444" }] },
  });
  await r.permissions.grant({ entityId: project.entityId, actorEntityId: f.bob, level: "view" });
  expect(
    await rejection(f.forActor(f.bob).projects.update(project.entityId, update())),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(f.forActor(f.outsider, f.orgB).projects.update(project.entityId, update())),
  ).toBeInstanceOf(AccessDeniedError);
  await r.projects.archive(project.entityId);
  expect(await rejection(r.projects.update(project.entityId, update()))).toBeInstanceOf(
    ValidationError,
  );
});

test("concurrent catalog removal and task selection cannot leave a dangling label", async () => {
  const r = f.forActor(f.alice);
  const project = await r.projects.create({
    name: "Labels",
    taskLabels: [{ name: "Bug", color: "#ef4444" }],
  });
  const labelId = project.taskLabels[0]!.id;
  const task = await r.tasks.create({ projectEntityId: project.entityId, title: "Task" });
  const results = await Promise.allSettled([
    r.projects.update(project.entityId, {
      name: "Labels",
      description: "",
      taskLabelChanges: { remove: [labelId] },
    }),
    r.tasks.update(task.entityId, { labelIds: [labelId] }),
  ]);
  expect(results.some((result) => result.status === "fulfilled")).toBe(true);
  for (const result of results)
    if (result.status === "rejected")
      expect([ConflictError, ValidationError]).toContain(result.reason.constructor);
  const catalog = (await r.projects.get(project.entityId)).taskLabels.map((label) => label.id);
  expect((await r.tasks.get(task.entityId)).labelIds.every((id) => catalog.includes(id))).toBe(
    true,
  );
});

test("concurrent label additions preserve both edits or return a conflict", async () => {
  const r = f.forActor(f.alice);
  const project = await r.projects.create({ name: "Labels" });
  const add = (name: string) =>
    r.projects.update(project.entityId, {
      name: project.name,
      description: "",
      taskLabelChanges: { add: [{ name, color: "#000000" }] },
    });
  const results = await Promise.allSettled([add("Bug"), add("Review")]);
  const names = (await r.projects.get(project.entityId)).taskLabels.map((label) => label.name);
  for (const [index, result] of results.entries())
    if (result.status === "fulfilled") expect(names).toContain(["Bug", "Review"][index]!);
    else expect(result.reason).toBeInstanceOf(ConflictError);
  expect(names.length).toBe(results.filter((result) => result.status === "fulfilled").length);
});
