import { agentAlert, attentionSummary } from "@substrate/contracts/attention";

import { claimOne, host, registerDevice, deviceHeaders } from "../test-support/agent-work";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import { z } from "zod";

const focusUpdates = z.object({
  updates: z.array(z.object({ groupKey: z.string(), newestCursor: z.string() })),
});

test("attention is private to the signed-in account and includes inactive workspaces", async ({
  actors,
  workspace,
  request,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const summary = async () => {
    const response = await member.request.get("/api/v1/attention");
    expect(response.ok()).toBe(true);
    return attentionSummary.parse((await response.json()).data);
  };
  const before = await summary();
  const outsiderBefore = await actors.outsider.request.get("/api/v1/attention");
  expect(outsiderBefore.ok()).toBe(true);
  const outsiderSummary = (await outsiderBefore.json()).data;
  const created = await owner.request.post("/api/v1/messaging/conversations", {
    headers: { origin: appOrigin },
    data: { organizationId: owner.organizationId, kind: "dm", emails: [member.email] },
  });
  expect(created.ok()).toBe(true);
  const conversation = (await created.json()).data;
  const sent = await owner.request.post("/api/v1/messaging/messages", {
    headers: { origin: appOrigin },
    data: {
      organizationId: owner.organizationId,
      conversationId: conversation.id,
      body: "Please review this",
    },
  });
  expect(sent.ok()).toBe(true);
  const updated = await summary();
  expect(updated.count).toBe(before.count + 1);
  expect(updated.organizations).toContainEqual({
    organizationId: owner.organizationId,
    count: 1,
  });
  const [otherWorkspace] = await workspace(member);
  const switched = await summary();
  expect(switched.count).toBe(before.count + 1);
  expect(switched.organizations).toContainEqual({
    organizationId: owner.organizationId,
    count: 1,
  });
  expect(switched.organizations).toContainEqual({
    organizationId: otherWorkspace.organizationId,
    count: 0,
  });
  expect((await request.get("/api/v1/attention")).status()).toBe(401);
  const foreign = await actors.outsider.request.get("/api/v1/attention");
  expect(foreign.ok()).toBe(true);
  expect((await foreign.json()).data).toEqual(outsiderSummary);
});

test("agent alerts list an agent's question for its owner only", async ({
  actors,
  workspace,
  request,
}) => {
  const [scoped, member] = await workspace(actors.owner, actors.member);
  const owner = scoped.request;
  const installationId = crypto.randomUUID();
  await registerDevice(owner, installationId);
  const saved = await owner.post("/api/v1/agents/actors/save", {
    headers: { "x-substrate-installation": installationId, origin: appOrigin },
    data: { name: "Research", instructions: "Help", harness: "claude", enabled: true },
  });
  expect(saved.ok()).toBe(true);
  const agentId: string = (await saved.json()).data.id;
  const dm = await owner.post("/api/v1/messaging/conversations", {
    headers: { origin: appOrigin },
    data: { organizationId: scoped.organizationId, kind: "agent_dm", agentIds: [agentId] },
  });
  const conversationId: string = (await dm.json()).data.id;
  const sent = await owner.post("/api/v1/messaging/messages", {
    headers: { origin: appOrigin },
    data: { organizationId: scoped.organizationId, conversationId, body: "Check the build" },
  });
  expect(sent.ok()).toBe(true);
  const home = host(owner, scoped.organizationId, installationId);
  const claimed = await claimOne(home);
  expect((await home(`host/turns/${claimed.turn.id}/start`, { attempt: 1 })).ok()).toBe(true);
  const asked = await owner.post("/api/v1/mcp/call", {
    headers: { origin: appOrigin, ...deviceHeaders(owner, installationId) },
    data: {
      organizationId: scoped.organizationId,
      agentId,
      turn: { turnId: claimed.turn.id, attempt: 1 },
      tool: "reply",
      input: {
        requestId: crypto.randomUUID(),
        body: "Which branch?",
        ask: { question: "Which branch?" },
      },
    },
  });
  expect(asked.ok()).toBe(true);
  const key = `request:${(await asked.json()).data.questionId}`;
  const alerts = async (person: typeof owner) => {
    const response = await person.get("/api/v1/attention/agent-alerts");
    expect(response.ok()).toBe(true);
    return z.array(agentAlert).parse((await response.json()).data);
  };
  expect((await alerts(owner)).find((row) => row.key === key)).toMatchObject({
    organizationId: scoped.organizationId,
    kind: "question",
    body: "Which branch?",
    alert: true,
  });
  expect((await alerts(member.request)).some((row) => row.key === key)).toBe(false);
  expect((await request.get("/api/v1/attention/agent-alerts")).status()).toBe(401);
});

test("Focus lists a direct message for its recipient until read, and only to members", async ({
  actors,
  workspace,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const focus = (person: typeof owner) =>
    person.request.get(`/api/v1/attention/focus?organizationId=${owner.organizationId}`);
  const updates = async (person: typeof owner) => {
    const response = await focus(person);
    expect(response.ok()).toBe(true);
    return focusUpdates.parse((await response.json()).data).updates;
  };
  const workspaceCount = async () => {
    const response = await member.request.get("/api/v1/attention");
    const summary = attentionSummary.parse((await response.json()).data);
    return summary.organizations.find((row) => row.organizationId === owner.organizationId)?.count;
  };
  const created = await owner.request.post("/api/v1/messaging/conversations", {
    headers: { origin: appOrigin },
    data: { organizationId: owner.organizationId, kind: "dm", emails: [member.email] },
  });
  const conversation = (await created.json()).data;
  const sent = await owner.request.post("/api/v1/messaging/messages", {
    headers: { origin: appOrigin },
    data: { organizationId: owner.organizationId, conversationId: conversation.id, body: "Hi" },
  });
  expect(sent.ok()).toBe(true);
  const rows = await updates(member);
  expect(rows.map((row) => row.groupKey)).toEqual([`thread:${(await sent.json()).data.id}`]);
  expect(await workspaceCount()).toBe(1);
  expect(await updates(owner)).toEqual([]);
  expect((await focus(actors.outsider)).status()).toBe(403);
  for (const row of rows) {
    const read = await member.request.post("/api/v1/context/notifications/read-group", {
      headers: { origin: appOrigin },
      data: {
        organizationId: owner.organizationId,
        groupKey: row.groupKey,
        through: row.newestCursor,
      },
    });
    expect(read.ok()).toBe(true);
  }
  expect(await updates(member)).toEqual([]);
  expect(await workspaceCount()).toBe(0);
});
