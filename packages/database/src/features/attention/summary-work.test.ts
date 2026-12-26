import { ensureHumanActor } from "../../core/actors/provisioning/provisioning";
import { measureDatabaseWork } from "../../measurement";
import { agentSubscriptions, agentTurns, agentWorkItems, member, organization } from "../../schema";
import { agentWorkFixture, deviceAgentWork } from "../../testing/agent-work/agent-work";
import { dmTurn, insertTurn } from "../../testing/agent-work/turns";
import { setupDatabase } from "../../testing/database/database";
import { planNodes, rowsVisited, type PlanNode } from "../../testing/plans";
import { recordQueries } from "../../testing/queries";
import { readBaseline } from "../../testing/read-baseline";
import { messagingMessages, messagingParticipants } from "../messaging/schema";
import { notifications } from "../notifications/schema";
import { accountAttention } from "./summary";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { z } from "zod";

const f = setupDatabase();

test("account attention counts a large unread backlog without transferring its keys", async () => {
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await alice.sendMessage(dm.id, `@[person:${f.bob}] Review`);
  const backlog = await f.db
    .insert(messagingMessages)
    .values(
      Array.from({ length: 4096 }, (_, index) => ({
        authorOrganizationId: f.orgA,
        conversationId: dm.id,
        authorActorEntityId: f.alice,
        body: `Backlog ${index}`,
        threadId: index % 2 ? root.id : null,
      })),
    )
    .returning({ id: messagingMessages.id, threadId: messagingMessages.threadId });
  await f.db.insert(notifications).values(
    backlog.map((message) => ({
      organizationId: f.orgA,
      recipientActorEntityId: f.bob,
      kind: message.threadId ? ("reply" as const) : ("message" as const),
      eventKey: message.id,
      messageId: message.id,
      groupKey: `thread:${message.threadId ?? message.id}`,
      actorOrganizationId: f.orgA,
      actorEntityId: f.alice,
    })),
  );
  const recorded = recordQueries();
  const measured = await measureDatabaseWork(() => accountAttention(recorded.db, "bob"));
  // The root's thread, with its 2048 replies, and 2048 top-level messages.
  expect(measured.result).toEqual({
    count: 2049,
    organizations: [{ organizationId: f.orgA, count: 2049 }],
    timeZone: null,
  });
  let rows = 0;
  // Replay the exact read statements outside the measurement to count transferred rows.
  for (const [index, query] of recorded.queries.entries()) {
    // SAFETY: These parameters were recorded with this exact Drizzle read query.
    rows += (await f.db.$client.unsafe(query, recorded.parameters[index] as never[])).length;
  }
  console.log(JSON.stringify({ attention: { statements: measured.statements, rows } }));
  await readBaseline(
    "account attention, 4096 notifications",
    () => accountAttention(f.db, "bob"),
    measured.result,
  );
  expect(measured.statements).toBeLessThanOrEqual(2);
  expect(rows).toBeLessThanOrEqual(3);
});

test("account attention reads any number of workspaces in the same statements", async () => {
  const one = recordQueries();
  expect((await accountAttention(one.db, "bob")).organizations).toHaveLength(1);
  await f.db.insert(organization).values({ id: "org-c", name: "C", slug: "c" });
  await f.db.insert(member).values([
    { id: "bob-b", userId: "bob", organizationId: f.orgB, role: "member" },
    { id: "bob-c", userId: "bob", organizationId: "org-c", role: "admin" },
  ]);
  for (const organizationId of [f.orgB, "org-c"])
    await ensureHumanActor(f.db, { userId: "bob", organizationId });
  const three = recordQueries();
  expect((await accountAttention(three.db, "bob")).organizations).toHaveLength(3);
  expect(three.queries.length).toBeLessThanOrEqual(one.queries.length);
});

test("more pending agent requests do not add attention queries", async () => {
  const fixture = await agentWorkFixture(f);
  const device = await deviceAgentWork(f.db, fixture.agent.identity);
  const turnId = (await fixture.turn(dmTurn(fixture.dm.id))).turnId;
  const open = (nativeRequestId: string) =>
    device.openRequest({
      turnId,
      epoch: 0,
      kind: "permission",
      mode: "blocking",
      nativeRequestId,
      conversationId: fixture.dm.id,
      payload: {
        type: "approval",
        title: "Allow command?",
        detail: "Run the requested command",
        options: [{ id: "allow", label: "Approve", style: "approve" }],
      },
    });
  const read = async () => {
    const recorded = recordQueries();
    const summary = await accountAttention(recorded.db, "alice");
    return { count: summary.count, queries: recorded.queries };
  };
  await open("first");
  const before = await read();
  for (const id of ["second", "third", "fourth"]) await open(id);
  const after = await read();
  expect(after.count).toBe(before.count + 3);
  expect(after.queries.length).toBeLessThanOrEqual(before.queries.length);
});

test("account attention stays constant-size and avoids JIT across many workspaces", async () => {
  const one = recordQueries();
  expect((await accountAttention(one.db, "bob")).organizations).toHaveLength(1);
  const oneMain = one.queries.reduce((a, b) => (a.length >= b.length ? a : b));
  const oneMainIndex = one.queries.indexOf(oneMain);

  const extraOrgs = ["org-3", "org-4", "org-5", "org-6", "org-7"];
  await f.db
    .insert(organization)
    .values(extraOrgs.map((id) => ({ id, name: id.toUpperCase(), slug: id })));
  await f.db.insert(member).values([
    { id: "bob-b", userId: "bob", organizationId: f.orgB, role: "member" },
    ...extraOrgs.map((organizationId, index) => ({
      id: `bob-${index + 3}`,
      userId: "bob",
      organizationId,
      role: index % 2 === 0 ? "admin" : "member",
    })),
  ]);
  for (const organizationId of [f.orgB, ...extraOrgs])
    await ensureHumanActor(f.db, { userId: "bob", organizationId });

  // DELETE resets retain statistics and index pages from large task and inbox fixtures.
  // Compact the worker's tables and collect statistics for the seven-workspace fixture.
  await f.db.$client`VACUUM (FULL, ANALYZE) entities, notifications, messaging_messages`;
  const seven = recordQueries();
  expect((await accountAttention(seven.db, "bob")).organizations).toHaveLength(7);
  const sevenMain = seven.queries.reduce((a, b) => (a.length >= b.length ? a : b));
  const sevenMainIndex = seven.queries.indexOf(sevenMain);

  // Constant SQL text and parameter count across 1 vs 7 workspaces (O(1), not O(N) UNION ALL).
  expect(sevenMain.length).toBe(oneMain.length);
  expect(seven.parameters[sevenMainIndex]!.length).toBe(one.parameters[oneMainIndex]!.length);

  // Verify the 7-workspace query plan under production planner/JIT settings.
  type ExplainEntry = {
    Plan: PlanNode & { "Total Cost": number };
    JIT?: { Functions?: number };
  };
  const explain = await f.db.$client.begin(async (tx) => {
    await tx.unsafe("SET LOCAL jit = on");
    await tx.unsafe("SET LOCAL jit_above_cost = 100000");
    await tx.unsafe("SET LOCAL plan_cache_mode = auto");
    const [row] = await tx.unsafe(
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sevenMain}`,
      // SAFETY: Drizzle recorded these exact bound parameters for `sevenMain`.
      seven.parameters[sevenMainIndex] as never[],
    );
    // SAFETY: PostgreSQL `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` returns a one-element JSON plan array.
    return row!["QUERY PLAN"][0] as ExplainEntry;
  });

  const nodes = planNodes(explain.Plan).length;
  const jit = explain.JIT?.Functions ?? 0;
  const cost = explain.Plan["Total Cost"];
  console.log(JSON.stringify({ attentionPlan: { nodes, jit, cost } }));
  expect(nodes).toBeLessThan(400);
  expect(jit).toBe(0);
  expect(cost).toBeLessThan(1000);
});

const executeLiteralSchema = z.union([
  z.null().transform(() => "NULL"),
  z.undefined().transform(() => "NULL"),
  z.boolean().transform((value) => (value ? "true" : "false")),
  z.number().transform((value) => String(value)),
  z.date().transform((value) => `'${value.toISOString()}'::timestamptz`),
  z
    .array(z.string())
    .transform(
      (values) =>
        `'{${values.map((item) => `"${item.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`).join(",")}}'`,
    ),
  z.string().transform((value) => `'${value.replaceAll("'", "''")}'`),
]);

type DetailedPlanNode = PlanNode & {
  "Index Name"?: string;
  "Shared Hit Blocks"?: number;
  "Shared Read Blocks"?: number;
  "Total Cost"?: number;
  Plans?: DetailedPlanNode[];
};

function detailedPlanNodes(node: DetailedPlanNode): DetailedPlanNode[] {
  return [node, ...(node.Plans ?? []).flatMap(detailedPlanNodes)];
}

async function explainGenericPlan(query: string, parameters: readonly unknown[]) {
  return f.db.$client.begin(async (tx) => {
    await tx.unsafe("SET LOCAL plan_cache_mode = force_generic_plan");
    await tx.unsafe(`PREPARE generic_plan_check AS ${query}`);
    try {
      const args = parameters.map((parameter) => executeLiteralSchema.parse(parameter)).join(", ");
      const [row] = await tx.unsafe(
        parameters.length
          ? `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) EXECUTE generic_plan_check(${args})`
          : `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) EXECUTE generic_plan_check`,
      );
      // SAFETY: PostgreSQL `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` returns a one-element JSON plan array.
      return row!["QUERY PLAN"][0] as { Plan: DetailedPlanNode };
    } finally {
      await tx.unsafe("DEALLOCATE generic_plan_check");
    }
  });
}

test("account attention uses the pending-subscription partial index under a forced generic plan", async () => {
  const fixture = await agentWorkFixture(f);
  const channel = await fixture.alice.createConversation({ kind: "channel", name: "Subscribed" });
  await f.db.insert(messagingParticipants).values({
    conversationId: channel.id,
    organizationId: f.orgA,
    actorEntityId: fixture.agent.actorId,
    actorType: "agent",
    consentedAt: new Date(),
  });

  const roots = await f.db
    .insert(messagingMessages)
    .values(
      Array.from({ length: 5 }, (_, index) => ({
        authorOrganizationId: f.orgA,
        conversationId: channel.id,
        authorActorEntityId: f.alice,
        body: `Thread root ${index}`,
      })),
    )
    .returning({ id: messagingMessages.id });

  const future = new Date(Date.now() + 86_400_000);
  const subscriptions = await f.db
    .insert(agentSubscriptions)
    .values(
      roots.map((root, index) => ({
        organizationId: f.orgA,
        userAgentId: fixture.agent.agentId,
        agentActorEntityId: fixture.agent.actorId,
        ownerUserId: "alice",
        scope: "conversation" as const,
        scopeConversationId: channel.id,
        scopeThreadId: root.id,
        filter: {
          groups: ["comments" as const],
          changedFields: [],
          taskStatus: null,
          rootMessagesOnly: false,
        },
        status: "active" as const,
        createdBy: "owner" as const,
        automaticSlot: index + 1,
        expiresAt: future,
        destinationConversationId: channel.id,
        destinationThreadId: root.id,
      })),
    )
    .returning({ id: agentSubscriptions.id, scopeThreadId: agentSubscriptions.scopeThreadId });

  const replies = await f.db
    .insert(messagingMessages)
    .values(
      Array.from({ length: 400 }, (_, index) => ({
        authorOrganizationId: f.orgA,
        conversationId: channel.id,
        authorActorEntityId: f.alice,
        body: `Subscribed reply ${index}`,
        threadId: roots[index % roots.length]!.id,
      })),
    )
    .returning({ id: messagingMessages.id, threadId: messagingMessages.threadId });

  const turn = await insertTurn(f.db, fixture.agent, dmTurn(fixture.dm.id));
  await f.db
    .update(agentTurns)
    .set({ status: "completed", goalStarts: 100, leaseDeviceId: null, leaseExpiresAt: null })
    .where(eq(agentTurns.id, turn.id));

  const now = new Date();
  await f.db.insert(agentWorkItems).values(
    Array.from({ length: 600 }, (_, index) => {
      const sub = subscriptions[index % subscriptions.length]!;
      const reply = replies[index % replies.length]!;
      return {
        organizationId: f.orgA,
        userAgentId: fixture.agent.agentId,
        agentActorEntityId: fixture.agent.actorId,
        ownerUserId: "alice",
        sessionId: turn.sessionId,
        goalTurnId: turn.id,
        source: "subscription_event" as const,
        sourceRef: {
          source: "subscription_event" as const,
          subscriptionId: sub.id,
          revision: 1,
          activityIds: [],
          messageIds: [reply.id],
          more: 0,
          thread: { id: sub.scopeThreadId!, root: false },
        },
        lane: "background" as const,
        dedupeKey: `sub-history-${index}`,
        availableAt: now,
        deadlineAt: now,
        status: index % 2 === 0 ? ("dropped" as const) : ("consumed" as const),
        agentHops: 0,
        turnId: index % 2 === 0 ? null : turn.id,
      };
    }),
  );

  await f.db.$client.unsafe(
    "ANALYZE agent_work_items, agent_subscriptions, messaging_messages, messaging_participants, agent_turns, user_agents, desktop_devices",
  );

  const recorded = recordQueries();
  expect(await accountAttention(recorded.db, "alice")).toEqual({
    count: 0,
    organizations: [{ organizationId: f.orgA, count: 0 }],
    timeZone: null,
  });

  const mainQuery = recorded.queries.reduce((a, b) => (a.length >= b.length ? a : b));
  const mainIndex = recorded.queries.indexOf(mainQuery);
  const explain = await explainGenericPlan(mainQuery, recorded.parameters[mainIndex]!);

  const nodes = detailedPlanNodes(explain.Plan);
  const workItemScans = nodes.filter((node) => node["Relation Name"] === "agent_work_items");
  const usesPendingSubPartialIndex = workItemScans.some(
    (node) => node["Index Name"] === "agent_work_items_owner_pending_sub_idx",
  );
  const scanBuffers = (match: (node: DetailedPlanNode) => boolean) =>
    nodes
      .filter(match)
      .reduce(
        (sum, node) => sum + (node["Shared Hit Blocks"] ?? 0) + (node["Shared Read Blocks"] ?? 0),
        0,
      );
  const workItemBuffers = scanBuffers(
    (node) =>
      node["Relation Name"] === "agent_work_items" ||
      (node["Index Name"]?.startsWith("agent_work_items_") ?? false),
  );
  const messageBuffers = scanBuffers(
    (node) =>
      node["Relation Name"] === "messaging_messages" ||
      (node["Index Name"]?.startsWith("messaging_message") ?? false),
  );
  const visitedOnWorkItems = rowsVisited(
    explain.Plan,
    (node) => node["Relation Name"] === "agent_work_items",
  );
  const visitedOnMessages = rowsVisited(
    explain.Plan,
    (node) => node["Relation Name"] === "messaging_messages",
  );

  const indexRowsScannedOnWorkItems = nodes
    .filter(
      (node) =>
        node["Relation Name"] === "agent_work_items" ||
        (node["Index Name"]?.startsWith("agent_work_items_") ?? false),
    )
    .reduce((sum, node) => sum + node["Actual Rows"] * node["Actual Loops"], 0);

  expect(indexRowsScannedOnWorkItems).toBeLessThanOrEqual(5);
  expect(visitedOnWorkItems).toBeLessThanOrEqual(5);
  expect(visitedOnMessages).toBeLessThanOrEqual(5);
  expect(workItemBuffers).toBeLessThan(20);
  expect(messageBuffers).toBeLessThan(20);
  expect(usesPendingSubPartialIndex).toBe(true);
});
