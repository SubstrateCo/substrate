import { hiddenConversation } from "@substrate/contracts/agent-work";

import { ensureHumanActor } from "../../core/actors/provisioning/provisioning";
import { measureDatabaseWork } from "../../measurement";
import {
  agentRequests,
  member,
  notificationPreferences,
  notificationWorkspacePreferences,
  organization,
  userAgents,
} from "../../schema";
import { agentWorkFixture, deviceAgentWork } from "../../testing/agent-work/agent-work";
import { ownedAgent } from "../../testing/agent-work/agents";
import { attentionScenario, requestRow } from "../../testing/agent-work/attention";
import { dmTurn } from "../../testing/agent-work/turns";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { queryNeedsYou } from "../agent-work/status/needs-you";
import { agentWorkAlerts } from "./agent-alerts";
import { accountAttentionKeys } from "./summary";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const agentKey = /^(request|turn|item|agent|routine):/;
const later = () => new Date(Date.now() + 3_600_000);

test("agent alerts are the owner's agent Focus keys in every workspace, redacted", async () => {
  const { agent, hidden } = await attentionScenario(f);
  // A request in Bob's private channel, which Alice cannot open.
  const base = requestRow(agent, "private");
  const [secret] = await f.db
    .insert(agentRequests)
    .values({
      ...base,
      conversationId: hidden.id,
      payload: { ...base.payload, title: "Secret plan" },
    })
    .returning({ id: agentRequests.id });
  const alerts = await agentWorkAlerts(f.db, "alice");
  const counted = (await accountAttentionKeys(f.db, "alice")).flatMap((row) =>
    agentKey.test(row.key) ? [`${row.organizationId} ${row.key}`] : [],
  );
  expect(alerts.map((row) => `${row.organizationId} ${row.key}`).toSorted()).toEqual(
    counted.toSorted(),
  );
  expect(new Set(alerts.map((row) => row.organizationId))).toEqual(new Set([f.orgA, f.orgB]));
  expect(alerts.every((row) => row.alert)).toBe(true);

  // The request in a conversation Alice cannot open shows no place and no text.
  expect(alerts.find((alert) => alert.key === `request:${secret!.id}`)).toMatchObject({
    kind: "approval",
    body: hiddenConversation,
  });
  expect(alerts.some((alert) => `${alert.title} ${alert.body}`.includes("Secret plan"))).toBe(
    false,
  );
  const { requests } = await queryNeedsYou(f.db, { userId: "alice", organizationId: f.orgA });
  const visible = requests.find(
    (request) => request.place.access === "visible" && request.payload?.type === "approval",
  )!;
  expect(alerts.find((alert) => alert.key === `request:${visible.id}`)).toMatchObject({
    kind: "approval",
    agentName: "Research",
    body: "Allow command?",
  });
  expect(alerts.find((row) => row.kind === "routine")).toMatchObject({
    organizationId: f.orgA,
    agentName: "Research",
    body: "Digest",
  });
  expect(alerts.filter((row) => row.kind === "recovery").length).toBeGreaterThan(0);

  // Bob sees only his own agent's work, never Alice's.
  const bob = await agentWorkAlerts(f.db, "bob");
  expect(bob.length).toBeGreaterThan(0);
  expect(bob.some((row) => alerts.some((own) => own.key === row.key))).toBe(false);
  expect(new Set(bob.map((row) => row.agentName))).toEqual(new Set(["Bob's"]));
});

test("agent alerts follow the account and workspace notification settings", async () => {
  await attentionScenario(f);
  await f.db
    .insert(notificationWorkspacePreferences)
    .values({ organizationId: f.orgB, userId: "alice", mutedUntil: later() });
  const muted = await agentWorkAlerts(f.db, "alice");
  expect(new Set(muted.map((row) => `${row.organizationId} ${row.alert}`))).toEqual(
    new Set([`${f.orgA} true`, `${f.orgB} false`]),
  );
  await f.db.insert(notificationPreferences).values({ userId: "alice", pausedUntil: later() });
  expect((await agentWorkAlerts(f.db, "alice")).some((row) => row.alert)).toBe(false);
});

test("the agent alert statements do not grow with the agent work that needs the owner", async () => {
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
    const alerts = await agentWorkAlerts(recorded.db, "alice");
    return { count: alerts.length, statements: recorded.queries.length };
  };
  await open("first");
  const before = await read();
  for (const id of ["second", "third", "fourth"]) await open(id);
  const after = await read();
  expect(after.count).toBe(before.count + 3);
  expect(after.statements).toBe(before.statements);
});

test("a person without agents reads agent alerts with one statement; with an agent the reads stay bounded", async () => {
  await f.verifyEmails();
  const count = async (userId: string) => {
    const recorded = recordQueries();
    const alerts = await agentWorkAlerts(recorded.db, userId);
    return { alerts, statements: recorded.queries.length };
  };
  // Bob owns no agent: was 9 statements for one workspace.
  expect(await count("bob")).toEqual({ alerts: [], statements: 1 });
  await agentWorkFixture(f);
  const owner = await count("alice");
  expect(owner.alerts).toEqual([]);
  // Includes held replies as well as the routines now supplied by the shared Needs you read.
  expect(owner.statements).toBeLessThanOrEqual(11);
});

test("agent alert reads do not grow with workspaces where the owner has no agents", async () => {
  const agent = await ownedAgent(f);
  const [request] = await f.db
    .insert(agentRequests)
    .values(requestRow(agent, "review"))
    .returning({ id: agentRequests.id });
  const read = () => measureDatabaseWork(() => agentWorkAlerts(f.db, "alice"));
  const before = await read();
  for (const id of ["empty-b", "empty-c"]) {
    await f.db.insert(organization).values({ id, name: id, slug: id });
    await f.db.insert(member).values({
      id: `alice-${id}`,
      userId: "alice",
      organizationId: id,
      role: "member",
    });
    await ensureHumanActor(f.db, { userId: "alice", organizationId: id });
    // Another person's agent does not make this workspace relevant to Alice's alerts.
    await ownedAgent(f, "bob", "Other owner", id);
  }
  const after = await read();
  expect(before.result).toMatchObject([
    { key: `request:${request!.id}`, organizationId: f.orgA, alert: true },
  ]);
  expect(after.result).toEqual(before.result);
  console.log(
    JSON.stringify({
      agentAlertWorkspaces: { before: before.statements, after: after.statements },
    }),
  );
  expect(after.statements).toBe(before.statements);
});

test("agent alerts keep requests in a workspace with only deleted agents", async () => {
  await ownedAgent(f);
  await f.db.insert(member).values({
    id: "alice-b",
    userId: "alice",
    organizationId: f.orgB,
    role: "member",
  });
  await ensureHumanActor(f.db, { userId: "alice", organizationId: f.orgB });
  const retired = await ownedAgent(f, "alice", "Retired in B", f.orgB);
  const [request] = await f.db
    .insert(agentRequests)
    .values(requestRow(retired, "retired"))
    .returning({ id: agentRequests.id });
  await f.db
    .update(userAgents)
    .set({ deletedAt: new Date() })
    .where(eq(userAgents.id, retired.agentId));
  expect(await agentWorkAlerts(f.db, "alice")).toMatchObject([
    { key: `request:${request!.id}`, organizationId: f.orgB, agentName: "Retired in B" },
  ]);
});

test("agent alerts keep open requests even when the owner has no active agents left", async () => {
  const retired = await ownedAgent(f, "alice", "Only Agent", f.orgA);
  const [request] = await f.db
    .insert(agentRequests)
    .values(requestRow(retired, "only-retired"))
    .returning({ id: agentRequests.id });
  await f.db
    .update(userAgents)
    .set({ deletedAt: new Date() })
    .where(eq(userAgents.id, retired.agentId));
  expect(await agentWorkAlerts(f.db, "alice")).toMatchObject([
    { key: `request:${request!.id}`, organizationId: f.orgA, agentName: "Only Agent" },
  ]);
});
