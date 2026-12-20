import { columnDefinition, createTable, mutateRows } from "@substrate/contracts/tables/input";

import { RepositoryContext } from "../../../../core/repository-context";
import { entityActivity, organizationApps } from "../../../../schema";
import { subscriptionFixture } from "../../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../../testing/database/database";
import { tablesRepository } from "../../../tables/repository";
import { bindObjectFields } from "../object-bindings";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

for (const receiverBound of [false, true]) {
  for (const responderBound of [false, true]) {
    test(`row response lineage: ${receiverBound ? "bound" : "legacy"} receiver, ${responderBound ? "bound" : "legacy"} responder`, async () => {
      const x = await subscriptionFixture(f);
      await f.db
        .insert(organizationApps)
        .values({ organizationId: f.orgA, appId: "tables", enabled: true });
      const context = (actorEntityId = f.alice, turnId?: string) =>
        new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId, turnId });
      const field = columnDefinition.parse({
        id: crypto.randomUUID(),
        name: "Review",
        type: "text",
      });
      const repo = tablesRepository(context());
      const table = await repo.create(
        createTable.parse({
          requestId: crypto.randomUUID(),
          name: "Reviews",
          columns: [field],
        }),
      );
      const { rows } = await repo.mutate(
        mutateRows.parse({
          requestId: crypto.randomUUID(),
          tableId: table.entityId,
          expectedSchemaVersion: 1,
          mutations: [
            { action: "create", values: { [field.id]: "Draft" } },
            { action: "create", values: { [field.id]: "Draft" } },
          ],
        }),
      );
      const writer = await x.sibling("Responder");
      const watch = async (bound: boolean, agent = x.agentRef) => {
        const subscription = await x.subscribe(
          {
            scope: bound ? "container" : "record",
            recordId: table.entityId,
            groups: ["content"],
            instructions: "Review changes.",
          },
          "owner",
          agent,
        );
        if (bound)
          await bindObjectFields(context(), subscription.id, {
            definitionId: table.entityId,
            expectedRevision: 0,
            fields: [{ id: field.id, type: "text" }],
          });
        return subscription;
      };
      const receiver = await watch(receiverBound);
      const responder = await watch(responderBound, {
        ...x.agentRef,
        userAgentId: writer.agentId,
        agentActorEntityId: writer.actorId,
      });
      // A real owner event starts A; no subscription work or lineage is inserted by the test.
      await x.subscribe({
        scope: "record",
        recordId: x.task.entityId,
        groups: ["content"],
        changedFields: ["title"],
        instructions: "Start the review.",
      });
      await x.alice.tasks.update(x.task.entityId, { title: "Start review" });
      const [first] = await x.claim({}, new Date(Date.now() + 70_000));
      expect(first!.turn.userAgentId).toBe(x.agent.agentId);
      await tablesRepository(context(x.agent.actorId, first!.turn.id)).mutate(
        mutateRows.parse({
          requestId: crypto.randomUUID(),
          tableId: table.entityId,
          expectedSchemaVersion: 1,
          mutations: [
            {
              action: "update",
              rowId: rows[0]!.entityId,
              expectedVersion: 1,
              set: { [field.id]: "Review" },
            },
          ],
        }),
      );
      const [source] = await f.db
        .select({ id: entityActivity.id })
        .from(entityActivity)
        .where(
          and(
            eq(entityActivity.entityId, table.entityId),
            eq(entityActivity.actorEntityId, x.agent.actorId),
            eq(entityActivity.action, "row_updated"),
          ),
        );
      const responderItems = (await x.items()).filter(
        (item) => item.userAgentId === writer.agentId,
      );
      expect(responderItems.map((item) => item.sourceRef)).toEqual([
        expect.objectContaining({ subscriptionId: responder.id, activityIds: [source!.id] }),
      ]);
      const [responseTurn] = await x.claim({}, new Date(Date.now() + 70_000));
      expect(responseTurn!.turn.userAgentId).toBe(writer.agentId);
      await tablesRepository(context(writer.actorId, responseTurn!.turn.id)).mutate(
        mutateRows.parse({
          requestId: crypto.randomUUID(),
          tableId: table.entityId,
          expectedSchemaVersion: 1,
          mutations: rows.map((row, index) => ({
            action: "update",
            rowId: row.entityId,
            expectedVersion: index === 0 ? 2 : 1,
            set: { [field.id]: "Done" },
          })),
        }),
      );
      const responses = await f.db
        .select({ id: entityActivity.id, rowId: entityActivity.relatedEntityId })
        .from(entityActivity)
        .where(
          and(
            eq(entityActivity.entityId, table.entityId),
            eq(entityActivity.actorEntityId, writer.actorId),
            eq(entityActivity.action, "row_updated"),
          ),
        );
      expect(responses).toHaveLength(2);
      const differentRow = responses.find((event) => event.rowId === rows[1]!.entityId)!;
      const heard = (await x.items()).filter(
        (item) =>
          item.sourceRef.source === "subscription_event" &&
          item.sourceRef.subscriptionId === receiver.id,
      );
      expect(heard.map((item) => item.sourceRef)).toEqual(
        receiverBound
          ? [
              expect.objectContaining({
                activityIds: [differentRow.id],
                subscriptionId: receiver.id,
              }),
            ]
          : [],
      );
    });
  }
}
