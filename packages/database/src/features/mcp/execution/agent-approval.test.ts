import { defaultExecutionLimits } from "@substrate/contracts/agents";

import { AccessDeniedError, ValidationError } from "../../../errors";
import { userAgents } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("background creation waits for the owner, keeps the desktop and runtime and defaults both models", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id, "unattended");
  const owner = await ownerAgentWork(f.db, x.owner);
  await f.db
    .update(userAgents)
    .set({
      model: "custom",
      memoryModel: "cheap",
      disabledApps: ["tasks"],
      maxConcurrentTurns: 1,
      executionLimits: { ...defaultExecutionLimits, starts: 2, tools: null },
    })
    .where(eq(userAgents.id, x.agent.agentId));
  const input = { requestId: crypto.randomUUID(), name: "Scout", instructions: "Find leads." };
  const pending = await x.pending("create_agent", input, turn);
  expect(await x.pending("create_agent", input, turn)).toBe(pending);
  const requests = await owner.listConversationRequests(x.dm.id);
  expect(requests.find((request) => request.id === pending)?.proposal?.action).toMatchObject({
    tool: "create_agent",
    input: { name: input.name, instructions: input.instructions },
    agentReview: { kind: "create", deviceName: x.agent.device.name, harness: "claude" },
  });
  const list = () => x.call("list_agents", { query: "scOu" }, turn);
  expect((await list()).items).toHaveLength(0);
  const { result } = await owner.approveProposal(pending);
  const { items } = await list();
  expect(items).toHaveLength(1);
  expect(items[0]).not.toHaveProperty("instructions");
  expect(result.outcome).toMatchObject({ status: "executed", result: items[0] });
  const [created] = await f.db.select().from(userAgents).where(eq(userAgents.id, items[0]!.id));
  expect(created).toMatchObject({
    homeDeviceId: x.agent.device.id,
    harness: "claude",
    enabled: true,
    proactiveEnabled: false,
    model: null,
    memoryModel: null,
    instructions: input.instructions,
    disabledApps: ["tasks"],
    maxConcurrentTurns: 1,
    executionLimits: { ...defaultExecutionLimits, starts: 2 },
  });
});

test("a move invalidates pending creation instead of silently picking another desktop", async () => {
  const x = await mcpFixture(f);
  const other = await ownedAgent(f, "alice", "Other");
  const pending = await x.pending(
    "create_agent",
    {
      requestId: crypto.randomUUID(),
      name: "Scout",
      instructions: "Research",
    },
    dmTurn(x.dm.id),
  );
  await f.db
    .update(userAgents)
    .set({ homeDeviceId: other.device.id })
    .where(eq(userAgents.id, x.agent.agentId));
  const owner = await ownerAgentWork(f.db, x.owner);
  expect((await owner.approveProposal(pending)).result.outcome.status).toBe("failed");
  expect(await f.db.select().from(userAgents).where(eq(userAgents.name, "Scout"))).toHaveLength(0);
});

test("discovery and edits stay within the owner and workspace, including disabled peers", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const peer = await ownedAgent(f, "alice", "Writer");
  const bob = await ownedAgent(f, "bob", "Editor");
  const elsewhere = await ownedAgent(f, "alice", "Elsewhere", f.orgB);
  await f.db
    .update(userAgents)
    .set({ enabled: false, instructions: "Draft letters." })
    .where(eq(userAgents.id, peer.agentId));
  const list = () => x.call("list_agents", { includeInstructions: true }, turn);
  expect((await list()).items.map((item) => item.name)).toEqual(["Research", "Writer"]);
  const rename = (agentId: string) =>
    x.propose(
      "update_agent",
      {
        requestId: crypto.randomUUID(),
        agentId,
        name: "Copywriter",
      },
      turn,
    );
  for (const other of [bob, elsewhere])
    expect(await rejection(rename(other.agentId))).toBeInstanceOf(AccessDeniedError);
  const pending = await rename(peer.agentId);
  const owner = await ownerAgentWork(f.db, x.owner);
  expect((await owner.approveProposal(pending)).result.outcome.status).toBe("executed");
  expect((await list()).items[0]).toMatchObject({
    id: peer.agentId,
    actorId: peer.actorId,
    name: "Copywriter",
    enabled: false,
    instructions: "Draft letters.",
  });
});

test("stored self-edit proposals still invalidate competing proposals and reject no-op revisions", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id, "unattended");
  const owner = await ownerAgentWork(f.db, x.owner);
  const edit = (instructions: string) =>
    x.propose(
      "update_agent",
      {
        requestId: crypto.randomUUID(),
        agentId: x.agent.agentId,
        instructions,
      },
      turn,
    );
  const first = await edit("Cite sources.");
  const stale = await edit("Check dates.");
  expect((await owner.approveProposal(first)).result.outcome.status).toBe("executed");
  expect((await owner.approveProposal(stale)).result.outcome.status).toBe("failed");
  expect(await rejection(edit("Cite sources."))).toBeInstanceOf(ValidationError);
  expect(
    (await x.call("list_agents", { agentId: x.agent.agentId, includeInstructions: true }, turn))
      .items,
  ).toMatchObject([{ name: "Research", instructions: "Cite sources." }]);
});

test("declines and conflicting names leave the agent unchanged", async () => {
  const x = await mcpFixture(f);
  const owner = await ownerAgentWork(f.db, x.owner);
  const turn = dmTurn(x.dm.id);
  const propose = (name: string) =>
    x.propose(
      "update_agent",
      {
        requestId: crypto.randomUUID(),
        agentId: x.agent.agentId,
        name,
        instructions: "Revised",
      },
      turn,
    );
  await owner.declineProposal(await propose("First"));
  const pending = await propose("Taken");
  await ownedAgent(f, "bob", "Taken");
  expect((await owner.approveProposal(pending)).result.outcome).toMatchObject({
    status: "failed",
    error: "Agent name already taken in this workspace.",
  });
  expect((await x.call("list_agents", { includeInstructions: true }, turn)).items).toMatchObject([
    { name: "Research", instructions: "" },
  ]);
});

test("interactive self-edits execute directly while unattended and cross-agent edits require owner approval", async () => {
  const x = await mcpFixture(f);
  const peer = await ownedAgent(f, "alice", "Writer");
  const interactiveTurn = dmTurn(x.dm.id, "interactive");
  const selfInput = {
    requestId: crypto.randomUUID(),
    agentId: x.agent.agentId,
    instructions: "Cite sources.",
  };
  const result = await x.call("update_agent", selfInput, interactiveTurn);
  expect(await x.call("update_agent", selfInput, interactiveTurn)).toEqual(result);
  expect(
    (
      await x.call(
        "list_agents",
        { agentId: x.agent.agentId, includeInstructions: true },
        interactiveTurn,
      )
    ).items,
  ).toMatchObject([{ instructions: selfInput.instructions }]);

  const crossAgentPending = await x.pending(
    "update_agent",
    {
      requestId: crypto.randomUUID(),
      agentId: peer.agentId,
      instructions: "Rewritten by sibling.",
    },
    interactiveTurn,
  );
  expect(crossAgentPending).toBeTruthy();

  const unattendedTurn = dmTurn(x.dm.id, "unattended");
  const unattendedPending = await x.pending(
    "update_agent",
    {
      requestId: crypto.randomUUID(),
      agentId: x.agent.agentId,
      instructions: "Untrusted background edit.",
    },
    unattendedTurn,
  );
  expect(unattendedPending).toBeTruthy();
});
