import { RepositoryContext } from "../../core/repository-context";
import { entities } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries, selectsFrom } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { changeObjectFieldAvailability } from "../objects/field-availability";
import { maintainCompanyKnowledge } from "./company-knowledge";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function knowledgeFixture() {
  const repo = f.forActor(f.alice);
  const company = await repo.companies.createCompany({
    name: "Acme",
    summary: "Owner-written context.",
  });
  const contact = await repo.contacts.create({ displayName: "A customer" });
  const interaction = await repo.contactInteractions.createInteraction({
    participants: [contact.entityId],
    kind: "call",
    occurredAt: new Date().toISOString(),
    summary: "Customer requested a pilot; legal approval is pending.",
  });
  await repo.links.create({ entityId: company.entityId, otherEntityId: interaction.entityId });
  const context = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const input = {
    expectedSummary: company.summary,
    sources: [{ interactionId: interaction.entityId, expectedSummary: interaction.summary }],
    findings: [
      {
        text: "Pilot awaits legal approval.",
        status: "open" as const,
        sourceInteractionIds: [interaction.entityId],
      },
    ],
  };
  return { repo, company, interaction, context, input };
}

test("retiring company summary blocks knowledge maintenance without changing its source", async () => {
  const x = await knowledgeFixture();
  await changeObjectFieldAvailability(x.context, {
    objectKey: "company",
    fieldId: "summary",
    action: "retire",
    expectedSchemaVersion: 0,
  });
  expect(
    await rejection(
      maintainCompanyKnowledge(x.context, x.company.entityId, {
        ...x.input,
        expectedSummary: "",
      }),
    ),
  ).toMatchObject({ name: "ConflictError", message: expect.stringContaining("retired") });
  expect((await x.repo.contactInteractions.get(x.interaction.entityId)).summary).toBe(
    x.interaction.summary,
  );
});

test("company knowledge preserves owner text and links sourced open and superseded conclusions", async () => {
  const x = await knowledgeFixture();
  const saved = await maintainCompanyKnowledge(x.context, x.company.entityId, x.input);
  expect(saved.summary).toStartWith("Owner-written context.");
  expect(saved.summary).toContain("[open] Pilot awaits legal approval.");
  expect(saved.summary).toContain(`@[contact_interaction:${x.interaction.entityId}]`);
  const next = await maintainCompanyKnowledge(x.context, x.company.entityId, {
    ...x.input,
    expectedSummary: saved.summary,
    findings: [{ ...x.input.findings[0]!, status: "superseded" }],
  });
  expect(next.summary).toContain("[superseded]");
  expect(next.summary).not.toContain("[open]");
  expect(next.summary.match(/## Agent knowledge/g)).toHaveLength(1);
  const links = await x.repo.links.list(x.interaction.entityId);
  expect(
    links.some(
      (link) =>
        link.sourceEntityId === x.company.entityId || link.targetEntityId === x.company.entityId,
    ),
  ).toBe(true);
  expect((await x.repo.companies.getCompany(x.company.entityId)).company.summary).toBe(
    next.summary,
  );
  const withOwnerAddition = `${next.summary}\nOwner addition after the managed section.`;
  await x.repo.companies.updateCompany(x.company.entityId, { ...next, summary: withOwnerAddition });
  const refreshed = await maintainCompanyKnowledge(x.context, x.company.entityId, {
    ...x.input,
    expectedSummary: withOwnerAddition,
  });
  expect(refreshed.summary).toEndWith("\nOwner addition after the managed section.");
});

test("company knowledge refuses a missing opening marker instead of appending a second section", async () => {
  const x = await knowledgeFixture();
  const summary =
    "Owner text\n## Agent knowledge\nOld finding\n<!-- /substrate:company-knowledge -->";
  await x.repo.companies.updateCompany(x.company.entityId, { ...x.company, summary });
  expect(
    await rejection(
      maintainCompanyKnowledge(x.context, x.company.entityId, {
        ...x.input,
        expectedSummary: summary,
      }),
    ),
  ).toMatchObject({ message: expect.stringContaining("markers") });
  expect((await x.repo.companies.getCompany(x.company.entityId)).company.summary).toBe(summary);
});

test("company knowledge rejects stale company text and changed source evidence without overwriting", async () => {
  const x = await knowledgeFixture();
  await f.db
    .update(entities)
    .set({ title: "Owner renamed it" })
    .where(eq(entities.entityId, x.company.entityId));
  const saved = await maintainCompanyKnowledge(x.context, x.company.entityId, x.input);
  expect(saved.name).toBe("Owner renamed it");
  expect(
    await rejection(maintainCompanyKnowledge(x.context, x.company.entityId, x.input)),
  ).toMatchObject({ message: expect.stringContaining("Company summary changed") });
  expect(
    await rejection(
      maintainCompanyKnowledge(x.context, x.company.entityId, {
        ...x.input,
        expectedSummary: saved.summary,
        sources: [
          { interactionId: x.interaction.entityId, expectedSummary: "An invented snapshot." },
        ],
      }),
    ),
  ).toMatchObject({ message: expect.stringContaining("interaction changed") });
  expect((await x.repo.companies.getCompany(x.company.entityId)).company.summary).toBe(
    saved.summary,
  );
});

test("company knowledge refuses unlinked, deleted and cross-workspace evidence", async () => {
  const x = await knowledgeFixture();
  await x.repo.links.remove({
    entityId: x.company.entityId,
    otherEntityId: x.interaction.entityId,
  });
  expect(
    await rejection(maintainCompanyKnowledge(x.context, x.company.entityId, x.input)),
  ).toMatchObject({ message: expect.stringContaining("already be linked") });
  await x.repo.links.create({
    entityId: x.company.entityId,
    otherEntityId: x.interaction.entityId,
  });
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, x.interaction.entityId));
  expect(
    await rejection(maintainCompanyKnowledge(x.context, x.company.entityId, x.input)),
  ).toBeDefined();
  const other = new RepositoryContext(f.db, { organizationId: f.orgB, actorEntityId: f.outsider });
  expect(
    await rejection(maintainCompanyKnowledge(other, x.company.entityId, x.input)),
  ).toBeDefined();
  expect((await x.repo.companies.getCompany(x.company.entityId)).company.summary).toBe(
    x.company.summary,
  );
});

test("company knowledge reads company scalars once without detail collections", async () => {
  const x = await knowledgeFixture();
  const tracked = recordQueries();
  const context = new RepositoryContext(tracked.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const saved = await maintainCompanyKnowledge(context, x.company.entityId, x.input);
  expect(saved).toMatchObject({
    entityId: x.company.entityId,
    name: x.company.name,
  });
  expect(saved.summary).toContain("[open] Pilot awaits legal approval.");
  expect(tracked.queries.filter((query) => selectsFrom(query, "companies"))).toHaveLength(1);
  expect(tracked.queries.filter((query) => selectsFrom(query, "contact_affiliations"))).toEqual([]);
  tracked.queries.length = 0;
  expect(
    await maintainCompanyKnowledge(context, x.company.entityId, {
      ...x.input,
      expectedSummary: saved.summary,
    }),
  ).toEqual(saved);
  expect(tracked.queries.filter((query) => /^update /i.test(query))).toEqual([]);
});
