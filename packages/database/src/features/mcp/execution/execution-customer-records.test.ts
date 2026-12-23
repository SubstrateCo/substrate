import { AccessDeniedError, ValidationError } from "../../../errors";
import { entities, member } from "../../../schema";
import { executionFixture } from "../../../testing/agent-work/execution";
import { detail } from "../../../testing/agent-work/mcp";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const { fixture } = executionFixture(f);

test("Company follow-up tools use existing project tasks and expose permission-filtered core links", async () => {
  const { call, project } = await fixture();
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "alice-a"));
  const alice = f.forActor(f.alice);
  const account = (
    await call("create_companies", {
      requestId: crypto.randomUUID(),
      records: [{ name: "Customer" }],
    })
  ).records[0]!.detail;
  const hidden = await f.forActor(f.bob).projects.create({ name: "Hidden" });
  await f
    .forActor(f.bob)
    .permissions.grant({ entityId: hidden.entityId, actorEntityId: f.alice, level: "view" });
  await alice.links.create({ entityId: account.record.entityId, otherEntityId: hidden.entityId });
  await f.forActor(f.bob).permissions.revoke({ entityId: hidden.entityId, actorEntityId: f.alice });
  const input = {
    requestId: crypto.randomUUID(),
    records: [
      {
        projectId: project.entityId,
        title: "Call buyer",
        dueDate: "2026-11-20",
        sourceRecordId: account.record.entityId,
      },
    ],
  };
  const task = (await call("create_tasks", input)).records[0]!.detail;
  expect(task.project.id).toBe(project.entityId);
  expect(task.dueDate).toBe("2026-11-20");
  expect((await call("create_tasks", input)).records[0]!.detail).toEqual(task);
  const { linked } = detail(
    "company",
    await call("get_record", { recordId: account.record.entityId }),
  );
  expect(linked.records).toMatchObject([
    // The follow-up was created from the company, so it points at the company.
    { type: "task", id: task.id, relation: "created_from", direction: "incoming" },
  ]);
  expect(linked).toMatchObject({ recordCount: 1 });
  expect(
    detail("task", await call("get_record", { recordId: task.id })).linked.records,
  ).toMatchObject([
    {
      type: "company",
      id: account.record.entityId,
      relation: "created_from",
      direction: "outgoing",
    },
  ]);
  expect(await rejection(call("get_record", { recordId: hidden.entityId }))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("company knowledge executes through the existing tool and replay rechecks every source", async () => {
  const { call } = await fixture();
  const repo = f.forActor(f.alice);
  const company = await repo.companies.createCompany({ name: "Acme", summary: "Keep owner text." });
  const contact = await repo.contacts.create({ displayName: "Customer" });
  const interaction = await repo.contactInteractions.createInteraction({
    participants: [contact.entityId],
    kind: "call",
    occurredAt: new Date(),
    summary: "The customer is waiting for a pilot date.",
  });
  await repo.links.create({ entityId: company.entityId, otherEntityId: interaction.entityId });
  const input = {
    requestId: crypto.randomUUID(),
    updates: [
      {
        recordId: company.entityId,
        changes: {
          knowledge: {
            expectedSummary: company.summary,
            sources: [
              { interactionId: interaction.entityId, expectedSummary: interaction.summary },
            ],
            findings: [
              {
                text: "Pilot date remains open.",
                status: "open" as const,
                sourceInteractionIds: [interaction.entityId],
              },
            ],
          },
        },
      },
    ],
  };
  expect(
    await rejection(
      call("update_companies", {
        ...input,
        requestId: crypto.randomUUID(),
        updates: [
          {
            ...input.updates[0],
            changes: {
              ...input.updates[0]!.changes,
              extensions: { expectedSchemaVersion: 1, expectedVersion: 0 },
            },
          },
        ],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await repo.companies.getCompany(company.entityId)).company.summary).toBe(company.summary);
  const result = (await call("update_companies", input)).records[0]!.detail;
  expect(result.record.summary).toContain("[open] Pilot date remains open.");
  expect((await call("update_companies", input)).records[0]!.detail).toEqual(result);
  expect((await repo.companies.getCompany(company.entityId)).company.summary).toStartWith(
    "Keep owner text.",
  );
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, interaction.entityId));
  expect(await rejection(call("update_companies", input))).toBeInstanceOf(AccessDeniedError);
});
