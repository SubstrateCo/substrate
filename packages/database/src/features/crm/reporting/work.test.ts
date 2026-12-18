import { RepositoryContext } from "../../../core/repository-context";
import { ActorRepositories } from "../../../repositories";
import { fourAtATime } from "../../../testing/concurrent";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { dealHeader, dealHeaderOn } from "../deals/record";
import { crmDeals } from "../schema";
import { reportQuery } from "./report-queries";
import { expect, test } from "bun:test";
import { and, asc, sql } from "drizzle-orm";

const f = setupDatabase();

test("report plan work on fifty deals and one hundred linked tasks and interactions", async () => {
  const a = f.forActor(f.alice);
  const contact = await a.contacts.createContact({ displayName: "Buyer" });
  const project = await a.projects.create({ name: "Follow-ups" });
  const [stage] = await a.crm.ensurePipeline();
  const asOf = new Date(Date.now() + 40 * 86400000).toISOString();
  await fourAtATime(50, async (i) => {
    const deal = await a.crm.createDeal({
      title: `Sale ${i}`,
      contactEntityIds: [contact.entityId],
      stageId: stage!.id,
    });
    for (let j = 0; j < 2; j++) {
      await a.crm.createFollowUp({
        entityId: deal.entityId,
        requestId: crypto.randomUUID(),
        projectEntityId: project.entityId,
        title: "Follow-up",
        dueDate: asOf.slice(0, 10),
        consentToTaskAudience: true,
      });
      const interaction = await a.contactInteractions.createInteraction({
        participants: [contact.entityId],
        kind: "call",
        occurredAt: new Date(),
        summary: "Call",
      });
      await a.links.create({ entityId: deal.entityId, otherEntityId: interaction.entityId });
    }
  });
  await f.db.execute(sql`analyze`);
  const tracked = recordQueries();
  const repos = new ActorRepositories(tracked.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const query = reportQuery(
    new RepositoryContext(tracked.db, { organizationId: f.orgA, actorEntityId: f.alice }),
    { asOf },
  );
  // Reference the pre-optimization shape against the same data and statistics.
  const baseline = [
    tracked.db
      .select({
        overdue: sql`count(*) filter (where ${query.cohorts.overdue})`,
        dueToday: sql`count(*) filter (where ${query.cohorts.due_today})`,
        noNextAction: sql`count(*) filter (where ${query.cohorts.no_next_action})`,
        stale: sql`count(*) filter (where ${crmDeals.outcome} = 'open' and coalesce(
        ${query.lastMeaningfulInteractionAt}::timestamptz,
        (select created_at from entities where organization_id = ${f.orgA} and entity_id = ${crmDeals.entityId})
      ) < ${new Date(+new Date(asOf) - 30 * 86400000).toISOString()}::timestamptz)`,
      })
      .from(crmDeals)
      .innerJoin(dealHeader, dealHeaderOn)
      .where(query.common)
      .toSQL(),
    tracked.db
      .select({ count: sql`count(*)::int` })
      .from(crmDeals)
      .innerJoin(dealHeader, dealHeaderOn)
      .where(and(query.common, query.cohorts.due_today))
      .toSQL(),
    tracked.db
      .select({
        entityId: crmDeals.entityId,
        title: dealHeader.title,
        stageId: crmDeals.stageId,
        ownerActorEntityId: dealHeader.responsibleActorEntityId,
        outcome: crmDeals.outcome,
        amount: crmDeals.amount,
        currency: crmDeals.currency,
        closedAt: crmDeals.closedAt,
        nextActionDueDate: query.nextActionDueDate,
        lastMeaningfulInteractionAt: query.lastMeaningfulInteractionAt,
      })
      .from(crmDeals)
      .innerJoin(dealHeader, dealHeaderOn)
      .where(and(query.common, query.cohorts.due_today))
      .orderBy(asc(crmDeals.entityId))
      .limit(26)
      .toSQL(),
  ];
  async function explain(query: string, params: unknown[]) {
    // SAFETY: These parameters were produced by Drizzle's toSQL() for this exact read query.
    const result = await f.db.$client.unsafe(
      `explain (analyze, buffers, format json) ${query}`,
      params as never[],
    );
    const plan = result[0]!["QUERY PLAN"][0];
    let rows = 0;
    let loops = 0;
    const metricLoops: number[] = [];
    function visit(node: {
      "Actual Rows": number;
      "Actual Loops": number;
      "Parent Relationship"?: string;
      "Node Type"?: string;
      Plans?: (typeof node)[];
    }) {
      rows += node["Actual Rows"] * node["Actual Loops"];
      loops += node["Actual Loops"];
      if (node["Parent Relationship"] === "SubPlan" && node["Node Type"] === "Aggregate")
        metricLoops.push(node["Actual Loops"]);
      for (const child of node.Plans ?? []) visit(child);
    }
    visit(plan.Plan);
    return {
      buffers: Number(plan.Plan["Shared Hit Blocks"]),
      rows,
      loops,
      ms: Number(plan["Execution Time"]),
      metricLoops,
    };
  }
  const before = [];
  for (const statement of baseline) before.push(await explain(statement.sql, statement.params));
  const report = await repos.crm.report(new Date("2000-01-01Z"), new Date("2100-01-01Z"), { asOf });
  expect(report.exceptions).toMatchObject({ dueToday: 50, overdue: 0, noNextAction: 0, stale: 50 });
  const page = await repos.crm.reportDeals({ cohort: "due_today", asOf, limit: 25 });
  expect(page.totalCount).toBe(50);
  expect(page.items).toHaveLength(25);
  const after = [];
  for (let i = 0; i < tracked.queries.length; i++) {
    const query = tracked.queries[i]!;
    if (!query.includes('from "crm_deals"') || !query.includes('"tasks"')) continue;
    after.push(await explain(query, tracked.parameters[i]!));
  }
  expect(after).toHaveLength(2);
  expect(after[0]!.buffers).toBeLessThan(before[0]!.buffers);
  expect(after[0]!.rows).toBeLessThan(before[0]!.rows);
  expect(after[1]!.buffers).toBeLessThan(before[1]!.buffers + before[2]!.buffers);
  expect(after[1]!.rows).toBeLessThan(before[1]!.rows + before[2]!.rows);
  expect(after[0]!.metricLoops).toEqual([50, 50]);
  // due_today drilldown skips lastMeaningfulInteractionAt completely (1 metric loop, not 2).
  expect(after[1]!.metricLoops).toEqual([50]);
  console.log("REPORT_PLAN", JSON.stringify({ before, after }));
});
