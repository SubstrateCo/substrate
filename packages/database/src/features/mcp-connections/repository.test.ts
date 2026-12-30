import type { CreateManagedConnection } from "@substrate/contracts/mcp-connections";
import { googleWorkspaceConnection } from "@substrate/contracts/mcp-connections/google";

import { member } from "../../core/organizations/schema";
import { idempotentRequests } from "../../core/requests/schema";
import { AccessDeniedError, ConflictError } from "../../errors";
import { agentTurns, userAgents } from "../../schema";
import { deviceAgentWork, hostWork, ownerAgentWork } from "../../testing/agent-work/agent-work";
import { agentIdentity, ownedAgent } from "../../testing/agent-work/agents";
import { hostFixture } from "../../testing/agent-work/host";
import { setupDatabase } from "../../testing/database/database";
import { explainAnalyze } from "../../testing/plans";
import { recordQueries, selectsFrom } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { managedMcp } from "./repository";
import { managedMcpAssignments, managedMcpGrants } from "./schema";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const owner = () => ({ organizationId: f.orgA, userId: "alice" });
const bob = () => ({ organizationId: f.orgA, userId: "bob" });
async function create(
  tier: CreateManagedConnection["tier"] = "workspace",
  auth: "bearer" | "oauth" = "bearer",
) {
  const id = crypto.randomUUID();
  const input: Omit<CreateManagedConnection, "secret"> = {
    name: "Research",
    tier,
    endpoint: "https://mcp.example.com",
    auth,
    tools: ["search"],
  };
  if (auth === "oauth")
    input.oauth = {
      clientId: "client",
      authorizationUrl: "https://auth.example.com/authorize",
      tokenUrl: "https://auth.example.com/token",
      scopes: ["read"],
    };
  await managedMcp.create(f.db, { ...owner(), ...input, id, encryptedSecret: "ciphertext-secret" });
  return { ...owner(), connectionId: id };
}

async function running() {
  const x = await hostFixture(f);
  await x.alice.sendMessage(x.dm.id, "Search the documentation.");
  const [claimed] = await x.claim();
  await (
    await hostWork(f.db, x.agent.identity)
  ).start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
  return {
    x,
    input: {
      ...owner(),
      agentId: x.agent.agentId,
      installationId: x.agent.identity.installationId,
      turnId: claimed!.turn.id,
      attempt: 1,
    },
  };
}

test("personal records stay private and management views never contain ciphertext", async () => {
  const personal = await create("personal");
  const workspace = await create();
  const memberList = await managedMcp.list(f.db, bob());
  expect(memberList.canPublish).toBe(false);
  expect(memberList.connections.map((c) => c.id)).toEqual([workspace.connectionId]);
  expect(JSON.stringify(await managedMcp.list(f.db, owner()))).not.toContain("ciphertext");
  expect(await rejection(managedMcp.resolve(f.db, { ...personal, userId: "bob" }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(
      managedMcp.resolve(f.db, { ...workspace, organizationId: f.orgB, userId: "outsider" }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(managedMcp.remove(f.db, { ...workspace, userId: "bob" }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(
      managedMcp.create(f.db, {
        ...bob(),
        id: crypto.randomUUID(),
        name: "Forbidden",
        tier: "workspace",
        endpoint: "https://mcp.example.com",
        auth: "none",
        tools: [],
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("Google consent expands one account atomically and keeps other members' tools and identity private", async () => {
  const connectionId = crypto.randomUUID();
  const preset = googleWorkspaceConnection({
    tier: "workspace",
    services: ["gmail"],
    clientId: "client",
    secret: "secret",
  });
  await managedMcp.create(f.db, {
    ...owner(),
    ...preset,
    id: connectionId,
    encryptedSecret: "secret",
  });
  const alice = { ...owner(), connectionId };
  const other = { ...bob(), connectionId };
  for (const input of [alice, other]) {
    await managedMcp.saveGrant(f.db, {
      ...input,
      revision: 1,
      grantVersion: 0,
      encryptedGrant: "token",
      googleAccount: {
        sub: input.userId,
        email: `${input.userId}@example.test`,
        alias: input.userId,
        access: "read",
        services: ["gmail"],
        tools: ["gmail.get_message"],
        revision: 1,
      },
    });
  }
  const agent = await ownedAgent(f, "alice", "Mail reader");
  await managedMcp.assign(f.db, { ...alice, agentId: agent.agentId, enabled: true });
  const update = {
    ...alice,
    revision: 1,
    grantVersion: 1,
    encryptedGrant: "expanded",
    googleAccount: {
      sub: "alice",
      email: "alice@example.test",
      access: "write",
      services: ["gmail", "docs"],
      tools: ["gmail.get_message", "gmail.send_message", "docs.update_doc"],
      revision: 2,
    },
  } satisfies Parameters<typeof managedMcp.saveGrant>[1];
  expect(await rejection(managedMcp.saveGrant(f.db, update))).toBeInstanceOf(Error);
  expect((await managedMcp.resolve(f.db, alice)).encryptedGrant).toBe("token");
  await managedMcp.saveGrant(f.db, { ...update, confirmExpansion: true });
  const current = await managedMcp.resolve(f.db, alice);
  expect(current.agentIds).toEqual([agent.agentId]);
  expect(current.tools).toContain("gmail.send_message");
  const result = await managedMcp.list(f.db, bob());
  expect(result.connections[0]?.googleAccount?.email).toBe("bob@example.test");
  expect(result.connections[0]?.tools).toEqual(["gmail.get_message"]);
  const serialized = JSON.stringify(result);
  expect(serialized).not.toContain("alice");
  expect(serialized).not.toContain('"sub"');
  await managedMcp.updateTools(f.db, { ...other, revision: 1, tools: [], confirmExpansion: false });
  expect((await managedMcp.resolve(f.db, other)).tools).toEqual([]);
  expect((await managedMcp.resolve(f.db, alice)).tools).toContain("docs.update_doc");
  expect(
    await rejection(
      managedMcp.updateTools(f.db, {
        ...other,
        revision: 1,
        tools: ["gmail.get_message"],
        confirmExpansion: true,
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  await managedMcp.disconnect(f.db, alice);
  expect((await managedMcp.resolve(f.db, alice)).googleSubject).toBe("alice");
  expect((await managedMcp.resolve(f.db, other)).connected).toBe(true);
});

test("an incompatible Google registration stays removable and cannot expose its grant", async () => {
  const connectionId = crypto.randomUUID();
  const preset = googleWorkspaceConnection({
    tier: "personal",
    services: ["gmail"],
    clientId: "client",
    secret: "secret",
  });
  await managedMcp.create(f.db, {
    ...owner(),
    ...preset,
    id: connectionId,
    oauth: { ...preset.oauth!, scopes: ["https://www.googleapis.com/auth/gmail.readonly"] },
  });
  const input = { ...owner(), connectionId };
  await managedMcp.saveGrant(f.db, {
    ...input,
    encryptedGrant: "old",
    revision: 1,
    grantVersion: 0,
  });
  expect((await managedMcp.list(f.db, owner())).connections[0]?.connected).toBe(false);
  await managedMcp.remove(f.db, input);
  expect((await managedMcp.list(f.db, owner())).connections).toEqual([]);
});

test("assignments cannot select another owner's agent, including by direct SQL", async () => {
  const c = await create();
  const agent = await ownedAgent(f, "bob", "Bob agent");
  expect(
    await rejection(managedMcp.assign(f.db, { ...c, agentId: agent.agentId, enabled: true })),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(
      f.db
        .insert(managedMcpAssignments)
        .values({ ...owner(), connectionId: c.connectionId, agentId: agent.agentId })
        .execute(),
    ),
  ).toBeInstanceOf(Error);
  await managedMcp.assign(f.db, { ...c, userId: "bob", agentId: agent.agentId, enabled: true });
  expect((await managedMcp.resolve(f.db, { ...c, userId: "bob" })).agentIds).toEqual([
    agent.agentId,
  ]);
  expect((await managedMcp.resolve(f.db, c)).agentIds).toEqual([]);
});

test("OAuth grants are per member, refresh is exclusive, and disconnect prevents late resurrection", async () => {
  const c = await create("workspace", "oauth");
  await managedMcp.saveGrant(f.db, { ...c, revision: 1, grantVersion: 0, encryptedGrant: "first" });
  expect((await managedMcp.resolve(f.db, { ...c, userId: "bob" })).connected).toBe(false);
  const refresh = {
    ...c,
    revision: 1,
    grantVersion: 1,
    leaseId: crypto.randomUUID(),
  };
  expect(await managedMcp.claimGrantRefresh(f.db, refresh)).toBe(true);
  expect(
    await managedMcp.claimGrantRefresh(f.db, { ...refresh, leaseId: crypto.randomUUID() }),
  ).toBe(false);
  expect(
    await rejection(
      managedMcp.saveGrant(f.db, {
        ...c,
        revision: 1,
        grantVersion: 1,
        encryptedGrant: "unleased",
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  await managedMcp.disconnect(f.db, c);
  expect(
    await rejection(managedMcp.saveGrant(f.db, { ...refresh, encryptedGrant: "late" })),
  ).toBeInstanceOf(ConflictError);
  expect((await managedMcp.resolve(f.db, c)).connected).toBe(false);
  const [grant] = await f.db.select().from(managedMcpGrants);
  expect(grant).toMatchObject({ encryptedGrant: null, version: 2 });
});

test("expired refresh failures cannot revoke consent or displace the next lease", async () => {
  const c = await create("workspace", "oauth");
  await managedMcp.saveGrant(f.db, { ...c, revision: 1, grantVersion: 0, encryptedGrant: "first" });
  const a = {
    ...c,
    revision: 1,
    grantVersion: 1,
    leaseId: crypto.randomUUID(),
  };
  const b = { ...a, leaseId: crypto.randomUUID() };
  expect(await managedMcp.claimGrantRefresh(f.db, a)).toBe(true);
  await f.db
    .update(managedMcpGrants)
    .set({ refreshLeaseExpiresAt: new Date(0) })
    .where(eq(managedMcpGrants.refreshLeaseId, a.leaseId));
  await managedMcp.invalidateGrant(f.db, a);
  expect(await managedMcp.claimGrantRefresh(f.db, b)).toBe(true);
  await managedMcp.invalidateGrant(f.db, a);
  await managedMcp.releaseGrantRefresh(f.db, a);
  await managedMcp.saveGrant(f.db, { ...b, encryptedGrant: "rotated" });
  expect((await managedMcp.resolve(f.db, c)).encryptedGrant).toBe("rotated");
  const current = { ...b, leaseId: crypto.randomUUID(), grantVersion: 2 };
  expect(await managedMcp.claimGrantRefresh(f.db, current)).toBe(true);
  await managedMcp.invalidateGrant(f.db, current);
  expect(await managedMcp.resolveCredential(f.db, c)).toMatchObject({
    connected: false,
    grantVersion: 3,
  });
});

test("claim and commit a refresh in at most seven statements without loading assignments", async () => {
  const c = await create("workspace", "oauth");
  await managedMcp.saveGrant(f.db, { ...c, revision: 1, grantVersion: 0, encryptedGrant: "first" });
  const refresh = {
    ...c,
    revision: 1,
    grantVersion: 1,
    leaseId: crypto.randomUUID(),
  };
  const { db, queries } = recordQueries();
  expect(await managedMcp.claimGrantRefresh(db, refresh)).toBe(true);
  await managedMcp.saveGrant(db, { ...refresh, encryptedGrant: "rotated" });
  expect(await managedMcp.resolve(f.db, c)).toMatchObject({
    encryptedGrant: "rotated",
    grantVersion: 2,
  });
  expect(queries.length).toBeLessThanOrEqual(7);
  expect(queries.some((q) => selectsFrom(q, "managed_mcp_assignments"))).toBe(false);
});

test("connection writes participate in caller rollback and reject cross-organization assignments", async () => {
  const id = crypto.randomUUID();
  const aborted = await rejection(
    f.db.transaction(async (tx) => {
      await managedMcp.create(tx, {
        ...owner(),
        id,
        name: "Rolled back",
        tier: "personal",
        endpoint: "https://mcp.example.com",
        auth: "none",
        tools: [],
      });
      throw new Error("Abort caller transaction");
    }),
  );
  expect(aborted).toMatchObject({ message: "Abort caller transaction" });
  expect((await managedMcp.list(f.db, owner())).connections).toEqual([]);
  const c = await create();
  const outside = await ownedAgent(f, "outsider", "Outside", f.orgB);
  expect(
    await rejection(
      f.db
        .insert(managedMcpAssignments)
        .values({
          organizationId: f.orgA,
          connectionId: c.connectionId,
          userId: "alice",
          agentId: outside.agentId,
        })
        .execute(),
    ),
  ).toBeInstanceOf(Error);
});

test("OAuth state consumes once and stale callbacks are denied", async () => {
  const c = await create("personal", "oauth");
  const state = {
    ...c,
    stateHash: "one-use",
    encryptedState: "ciphertext-state",
    expiresAt: new Date(Date.now() + 60_000),
    revision: 1,
    grantVersion: 0,
  };
  await managedMcp.createOAuthState(f.db, state);
  expect(
    await managedMcp.consumeOAuthState(f.db, { ...bob(), stateHash: state.stateHash }),
  ).toBeUndefined();
  const consumed = await managedMcp.consumeOAuthState(f.db, state);
  expect(consumed).toEqual({ connectionId: c.connectionId, encryptedState: state.encryptedState });
  const replay = await managedMcp.consumeOAuthState(f.db, state);
  expect(replay).toBeUndefined();
  await managedMcp.createOAuthState(f.db, { ...state, stateHash: "stale" });
  await managedMcp.disconnect(f.db, c);
  expect(
    await managedMcp.consumeOAuthState(f.db, { ...owner(), stateHash: "stale" }),
  ).toBeUndefined();
});

async function gatewayRows(recorded: ReturnType<typeof recordQueries>) {
  let rows = 0;
  for (const [i, query] of recorded.queries.entries()) {
    if (query.startsWith("select") && query.includes('"managed_mcp_')) {
      const plan = await explainAnalyze(query, recorded.parameters[i]!);
      rows += plan["Actual Rows"];
    }
  }
  return rows;
}

test("gateway reads stay scoped to the calling agent while discovery preserves shared assignments", async () => {
  const { input } = await running();
  const c = await create();
  const call = { ...input, ...c, tool: "search" };
  await managedMcp.assign(f.db, { ...call, enabled: true });
  const agents = [input.agentId];
  async function measure() {
    const auth = recordQueries();
    expect(await managedMcp.authorize(auth.db, call)).toMatchObject({
      id: c.connectionId,
      encryptedSecret: "ciphertext-secret",
    });
    const discovery = recordQueries();
    const connections = await managedMcp.assigned(discovery.db, input);
    expect(connections.map((row) => row.id)).toEqual([c.connectionId]);
    expect(connections[0]!.agentIds.toSorted()).toEqual(agents.toSorted());
    expect(JSON.stringify(connections)).not.toContain("ciphertext");
    return { authorize: await gatewayRows(auth), assigned: await gatewayRows(discovery) };
  }
  const small = await measure();
  for (let i = 0; i < 6; i++) {
    const { agentId } = await agentIdentity(f, { name: `Other ${i}` });
    agents.push(agentId);
    const other = await create();
    await f.db.insert(managedMcpAssignments).values([
      { ...c, agentId },
      { ...other, agentId },
    ]);
  }
  const large = await measure();
  expect((await managedMcp.list(f.db, owner())).connections).toHaveLength(7);
  await managedMcp.assign(f.db, { ...call, enabled: false });
  expect(await managedMcp.assigned(f.db, input)).toEqual([]);
  expect(await rejection(managedMcp.authorize(f.db, call))).toBeInstanceOf(AccessDeniedError);
  expect({ small, large }).toEqual({
    small: { authorize: 1, assigned: 2 },
    large: { authorize: 1, assigned: 8 },
  });
});

test("gateway assignments cannot bypass personal visibility or revoked OAuth consent", async () => {
  const { input } = await running();
  const id = crypto.randomUUID();
  await managedMcp.create(f.db, {
    ...bob(),
    id,
    name: "Private",
    tier: "personal",
    endpoint: "https://mcp.example.com",
    auth: "none",
    tools: ["search"],
  });
  await f.db.insert(managedMcpAssignments).values({
    ...owner(),
    connectionId: id,
    agentId: input.agentId,
  });
  expect(
    await rejection(managedMcp.authorize(f.db, { ...input, connectionId: id })),
  ).toBeInstanceOf(AccessDeniedError);
  const c = await create("workspace", "oauth");
  const call = { ...input, ...c };
  await managedMcp.assign(f.db, { ...call, enabled: true });
  await managedMcp.saveGrant(f.db, { ...c, revision: 1, grantVersion: 0, encryptedGrant: "token" });
  expect((await managedMcp.authorize(f.db, call)).encryptedGrant).toBe("token");
  expect((await managedMcp.assigned(f.db, input)).map((row) => row.id)).toEqual([c.connectionId]);
  await managedMcp.disconnect(f.db, c);
  expect(await managedMcp.assigned(f.db, input)).toEqual([]);
  expect(await rejection(managedMcp.authorize(f.db, call))).toBeInstanceOf(AccessDeniedError);
});

test("live admission permits a self-rooted owner turn but rejects stale attempts, wrong devices and lost membership", async () => {
  const { x, input } = await running();
  const c = await create();
  const call = { ...input, connectionId: c.connectionId, tool: "search" };
  expect(await rejection(managedMcp.authorize(f.db, call))).toBeInstanceOf(AccessDeniedError);
  await managedMcp.assign(f.db, { ...c, agentId: input.agentId, enabled: true });
  expect((await managedMcp.authorize(f.db, call)).id).toBe(c.connectionId);
  expect(await rejection(managedMcp.authorize(f.db, { ...call, tool: "delete" }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(managedMcp.authorize(f.db, { ...call, attempt: 2 }))).toBeInstanceOf(
    ConflictError,
  );
  expect(
    await rejection(managedMcp.authorize(f.db, { ...call, installationId: "forged" })),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(managedMcp.authorize(f.db, { ...call, installationId: crypto.randomUUID() })),
  ).toBeInstanceOf(AccessDeniedError);
  await f.db.update(agentTurns).set({ status: "waiting" }).where(eq(agentTurns.id, input.turnId));
  expect(await rejection(managedMcp.authorize(f.db, call))).toBeInstanceOf(AccessDeniedError);
  await f.db.update(agentTurns).set({ status: "running" }).where(eq(agentTurns.id, input.turnId));
  expect((await managedMcp.authorize(f.db, call)).id).toBe(c.connectionId);
  await f.db
    .update(userAgents)
    .set({ homeDeviceId: null })
    .where(eq(userAgents.id, x.agent.agentId));
  expect(await rejection(managedMcp.authorize(f.db, call))).toBeInstanceOf(AccessDeniedError);
  await f.db
    .update(userAgents)
    .set({ homeDeviceId: x.agent.device.id })
    .where(eq(userAgents.id, x.agent.agentId));
  expect((await managedMcp.authorize(f.db, call)).id).toBe(c.connectionId);
  await f.db
    .delete(member)
    .where(and(eq(member.organizationId, f.orgA), eq(member.userId, "alice")));
  expect(await rejection(managedMcp.authorize(f.db, call))).toBeInstanceOf(AccessDeniedError);
});

test("only the owner can answer a live gateway decision once and the host cannot consume it", async () => {
  const { input, x } = await running();
  const c = await create();
  await managedMcp.assign(f.db, { ...c, agentId: input.agentId, enabled: true });
  const { revision, grantVersion } = await managedMcp.authorize(f.db, { ...input, ...c });
  const open = (expiresAt: Date) =>
    managedMcp.openPrompt(f.db, {
      ...input,
      ...c,
      revision,
      grantVersion,
      tool: "search",
      expiresAt,
      payload: {
        type: "approval",
        title: "Share?",
        detail: null,
        options: [{ id: "once", label: "Once", style: "neutral" }],
      },
    });
  const { result: promptId } = await open(new Date(Date.now() + 45000));
  const alice = await ownerAgentWork(f.db, owner());
  const other = await ownerAgentWork(f.db, bob());
  const answer = { type: "approval" as const, optionId: "once" };
  expect(await rejection(other.respondToRequest(promptId, answer))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await managedMcp.promptAnswer(f.db, { ...input, promptId })).toBeNull();
  await alice.respondToRequest(promptId, answer);
  expect(await rejection(alice.respondToRequest(promptId, answer))).toBeInstanceOf(ConflictError);
  const device = await deviceAgentWork(f.db, x.agent.identity);
  expect(await device.requestAnswers()).toEqual([]);
  expect(await managedMcp.promptAnswer(f.db, { ...input, promptId })).toBe("once");
  await device.closeRequest(promptId, "delivered");
  expect(await rejection(managedMcp.promptAnswer(f.db, { ...input, promptId }))).toBeInstanceOf(
    ConflictError,
  );
  const expired = await open(new Date(0));
  expect(await rejection(alice.respondToRequest(expired.result, answer))).toBeInstanceOf(
    ConflictError,
  );
});

test("admission reserves once and enforces the per-assignment daily work budget", async () => {
  const { input } = await running();
  const c = await create();
  await managedMcp.assign(f.db, { ...c, agentId: input.agentId, enabled: true });
  const request = {
    ...input,
    connectionId: c.connectionId,
    tool: "search",
    requestId: crypto.randomUUID(),
    fingerprint: "arguments-hash",
  };
  await managedMcp.reserve(f.db, request);
  expect(await rejection(managedMcp.reserve(f.db, request))).toBeInstanceOf(ConflictError);
  await managedMcp.settle(f.db, { ...input, requestId: request.requestId, outcome: "succeeded" });
  const [audit] = await f.db
    .select()
    .from(idempotentRequests)
    .where(eq(idempotentRequests.operation, "managed_mcp_call"));
  expect(audit!.result).toMatchObject({
    outcome: "succeeded",
    connectionId: c.connectionId,
    tool: "search",
    turnId: input.turnId,
  });
  await f.db.update(managedMcpAssignments).set({ callsToday: 100 });
  await managedMcp.assign(f.db, { ...c, agentId: input.agentId, enabled: false });
  expect(await rejection(managedMcp.authorize(f.db, request))).toBeInstanceOf(AccessDeniedError);
  await managedMcp.assign(f.db, { ...c, agentId: input.agentId, enabled: true });
  expect(
    await rejection(managedMcp.reserve(f.db, { ...request, requestId: crypto.randomUUID() })),
  ).toBeInstanceOf(ConflictError);
  const [exhausted] = await f.db.select().from(managedMcpAssignments);
  expect(exhausted!.callsToday).toBe(100);
  await f.db.update(managedMcpAssignments).set({ budgetDay: "2000-01-01" });
  await managedMcp.reserve(f.db, { ...request, requestId: crypto.randomUUID() });
  const [renewed] = await f.db.select().from(managedMcpAssignments);
  expect(renewed!.callsToday).toBe(1);
});

test("managedMcp.list stays O(1) queries as connections grow and reserve validates live turn once", async () => {
  const { input } = await running();
  for (let i = 0; i < 10; i++) {
    const c = await create();
    await managedMcp.assign(f.db, { ...c, agentId: input.agentId, enabled: true });
  }
  const listRecorded = recordQueries();
  const listed = await managedMcp.list(listRecorded.db, owner());
  expect(listed.connections).toHaveLength(10);
  expect(listed.connections.every((c) => c.agentIds.includes(input.agentId))).toBe(true);
  // Before batching: 3*10 + 2 = 32 statements; batched: 3 statements.
  expect(listRecorded.queries.length).toBeLessThanOrEqual(3);

  const reserveRecorded = recordQueries();
  await managedMcp.reserve(reserveRecorded.db, {
    ...input,
    connectionId: listed.connections[0]!.id,
    tool: "search",
    requestId: crypto.randomUUID(),
    fingerprint: "budget-check",
  });
  const runningTurnChecks = reserveRecorded.queries.filter((q) =>
    q.includes('"agent_turns"."status" = $2'),
  );
  expect(runningTurnChecks).toHaveLength(1);
});
