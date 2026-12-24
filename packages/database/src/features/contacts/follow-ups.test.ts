import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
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
