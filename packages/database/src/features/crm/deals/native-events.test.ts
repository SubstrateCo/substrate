import { RepositoryContext } from "../../../core/repository-context";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { bindObjectFields } from "../../agent-work/subscriptions/object-bindings";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("deal due date clears use native values and retain a single historical update", async () => {
  const x = await subscriptionFixture(f);
  const company = await x.alice.companies.createCompany({ name: "Customer" });
  const [stage] = await x.alice.crm.ensurePipeline();
  const input = {
    title: "Sale",
    companyEntityId: company.entityId,
    stageId: stage!.id,
    expectedCloseDate: "2026-12-01",
    amount: "100.0000",
    currency: "USD",
  };
  const deal = await x.alice.crm.createDeal(input);
  const subscription = await x.subscribe({
    scope: "record",
    recordId: deal.entityId,
    groups: ["content"],
    instructions: "Report cleared close dates.",
  });
  await bindObjectFields(
    new RepositoryContext(f.db, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
      userId: "alice",
    }),
    subscription.id,
    {
      definitionId: "deal",
      expectedRevision: 0,
      fields: [{ id: "expectedCloseDate", type: "date" }],
      conditions: [{ fieldId: "expectedCloseDate", operator: "equals", value: null }],
    },
  );
  const unchanged = await x.alice.crm.updateDeal(deal.entityId, deal.version, {
    ...input,
    title: " Sale ",
    amount: "100",
  });
  expect(unchanged.version).toBe(deal.version);
  expect(await x.items()).toEqual([]);
  const updated = await x.alice.crm.updateDeal(deal.entityId, deal.version, {
    ...input,
    amount: "100",
    expectedCloseDate: null,
  });
  expect(updated).toMatchObject({ expectedCloseDate: null, amount: "100.0000" });
  expect(await x.items()).toHaveLength(1);
  const activity = await x.alice.activity.list(deal.entityId);
  expect(activity.items.map(({ action }) => action)).toEqual(["updated", "created"]);
  expect(activity.items[0]).toMatchObject({
    changedFields: ["expectedCloseDate"],
  });
  expect(activity.items[0]).not.toHaveProperty("changes");
  expect(activity.items[0]).not.toHaveProperty("objectChanges");
});
