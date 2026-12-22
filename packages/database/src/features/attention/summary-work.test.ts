import { ensureHumanActor } from "../../core/actors/provisioning/provisioning";
import { measureDatabaseWork } from "../../measurement";
import { member, organization } from "../../schema";
import { agentWorkFixture, deviceAgentWork } from "../../testing/agent-work/agent-work";
import { dmTurn } from "../../testing/agent-work/turns";
import { setupDatabase } from "../../testing/database/database";
import { planNodes, type PlanNode } from "../../testing/plans";
import { recordQueries } from "../../testing/queries";
import { readBaseline } from "../../testing/read-baseline";
import { messagingMessages } from "../messaging/schema";
import { notifications } from "../notifications/schema";
import { accountAttention } from "./summary";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("account attention counts a large unread backlog without transferring its keys", async () => {
  await f.verifyEmails();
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
  await f.verifyEmails();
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
  await f.verifyEmails();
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

  expect(planNodes(explain.Plan).length).toBeLessThan(400);
  expect(explain.JIT?.Functions ?? 0).toBe(0);
  expect(explain.Plan["Total Cost"]).toBeLessThan(1000);
});
