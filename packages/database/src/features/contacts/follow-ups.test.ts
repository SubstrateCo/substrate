import { RepositoryContext } from "../../core/repository-context";
import { wordPrefixQuery } from "../../core/search/matching";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { searchRecords } from "../context/records/search";
import { expect, test } from "bun:test";

const f = setupDatabase();
test("follow-up destinations require active project edit access, including after a downgrade", async () => {
  const owner = f.forActor(f.bob);
  const viewer = f.forActor(f.alice);
  const contact = await viewer.contacts.create({ displayName: "Buyer" });
  const project = await owner.projects.create({ name: "Private sales" });
  const grant = { entityId: project.entityId, actorEntityId: f.alice };
  const list = () => viewer.projects.taskDestinations();
  expect(await list()).toEqual([]);
  await owner.permissions.grant({ ...grant, level: "edit" });
  expect(await list()).toEqual([{ entityId: project.entityId, name: project.name }]);
  await owner.permissions.grant({ ...grant, level: "view" });
  expect(await list()).toEqual([]);
  expect(
    await rejection(
      viewer.contactRecords.createFollowUp({
        entityId: contact.entityId,
        projectEntityId: project.entityId,
        requestId: crypto.randomUUID(),
        title: "Follow up",
        consentToTaskAudience: true,
      }),
    ),
  ).toMatchObject({ name: "AccessDeniedError" });
  expect((await owner.projects.getDetail(project.entityId)).tasks).toEqual([]);
  await owner.projects.archive(project.entityId);
  expect(await owner.projects.taskDestinations()).toEqual([]);
});

test("workspace follow-ups respect view, edit and caller app settings in record search", async () => {
  const a = f.forActor(f.alice);
  const b = f.forActor(f.bob);
  const contact = await a.contacts.create({ displayName: "Buyer" });
  const visible = [];
  for (const audience of ["private", "workspace_view", "workspace_edit"] as const) {
    const project = await a.projects.create({ name: audience, audience });
    const input = {
      entityId: contact.entityId,
      projectEntityId: project.entityId,
      requestId: crypto.randomUUID(),
      title: "Call buyer",
      consentToTaskAudience: true as const,
    };
    if (audience !== "workspace_edit")
      expect(await rejection(b.contactRecords.createFollowUp(input))).toMatchObject({
        name: "AccessDeniedError",
      });
    const task = await (audience === "workspace_edit" ? b : a).contactRecords.createFollowUp(input);
    if (audience !== "private") visible.push(task.entityId);
  }
  expect(
    (await b.contactRecords.followUps(contact.entityId)).tasks.map((t) => t.entityId).sort(),
  ).toEqual(visible.sort());
  const agent = await ownedAgent(f, "bob");
  for (const disabledApps of [[], ["tasks"]] as const) {
    const ctx = new RepositoryContext(f.db, {
      organizationId: f.orgA,
      actorEntityId: agent.actorId,
      disabledApps,
    });
    const rows = await searchRecords(ctx, {
      types: ["task"],
      query: "Call",
      words: wordPrefixQuery("Call"),
      match: "content",
      order: { by: "id" },
      limit: 10,
    });
    expect(rows.map((r) => r.id).sort()).toEqual(disabledApps.length ? [] : visible);
  }
});

test("Follow-ups reject another owner's agent without creating a task", async () => {
  const agent = await ownedAgent(f, "bob");
  const a = f.forActor(f.alice);
  const project = await a.projects.create({ name: "Sales" });
  const contact = await a.contacts.create({ displayName: "Buyer" });
  expect(
    await rejection(
      a.contactRecords.createFollowUp({
        entityId: contact.entityId,
        projectEntityId: project.entityId,
        requestId: crypto.randomUUID(),
        title: "Call buyer",
        assigneeActorEntityId: agent.actorId,
        consentToTaskAudience: true,
      }),
    ),
  ).toMatchObject({ name: "AccessDeniedError" });
  expect((await a.contactRecords.followUps(contact.entityId)).tasks).toEqual([]);
  expect((await a.projects.getDetail(project.entityId)).tasks).toEqual([]);
});

test("follow-up reuses the task, preserves provenance and derives date-only next action", async () => {
  const a = f.forActor(f.alice);
  const project = await a.projects.create({ name: "Sales" });
  const contact = await a.contacts.create({ displayName: "Buyer" });
  const input = {
    entityId: contact.entityId,
    projectEntityId: project.entityId,
    requestId: crypto.randomUUID(),
    title: "Call buyer",
    dueDate: "2026-11-13",
    consentToTaskAudience: true as const,
  };
  const [first, replay] = await Promise.all([
    a.contactRecords.createFollowUp(input),
    a.contactRecords.createFollowUp(input),
  ]);
  expect(first.entityId).toBe(replay.entityId);
  expect((await a.contactRecords.followUps(contact.entityId)).nextAction?.dueDate).toBe(
    "2026-11-13",
  );
  await a.tasks.update(first.entityId, { dueDate: "2026-11-12" }, project.entityId);
  expect((await a.contactRecords.followUps(contact.entityId)).nextAction?.entityId).toBe(
    first.entityId,
  );
  expect((await a.contactRecords.followUps(contact.entityId)).nextAction?.dueDate).toBe(
    "2026-11-12",
  );
  expect((await f.forActor(f.bob).contactRecords.followUps(contact.entityId)).tasks).toEqual([]);
  await a.tasks.update(first.entityId, { status: "completed" }, project.entityId);
  expect((await a.contactRecords.followUps(contact.entityId)).nextAction).toBeNull();
  expect(await a.contactInteractions.listForContact(contact.entityId)).toEqual([]);
  expect(
    await rejection(a.contactRecords.createFollowUp({ ...input, title: "Changed retry" })),
  ).toMatchObject({ name: "ConflictError" });
});

test("a follow-up is created from its record, and a task a person linked is not a follow-up", async () => {
  const a = f.forActor(f.alice);
  const project = await a.projects.create({ name: "Sales" });
  const contact = await a.contacts.create({ displayName: "Buyer" });
  const followUp = await a.contactRecords.createFollowUp({
    entityId: contact.entityId,
    projectEntityId: project.entityId,
    requestId: crypto.randomUUID(),
    title: "Call buyer",
    consentToTaskAudience: true,
  });
  const linked = await a.tasks.create({ projectEntityId: project.entityId, title: "Related" });
  await a.links.create({ entityId: linked.entityId, otherEntityId: contact.entityId });
  expect(
    (await a.contactRecords.followUps(contact.entityId)).tasks.map((task) => task.entityId),
  ).toEqual([followUp.entityId]);
  expect(
    (await a.links.list(followUp.entityId)).map(
      ({ sourceEntityId, targetEntityId, relationType }) => ({
        sourceEntityId,
        targetEntityId,
        relationType,
      }),
    ),
  ).toEqual([
    {
      sourceEntityId: followUp.entityId,
      targetEntityId: contact.entityId,
      relationType: "created_from",
    },
  ]);
});

test("inaccessible project rejects the whole follow-up", async () => {
  const a = f.forActor(f.alice);
  const b = f.forActor(f.bob);
  const contact = await b.contacts.create({ displayName: "Buyer" });
  const project = await a.projects.create({ name: "Private sales" });
  expect(
    await rejection(
      b.contactRecords.createFollowUp({
        entityId: contact.entityId,
        projectEntityId: project.entityId,
        requestId: crypto.randomUUID(),
        title: "Follow up",
        consentToTaskAudience: true,
      }),
    ),
  ).toMatchObject({ name: "AccessDeniedError" });
  expect((await b.contactRecords.followUps(contact.entityId)).tasks).toEqual([]);
});
