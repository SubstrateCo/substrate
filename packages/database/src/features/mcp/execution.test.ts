import type { TurnContext, WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import {
  mcpTools,
  type McpOutput,
  type ServerToolName,
} from "@substrate/contracts/agent-tools/tools";
import { sessionKeys } from "@substrate/contracts/agent-work";
import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { ensureUserAgentActor } from "../../core/actors/provisioning";
import { organizationApps } from "../../core/apps/schema";
import { registerDevice } from "../../core/devices/repository";
import type { DatabaseExecutor } from "../../core/executor";
import { requestFingerprint } from "../../core/requests/once";
import { AccessDeniedError, AppDisabledError, ConflictError } from "../../errors";
import {
  actors,
  entities,
  member,
  user,
  userAgents,
  entityActivity,
  tasks,
  contactInteractions,
  messagingConversations,
  agentWorkItems,
  agentRequests,
  messageEntityReferences,
  messagingMessages,
  messagingParticipants,
} from "../../schema";
import { idempotentRequests } from "../../schema";
import { discardEffects } from "../../testing/connection";
import { contextConversation } from "../../testing/context";
import { setupDatabase } from "../../testing/database";
import { detail } from "../../testing/mcp";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { insertTurn, type TurnSpec } from "../../testing/turns";
import { crmStages } from "../crm/schema";
import { crmSettings } from "../crm/settings.schema";
import { createMessagingService } from "../messaging/service";
import { executeAgentTool as executeRawTool } from "./execution";
import { expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

const f = setupDatabase();

type CallIdentity = Omit<Parameters<typeof executeRawTool>[1], "installationId">;
const served = new WeakMap<TurnSpec, Map<string, Promise<TurnContext>>>();

function contextFor(identity: CallIdentity, spec: TurnSpec) {
  const byActor = served.get(spec) ?? new Map<string, Promise<TurnContext>>();
  served.set(spec, byActor);
  let context = byActor.get(identity.actorEntityId);
  if (!context) {
    context = (async () => {
      const [agent] = await f.db
        .select({
          agentId: userAgents.id,
          userId: userAgents.userId,
          homeDeviceId: userAgents.homeDeviceId,
          organizationId: actors.organizationId,
        })
        .from(actors)
        .innerJoin(userAgents, eq(userAgents.id, actors.userAgentId))
        .where(eq(actors.entityId, identity.actorEntityId));
      const row = await insertTurn(
        f.db,
        {
          agentId: agent!.agentId,
          actorId: identity.actorEntityId,
          device: { id: agent!.homeDeviceId! },
          identity: { userId: agent!.userId, organizationId: agent!.organizationId },
        },
        spec,
      );
      return { turnId: row.id, attempt: row.attempt };
    })();
    byActor.set(identity.actorEntityId, context);
  }
  return context;
}

async function executeRaw<K extends ServerToolName>(
  db: DatabaseExecutor,
  identity: CallIdentity,
  tool: K,
  input: WorkspaceApiRequest["input"],
  spec: TurnSpec,
) {
  return executeRawTool(
    db,
    { ...identity, installationId: spec.installationId },
    tool,
    input,
    await contextFor(identity, spec),
  );
}

async function executeCommittedTool<K extends ServerToolName>(
  ...args: [DatabaseExecutor, CallIdentity, K, WorkspaceApiRequest["input"], TurnSpec]
) {
  const committed = await executeRaw(...args);
  const { result } = committed;
  if ("pending" in result) throw new Error(`${args[2]} waits for approval`);
  return { ...committed, result };
}

async function executeAgentTool<K extends ServerToolName>(
  db: DatabaseExecutor,
  identity: CallIdentity,
  tool: K,
  input: WorkspaceApiRequest["input"],
  spec: TurnSpec,
) {
  const { result } = await executeCommittedTool(db, identity, tool, input, spec);
  // SAFETY: execution parses this payload with the schema registered for K.
  return { ...result, output: result.output as McpOutput<K> };
}
function trackedTransactions(failAfterWork = false) {
  let count = 0;
  const failure = new Error("Abort tool transaction");
  const track = (db: DatabaseExecutor, root = true): DatabaseExecutor =>
    discardEffects(
      new Proxy(db, {
        get(target, property: keyof DatabaseExecutor) {
          if (property !== "transaction") return target[property];
          return <T>(work: (tx: DatabaseExecutor) => Promise<T>) => {
            count++;
            return target.transaction(async (tx) => {
              const result = await work(track(tx, false));
              if (root && failAfterWork) throw failure;
              return result;
            });
          };
        },
      }),
    );
  return { db: track(f.db), count: () => count, failure };
}

const homeInstallation: string = crypto.randomUUID();
const turn = {
  key: sessionKeys.routine(crypto.randomUUID()),
  origin: null,
  kind: "interactive",
  installationId: homeInstallation,
} satisfies TurnSpec;

async function fixture() {
  await f.db.update(user).set({ emailVerified: true });
  const device = await registerDevice(f.db, "alice", {
    installationId: turn.installationId,
    name: "Laptop",
    platform: "win32",
  });
  const [agent] = await f.db
    .insert(userAgents)
    .values({
      userId: "alice",
      name: "Research",
      instructions: "",
      avatarCode: "100000",
      harness: "opencode",
      homeDeviceId: device.id,
    })
    .returning();
  const actor = await ensureUserAgentActor(f.db, {
    organizationId: f.orgA,
    userId: "alice",
    userAgentId: agent!.id,
  });
  const identity = { organizationId: f.orgA, userId: "alice", actorEntityId: actor.entityId };
  const human = createMessagingService(f.db, { organizationId: f.orgA, userId: "alice" });
  const project = await f.forActor(f.alice).projects.create({ name: "Work" });
  const call = async <K extends ServerToolName>(tool: K, input: WorkspaceApiRequest["input"]) =>
    // SAFETY: the result was parsed with the output schema registered for tool K.
    mcpTools[tool].output.parse(
      (await executeAgentTool(f.db, identity, tool, input, turn)).output,
    ) as McpOutput<K>;
  const createTask = (input: WorkspaceApiRequest["input"]) =>
    call("create_task", { requestId: crypto.randomUUID(), projectId: project.entityId, ...input });
  return { actor, agentId: agent!.id, identity, human, project, call, createTask };
}

const bobDesktop = () =>
  registerDevice(f.db, "bob", {
    installationId: turn.installationId,
    name: "Bob",
    platform: "linux",
  });

async function setCreatedAt(id: string, createdAt: string) {
  await f.db
    .update(messagingMessages)
    .set({ createdAt: new Date(createdAt) })
    .where(eq(messagingMessages.id, id));
}

test("disabled app tools reject fresh calls and cached writes from stale sessions", async () => {
  const { call, project } = await fixture();
  const input = {
    requestId: crypto.randomUUID(),
    projectId: project.entityId,
    title: "Remembered",
  };
  await call("create_task", input);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tasks")));
  expect(await rejection(call("create_task", input))).toBeInstanceOf(AppDisabledError);
  expect(await rejection(call("list_projects", {}))).toBeInstanceOf(AppDisabledError);
  expect(
    await rejection(
      call("create_crm_follow_up", {
        requestId: crypto.randomUUID(),
        entityId: project.entityId,
        projectEntityId: project.entityId,
        title: "Follow up",
        consentToTaskAudience: true,
      }),
    ),
  ).toBeInstanceOf(AppDisabledError);
  expect(await call("get_me", {})).toHaveProperty("actor");
});

test("dual-app tools batch their guard and reject either disabled app before cached receipts", async () => {
  const { call, identity, project } = await fixture();
  const account = await call("create_company", {
    requestId: crypto.randomUUID(),
    name: "Customer",
  });
  const input = {
    requestId: crypto.randomUUID(),
    entityId: account.record.entityId,
    projectEntityId: project.entityId,
    title: "Follow up",
    consentToTaskAudience: true,
  };
  const created = await call("create_crm_follow_up", input);
  const { db, queries } = recordQueries();
  const replay = await executeAgentTool(db, identity, "create_crm_follow_up", input, turn);
  expect(replay.output.id).toBe(created.id);
  const receiptIndex = queries.findIndex((query) => query.includes('"idempotent_requests"'));
  expect(receiptIndex).toBeGreaterThan(0);
  const guards = queries.slice(0, receiptIndex);
  expect(guards.filter((query) => query.includes('from "organization_apps"'))).toHaveLength(1);
  for (const app of ["tasks", "crm"] as const) {
    await f.db
      .update(organizationApps)
      .set({ enabled: false })
      .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, app)));
    for (const requestId of [input.requestId, crypto.randomUUID()]) {
      queries.length = 0;
      expect(
        await rejection(
          executeAgentTool(db, identity, "create_crm_follow_up", { ...input, requestId }, turn),
        ),
      ).toBeInstanceOf(AppDisabledError);
      expect(queries.some((query) => query.includes('"idempotent_requests"'))).toBe(false);
    }
    await f.db
      .update(organizationApps)
      .set({ enabled: true })
      .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, app)));
  }
});

test("company tools share companies with the workspace and replay without duplicate records", async () => {
  const { call } = await fixture();
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "alice-a"));
  const other = await f.forActor(f.bob).companies.createCompany({ name: "Partner" });
  const input = { requestId: crypto.randomUUID(), name: "Customer" };
  const created = await call("create_company", input);
  expect(created.record).not.toHaveProperty("ownerActorEntityId");
  expect(await call("create_company", input)).toEqual(created);
  const listed = await call("list_crm_records", { kind: "company", search: "Customer" });
  expect(listed.items.map((row) => row.entityId)).toEqual([created.record.entityId]);
  expect(
    detail("company", await call("get_record", { recordId: other.entityId })).record,
  ).toHaveProperty("company.name", "Partner");
  expect(await rejection(call("get_record", { recordId: crypto.randomUUID() }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(call("create_company", { ...input, name: "Different" }))).toBeInstanceOf(
    ConflictError,
  );
});

test("CRM message creation preserves agent-authored provenance and replays the current public record", async () => {
  const { call, actor } = await fixture();
  const { reply } = await contextConversation(f);
  const input = {
    kind: "company",
    fields: { name: "Reviewed company", summary: "Approved fact" },
    messageId: reply.id,
    requestId: crypto.randomUUID(),
    consentToRecordAudience: true,
    associate: true,
  };
  const created = await call("create_crm_from_message", input);
  expect(created.entityType).toBe("company");
  expect(created.record).toHaveProperty("company.name", "Reviewed company");
  await call("update_company", {
    requestId: crypto.randomUUID(),
    entityId: created.entityId,
    name: "Current company",
    summary: "Approved fact",
    website: null,
    domain: null,
  });
  const retry = await call("create_crm_from_message", input);
  expect(retry.entityId).toBe(created.entityId);
  expect(retry.record).toHaveProperty("company.name", "Current company");
  expect(retry.record).toHaveProperty("company.summary", "Approved fact");
  const refs = await f.db
    .select()
    .from(messageEntityReferences)
    .where(eq(messageEntityReferences.entityId, created.entityId));
  expect(refs.map((row) => row.purpose).toSorted((a, b) => a.localeCompare(b))).toEqual([
    "association",
    "source",
  ]);
  expect(
    refs.every(
      (row) => row.messageId === reply.id && row.createdByActorEntityId === actor.entityId,
    ),
  ).toBe(true);
  expect((await call("list_crm_records", { kind: "company" })).items).toHaveLength(1);
});

test("contact message creation replay requires current source access", async () => {
  const { call } = await fixture();
  const { reply, conversation } = await contextConversation(f);
  const input = {
    displayName: "Buyer",
    messageId: reply.id,
    requestId: crypto.randomUUID(),
    consentToContactAudience: true,
  };
  await call("create_contact_from_message", input);
  await f.db
    .update(messagingParticipants)
    .set({ leftAt: new Date() })
    .where(
      and(
        eq(messagingParticipants.conversationId, conversation.id),
        eq(messagingParticipants.actorEntityId, f.alice),
      ),
    );
  expect(await rejection(call("create_contact_from_message", input))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await f.db.select().from(messageEntityReferences)).toHaveLength(1);
});

test("CRM message creation replay rejects a deleted source without restoring its reference", async () => {
  const { call } = await fixture();
  const { reply } = await contextConversation(f);
  const input = {
    kind: "company",
    fields: { name: "Customer" },
    messageId: reply.id,
    requestId: crypto.randomUUID(),
    consentToRecordAudience: true,
  };
  await call("create_crm_from_message", input);
  await f.db
    .update(messagingMessages)
    .set({ deletedAt: new Date(), body: "" })
    .where(eq(messagingMessages.id, reply.id));
  const references = await f.db.select().from(messageEntityReferences);
  expect(await rejection(call("create_crm_from_message", input))).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(messageEntityReferences)).toEqual(references);
  expect((await call("list_crm_records", { kind: "company" })).items).toHaveLength(1);
});

test("CRM message creation replay cannot return an inaccessible created record", async () => {
  const { call } = await fixture();
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "alice-a"));
  const { reply } = await contextConversation(f);
  const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
  const company = await f.forActor(f.alice).companies.createCompany({ name: "Customer" });
  // A deal is shared through grants, so its creator can lose access to it.
  const input = {
    kind: "deal",
    fields: { title: "Sale", companyEntityId: company.entityId, stageId: stage!.id },
    messageId: reply.id,
    requestId: crypto.randomUUID(),
    consentToRecordAudience: true,
  };
  const created = await call("create_crm_from_message", input);
  await f
    .forActor(f.alice)
    .permissions.grant({ entityId: created.entityId, actorEntityId: f.bob, level: "owner" });
  await f
    .forActor(f.bob)
    .permissions.revoke({ entityId: created.entityId, actorEntityId: f.alice });
  expect(await rejection(call("create_crm_from_message", input))).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(messageEntityReferences)).toHaveLength(1);
});

test("CRM message creation replay refreshes hidden deal relationships instead of cached references", async () => {
  const { call } = await fixture();
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "alice-a"));
  const { reply } = await contextConversation(f);
  const bob = f.forActor(f.bob);
  const account = await bob.companies.createCompany({ name: "Private account name" });
  const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
  const input = {
    kind: "deal",
    fields: { title: "Sale", companyEntityId: account.entityId, stageId: stage!.id },
    messageId: reply.id,
    requestId: crypto.randomUUID(),
    consentToRecordAudience: true,
  };
  const created = await call("create_crm_from_message", input);
  expect(created.record).toHaveProperty("deal.companyEntityId", account.entityId);
  // Companies are shared with every member; a deleted company is the one nobody can read.
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, account.entityId));
  const retry = await call("create_crm_from_message", input);
  expect(retry.entityId).toBe(created.entityId);
  expect(retry.record).toHaveProperty("deal.companyEntityId", null);
  expect(retry.record).toHaveProperty("company", null);
  const serialized = JSON.stringify(retry);
  expect(serialized).not.toContain(account.entityId);
  expect(serialized).not.toContain("Private account name");
});

test("CRM MCP keeps the validated agent actor separate from human responsibility", async () => {
  const { call, actor } = await fixture();
  const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
  const company = await call("create_company", {
    requestId: crypto.randomUUID(),
    name: "Customer",
  });
  const deal = await call("create_crm_deal", {
    requestId: crypto.randomUUID(),
    title: "Sale",
    companyEntityId: company.record.entityId,
    stageId: stage!.id,
  });
  expect(deal.record.ownerActorEntityId).toBe(f.alice);
  const contact = await call("create_contact", {
    requestId: crypto.randomUUID(),
    displayName: "Buyer",
  });
  const interaction = await call("create_interaction", {
    requestId: crypto.randomUUID(),
    participants: [contact.record.entityId],
    kind: "call",
    occurredAt: "2026-11-12T10:00:00Z",
    summary: "Customer call.",
  });
  const [stored] = await f.db
    .select()
    .from(contactInteractions)
    .where(eq(contactInteractions.entityId, interaction.record.entityId));
  expect(stored!.createdByActorEntityId).toBe(actor.entityId);
  expect(interaction.record.actor).toEqual({
    type: "agent",
    displayName: "Agent on behalf of Alice",
  });
  expect(interaction.record).not.toHaveProperty("createdByActorEntityId");
});

test("CRM MCP interaction responses redact private agent identity for coworkers", async () => {
  const { call, actor, agentId } = await fixture();
  await f.db
    .update(userAgents)
    .set({ name: "Private customer research agent" })
    .where(eq(userAgents.id, agentId));
  const contact = await call("create_contact", {
    requestId: crypto.randomUUID(),
    displayName: "Buyer",
  });
  const interaction = await call("create_interaction", {
    requestId: crypto.randomUUID(),
    participants: [contact.record.entityId],
    kind: "call",
    occurredAt: "2026-11-12T10:00:00Z",
    summary: "Customer call.",
  });
  const [agent] = await f.db
    .insert(userAgents)
    .values({
      userId: "bob",
      name: "Coworker agent",
      instructions: "",
      avatarCode: "100000",
      harness: "opencode",
      homeDeviceId: (await bobDesktop()).id,
    })
    .returning();
  const coworker = await ensureUserAgentActor(f.db, {
    organizationId: f.orgA,
    userId: "bob",
    userAgentId: agent!.id,
  });
  const listed = (
    await executeAgentTool(
      f.db,
      { organizationId: f.orgA, userId: "bob", actorEntityId: coworker.entityId },
      "list_interactions",
      { entityId: contact.record.entityId },
      turn,
    )
  ).output;
  expect(listed.items).toMatchObject([
    {
      entityId: interaction.record.entityId,
      actor: { type: "agent", displayName: "Agent on behalf of Alice" },
    },
  ]);
  for (const response of [interaction.record, listed]) {
    const serialized = JSON.stringify(response);
    expect(serialized).not.toContain("createdByActorEntityId");
    expect(serialized).not.toContain(actor.entityId);
    expect(serialized).not.toContain(agentId);
    expect(serialized).not.toContain("Private customer research agent");
  }
});

test("CRM activity attributes the agent but coworkers see no private agent identity", async () => {
  const { call, actor, agentId } = await fixture();
  await f.db
    .update(userAgents)
    .set({ name: "Private sales strategist" })
    .where(eq(userAgents.id, agentId));
  const account = await call("create_company", {
    requestId: crypto.randomUUID(),
    name: "Customer",
  });
  const events = await f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.entityId, account.record.entityId));
  expect(events).toMatchObject([{ action: "created", actorEntityId: actor.entityId }]);
  // Bob reads the company as a workspace member; companies take no grants.
  const [coworkerAgent] = await f.db
    .insert(userAgents)
    .values({
      userId: "bob",
      name: "Coworker agent",
      instructions: "",
      avatarCode: "100000",
      harness: "opencode",
      homeDeviceId: (await bobDesktop()).id,
    })
    .returning();
  const coworkerActor = await ensureUserAgentActor(f.db, {
    organizationId: f.orgA,
    userId: "bob",
    userAgentId: coworkerAgent!.id,
  });
  const activity = (
    await executeAgentTool(
      f.db,
      { organizationId: f.orgA, userId: "bob", actorEntityId: coworkerActor.entityId },
      "list_activity",
      { recordId: account.record.entityId },
      turn,
    )
  ).output;
  expect(activity.items).toMatchObject([
    { action: "created", actor: { type: "agent", displayName: "Agent on behalf of Alice" } },
  ]);
  const serialized = JSON.stringify(activity);
  expect(serialized).not.toContain("Private sales strategist");
  expect(serialized).not.toContain(agentId);
  expect(serialized).not.toContain(actor.entityId);
});

test("CRM MCP contact wrappers record agent activity once per actual edit", async () => {
  const { call, actor } = await fixture();
  const create = { requestId: crypto.randomUUID(), displayName: "Buyer" };
  const contact = await call("create_contact", create);
  expect(await call("create_contact", create)).toEqual(contact);
  const update = {
    requestId: crypto.randomUUID(),
    entityId: contact.record.entityId,
    displayName: "Updated buyer",
  };
  await call("update_contact", update);
  await call("update_contact", update);
  const rows = await f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.entityId, contact.record.entityId));
  expect(rows).toHaveLength(2);
  expect(rows.every((row) => row.actorEntityId === actor.entityId)).toBe(true);
  expect(rows.find((row) => row.action === "updated")?.changedFields).toEqual(["displayName"]);
  const activity = await call("list_activity", { recordId: contact.record.entityId });
  expect(activity.items.map((row) => row.action).toSorted((a, b) => a.localeCompare(b))).toEqual([
    "created",
    "updated",
  ]);
});

test("CRM MCP contact writes retain committed context invalidation hints", async () => {
  const { identity } = await fixture();
  const created = await executeCommittedTool(
    f.db,
    identity,
    "create_contact",
    { requestId: crypto.randomUUID(), displayName: "Buyer" },
    turn,
  );
  const contact = mcpTools.create_contact.output.parse(created.result.output);
  const expected: RealtimeHint = {
    audience: realtimeKeys.entity(f.orgA, contact.record.entityId),
    domain: "records",
    entityType: "contact",
    entityId: contact.record.entityId,
    location: null,
    aspects: ["detail", "activity", "related"],
  };
  expect(created.hints).toContainEqual(expected);
  const updated = await executeCommittedTool(
    f.db,
    identity,
    "update_contact",
    {
      requestId: crypto.randomUUID(),
      entityId: contact.record.entityId,
      displayName: "Updated buyer",
    },
    turn,
  );
  expect(updated.hints).toContainEqual(expected);
});

test("CRM MCP runs unattended writes at once and blocks writes from another desktop", async () => {
  const { identity } = await fixture();
  const input = { requestId: crypto.randomUUID(), name: "Northwind" };
  expect(
    await rejection(
      executeAgentTool(f.db, identity, "create_company", input, {
        ...turn,
        installationId: crypto.randomUUID(),
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.forActor(f.alice).companies.listCompanies()).toEqual([]);
  const { result: background } = await executeRaw(f.db, identity, "create_company", input, {
    ...turn,
    kind: "unattended",
  });
  if ("pending" in background) throw new Error("create_company waited for approval");
  expect((await f.forActor(f.alice).companies.listCompanies()).map((row) => row.name)).toEqual([
    "Northwind",
  ]);
  expect(await f.db.select().from(agentRequests)).toEqual([]);
});

test("CRM interaction retries preserve a single manual interaction", async () => {
  const { call } = await fixture();
  const contact = await call("create_contact", {
    requestId: crypto.randomUUID(),
    displayName: "Buyer",
  });
  const input = {
    requestId: crypto.randomUUID(),
    participants: [String(contact.record.entityId)],
    kind: "call",
    occurredAt: "2026-11-12T10:00:00Z",
    summary: "Discussed the proposal.",
  };
  const interaction = await call("create_interaction", input);
  expect(await call("create_interaction", input)).toEqual(interaction);
  const timeline = await call("list_interactions", { entityId: input.participants[0]! });
  expect(timeline.items.map((row) => row.entityId)).toEqual([interaction.record.entityId]);
  expect(timeline.items[0]?.origin).toBe("manual");
  expect(timeline.items[0]?.occurredAt).toBe("2026-11-12T10:00:00.000Z");
});

test("CRM follow-up replay rebuilds the current task projection after a project move", async () => {
  const { call, project } = await fixture();
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "alice-a"));
  const bob = f.forActor(f.bob);
  const original = await bob.projects.create({ name: "Former private project" });
  await bob.permissions.grant({
    entityId: original.entityId,
    actorEntityId: f.alice,
    level: "edit",
  });
  const account = await call("create_company", {
    requestId: crypto.randomUUID(),
    name: "Customer",
  });
  const input = {
    requestId: crypto.randomUUID(),
    entityId: account.record.entityId,
    projectEntityId: original.entityId,
    title: "Call buyer",
    consentToTaskAudience: true,
  };
  const created = await call("create_crm_follow_up", input);
  expect(created.project.id).toBe(original.entityId);
  await f.db.execute(sql`with moved as (
    update ${entities} set access_entity_id = ${project.entityId} where entity_id = ${created.id} returning entity_id
  ) update ${tasks} set project_entity_id = ${project.entityId} where entity_id in (select entity_id from moved)`);
  await bob.permissions.revoke({ entityId: original.entityId, actorEntityId: f.alice });
  const retry = await call("create_crm_follow_up", input);
  expect(retry.id).toBe(created.id);
  expect(retry.project).toEqual({ id: project.entityId, name: "Work" });
  const serialized = JSON.stringify(retry);
  expect(serialized).not.toContain(original.entityId);
  expect(serialized).not.toContain("Former private project");
});

test("CRM interaction pagination reaches the 51st entry with stable occurrence-time ties", async () => {
  const { call } = await fixture();
  const repos = f.forActor(f.alice);
  const contact = await repos.contacts.create({ displayName: "Buyer" });
  const created = [];
  for (let index = 0; index < 51; index++)
    created.push(
      await repos.contactInteractions.createInteraction({
        participants: [contact.entityId],
        kind: "call",
        occurredAt: new Date("2026-11-12T10:00:00Z"),
        summary: `Call ${index}`,
      }),
    );
  const first = await call("list_interactions", { entityId: contact.entityId });
  expect(first.items).toHaveLength(50);
  expect(first.nextBefore).not.toBeNull();
  const second = await call("list_interactions", {
    entityId: contact.entityId,
    before: first.nextBefore,
  });
  expect(second.items).toHaveLength(1);
  expect(second.nextBefore).toBeNull();
  const actual = [...first.items, ...second.items].map((row) => row.entityId);
  const expected = created.map((row) => row.entityId).toSorted((a, b) => b.localeCompare(a));
  expect(actual).toEqual(expected);
  expect(new Set(actual).size).toBe(51);
});

test("CRM lists give no cursor when the last page is exactly full", async () => {
  const { call } = await fixture();
  const repos = f.forActor(f.alice);
  const contact = await repos.contacts.create({ displayName: "Buyer" });
  for (const summary of ["One", "Two"])
    await repos.contactInteractions.createInteraction({
      participants: [contact.entityId],
      kind: "call",
      occurredAt: new Date("2026-11-12T10:00:00Z"),
      summary,
    });
  const interactions = { entityId: contact.entityId, limit: 2 };
  expect((await call("list_interactions", interactions)).nextBefore).toBeNull();
  const first = await call("list_interactions", { ...interactions, limit: 1 });
  expect(first.nextBefore).not.toBeNull();

  await repos.contacts.create({ displayName: "Second buyer" });
  expect(
    (await call("list_crm_records", { kind: "contact", limit: 2 })).nextAfterEntityId,
  ).toBeNull();
  const page = await call("list_crm_records", { kind: "contact", limit: 1 });
  expect(page.nextAfterEntityId).not.toBeNull();
});

test("CRM deal replay rechecks related account access and stages reject stale versions", async () => {
  const { call } = await fixture();
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "alice-a"));
  const bob = f.forActor(f.bob);
  const account = await bob.companies.createCompany({ name: "Shared customer" });
  const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
  const input = {
    requestId: crypto.randomUUID(),
    title: "Sale",
    stageId: stage!.id,
    companyEntityId: account.entityId,
  };
  const deal = await call("create_crm_deal", input);
  const transition = {
    requestId: crypto.randomUUID(),
    entityId: deal.record.entityId,
    expectedVersion: 1,
    stageId: stage!.id,
    outcome: "won",
  };
  const won = await call("transition_crm_deal", transition);
  expect(won.record.outcome).toBe("won");
  expect(won.record.version).toBe(2);
  expect(await call("transition_crm_deal", transition)).toEqual(won);
  expect(
    await rejection(
      call("transition_crm_deal", {
        ...transition,
        requestId: crypto.randomUUID(),
        outcome: "open",
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  // Companies are shared with every member; a deleted company is the one nobody can read.
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, account.entityId));
  expect(await rejection(call("create_crm_deal", input))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(call("transition_crm_deal", transition))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("CRM MCP message publication retains provenance and returns later edits on retry", async () => {
  const { call } = await fixture();
  const { repos, reply } = await contextConversation(f);
  const contact = await repos.contacts.create({ displayName: "Buyer" });
  const input = {
    participants: [contact.entityId],
    messageId: reply.id,
    kind: "message",
    occurredAt: "2026-11-12T10:00:00Z",
    summary: "Approved summary.",
    consentToContactAudience: true,
  };
  const first = await call("publish_interaction", input);
  expect(first.record.origin).toBe("message_publication");
  await repos.contactInteractions.update(first.record.entityId, { summary: "Later correction." });
  const retry = await call("publish_interaction", input);
  expect(retry.record.entityId).toBe(first.record.entityId);
  expect(retry.record.summary).toBe("Later correction.");
  expect(
    (await f.db.select().from(messageEntityReferences)).filter(
      (row) => row.entityId === first.record.entityId,
    ),
  ).toMatchObject([{ messageId: reply.id, purpose: "source" }]);
  await repos.contactInteractions.softDelete(first.record.entityId);
  expect(await rejection(call("publish_interaction", input))).toBeInstanceOf(AccessDeniedError);
});

test("CRM MCP message associations link only the chosen record without publishing or waking", async () => {
  const { call } = await fixture();
  const { reply } = await contextConversation(f);
  const account = await call("create_company", {
    requestId: crypto.randomUUID(),
    name: "Customer",
  });
  const input = { messageId: reply.id, target: { type: "company", id: account.record.entityId } };
  const wakes = await f.db.select().from(agentWorkItems);
  const attached = await call("attach_message", input);
  const retry = await call("attach_message", input);
  expect(attached).toEqual({ changed: true });
  expect(retry).toEqual({ changed: false });
  expect(await f.db.select().from(messageEntityReferences)).toMatchObject([
    { entityId: account.record.entityId, purpose: "association" },
  ]);
  expect(await f.db.select().from(agentWorkItems)).toEqual(wakes);
  expect(await f.db.select().from(contactInteractions)).toEqual([]);
  const thread = await call("read_thread", { messageId: reply.id });
  expect(thread.replies.items.find((item) => item.id === reply.id)?.records).toEqual([
    { type: "company", id: account.record.entityId, title: "Customer", kind: "attachment" },
  ]);
  expect(
    detail("company", await call("get_record", { recordId: account.record.entityId })).linked,
  ).toMatchObject({
    messages: [{ kind: "attachment", id: reply.id }],
    messageCount: 1,
  });
  expect(await call("detach_message", input)).toEqual({ changed: true });
  expect(await f.db.select().from(messageEntityReferences)).toEqual([]);
  expect(
    detail("company", await call("get_record", { recordId: account.record.entityId })).record,
  ).toHaveProperty("company.name", "Customer");
});

test("CRM settings and pipeline reads do not initialize records, even unattended", async () => {
  const { identity } = await fixture();
  const settings = await executeAgentTool(
    f.db,
    identity,
    "get_crm_settings",
    {},
    { ...turn, kind: "unattended" },
  );
  expect(settings.output.settings.defaultCurrency).toBeNull();
  expect(
    (
      await executeAgentTool(
        f.db,
        identity,
        "get_crm_pipeline",
        {},
        { ...turn, kind: "unattended" },
      )
    ).output.stages,
  ).toEqual([]);
  expect(await f.db.select().from(crmSettings)).toEqual([]);
  expect(await f.db.select().from(crmStages)).toEqual([]);
});

test("CRM settings writes require current admin capability and never rewrite deals", async () => {
  const { call } = await fixture();
  const settingsInput = { requestId: crypto.randomUUID(), defaultCurrency: "EUR" };
  expect((await call("update_crm_settings", settingsInput)).settings.defaultCurrency).toBe("EUR");
  const account = await call("create_company", {
    requestId: crypto.randomUUID(),
    name: "Customer",
  });
  const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
  const base = { title: "Sale", companyEntityId: account.record.entityId, stageId: stage!.id };
  const explicit = await call("create_crm_deal", {
    ...base,
    requestId: crypto.randomUUID(),
    amount: "10",
    currency: "USD",
  });
  const unknown = await call("create_crm_deal", { ...base, requestId: crypto.randomUUID() });
  expect(explicit.record.currency).toBe("USD");
  expect(explicit.record.expectedCloseDate).toBeNull();
  expect(unknown.record.amount).toBeNull();
  expect(unknown.record.currency).toBeNull();
  await call("update_crm_settings", { requestId: crypto.randomUUID(), defaultCurrency: "GBP" });
  const after = detail("deal", await call("get_record", { recordId: explicit.record.entityId }));
  expect(after.record).toHaveProperty("deal.currency", "USD");
  expect(after.record).toHaveProperty("deal.amount", explicit.record.amount);
  expect(after.record).toHaveProperty("deal.expectedCloseDate", null);
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "alice-a"));
  expect(await rejection(call("update_crm_settings", settingsInput))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(
      call("update_crm_settings", { requestId: crypto.randomUUID(), defaultCurrency: "EUR" }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await call("get_crm_settings", {})).settings.defaultCurrency).toBe("GBP");
});

test("CRM follow-up tools use existing project tasks and expose permission-filtered core links", async () => {
  const { call, project } = await fixture();
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "alice-a"));
  const alice = f.forActor(f.alice);
  const account = await call("create_company", {
    requestId: crypto.randomUUID(),
    name: "Customer",
  });
  const [stage] = await f.forActor(f.bob).crm.ensurePipeline();
  const hidden = await f.forActor(f.bob).crm.createDeal({
    title: "Hidden",
    companyEntityId: account.record.entityId,
    stageId: stage!.id,
  });
  await f
    .forActor(f.bob)
    .permissions.grant({ entityId: hidden.entityId, actorEntityId: f.alice, level: "view" });
  await alice.links.create({ entityId: account.record.entityId, otherEntityId: hidden.entityId });
  await f.forActor(f.bob).permissions.revoke({ entityId: hidden.entityId, actorEntityId: f.alice });
  const input = {
    requestId: crypto.randomUUID(),
    entityId: account.record.entityId,
    projectEntityId: project.entityId,
    title: "Call buyer",
    dueDate: "2026-11-20",
    consentToTaskAudience: true,
  };
  const task = await call("create_crm_follow_up", input);
  expect(task.project.id).toBe(project.entityId);
  expect(task.dueDate).toBe("2026-11-20");
  expect(await call("create_crm_follow_up", input)).toEqual(task);
  const { linked } = detail(
    "company",
    await call("get_record", { recordId: account.record.entityId }),
  );
  expect(linked.records).toMatchObject([
    // The follow-up was created from the company, so it points at the company.
    { type: "task", id: task.id, relation: "created_from", direction: "incoming" },
  ]);
  expect(linked).toMatchObject({ recordCount: 1 });
  expect(
    detail("task", await call("get_record", { recordId: task.id })).linked.records,
  ).toMatchObject([
    {
      type: "company",
      id: account.record.entityId,
      relation: "created_from",
      direction: "outgoing",
    },
  ]);
  expect(await rejection(call("get_record", { recordId: hidden.entityId }))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("CRM message and entity links resolve all supported customer record types", async () => {
  const { call } = await fixture();
  const { reply } = await contextConversation(f);
  const account = await call("create_company", {
    requestId: crypto.randomUUID(),
    name: "Customer",
  });
  const contact = await call("create_contact", {
    requestId: crypto.randomUUID(),
    displayName: "Buyer",
  });
  const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
  const deal = await call("create_crm_deal", {
    requestId: crypto.randomUUID(),
    title: "Sale",
    companyEntityId: account.record.entityId,
    stageId: stage!.id,
  });
  const interaction = await call("create_interaction", {
    requestId: crypto.randomUUID(),
    participants: [contact.record.entityId],
    kind: "call",
    occurredAt: "2026-11-12T10:00:00Z",
    summary: "Customer call",
  });
  const targets = [
    { type: "company", id: account.record.entityId },
    { type: "contact", id: contact.record.entityId },
    { type: "deal", id: deal.record.entityId },
    { type: "contact_interaction", id: interaction.record.entityId },
  ] as const;
  for (const target of targets) {
    await call("attach_message", { messageId: reply.id, target });
    expect((await call("list_linked_messages", { target })).items).toMatchObject([
      { id: reply.id, kind: "attachment" },
    ]);
    if (target.type !== "company")
      await f
        .forActor(f.alice)
        .links.create({ entityId: account.record.entityId, otherEntityId: target.id });
  }
  const thread = await call("read_thread", { messageId: reply.id });
  expect(
    thread.replies.items
      .find((item) => item.id === reply.id)!
      .records.map((record) => record.type)
      .toSorted((a, b) => a.localeCompare(b)),
  ).toEqual(targets.map((target) => target.type).toSorted((a, b) => a.localeCompare(b)));
  const { linked } = detail(
    "company",
    await call("get_record", { recordId: account.record.entityId }),
  );
  expect(linked.records.map((record) => record.id).toSorted()).toEqual(
    targets
      .slice(1)
      .map((target) => target.id)
      .toSorted(),
  );
  expect(linked.recordCount).toBe(3);
});

test("committed MCP reads use one transaction and raw validation opens none", async () => {
  const { identity } = await fixture();
  const tracked = trackedTransactions();
  const result = await executeCommittedTool(tracked.db, identity, "get_me", {}, turn);
  expect(result.result.tool).toBe("get_me");
  expect(tracked.count()).toBe(1);
  expect(result.hints).toEqual([]);
  const invalid = trackedTransactions();
  expect(
    await rejection(executeAgentTool(invalid.db, identity, "get_record", {}, turn)),
  ).toBeInstanceOf(Error);
  expect(invalid.count()).toBe(0);
});

test("MCP writes roll back with their transaction", async () => {
  const { identity, project } = await fixture();
  const input = {
    recordId: (
      await f.forActor(f.alice).tasks.create({
        projectEntityId: project.entityId,
        title: "Atomic discussion",
      })
    ).entityId,
    requestId: crypto.randomUUID(),
  };
  const tracked = trackedTransactions(true);
  expect(
    await rejection(
      executeCommittedTool(tracked.db, identity, "get_record_discussion", input, turn),
    ),
  ).toBe(tracked.failure);
  expect(await f.db.select().from(messagingConversations)).toEqual([]);
  expect(await f.db.select().from(idempotentRequests)).toEqual([]);
});

test("concurrent identical MCP requests commit one task and one receipt", async () => {
  const { identity, project } = await fixture();
  const input = { requestId: crypto.randomUUID(), projectId: project.entityId, title: "Once" };
  const results = await Promise.all([
    executeCommittedTool(f.db, identity, "create_task", input, turn),
    executeCommittedTool(f.db, identity, "create_task", input, turn),
  ]);
  expect(results[0]!.result.output).toEqual(results[1]!.result.output);
  expect(await f.db.select().from(tasks)).toHaveLength(1);
  const receipts = await f.db.select().from(idempotentRequests);
  expect(receipts).toHaveLength(1);
  expect(receipts[0]).toMatchObject({
    operation: "create_task",
    fingerprint: requestFingerprint(mcpTools.create_task.input.parse(input)),
  });
});

test("cached tool output must still pass its output schema", async () => {
  const { identity, project } = await fixture();
  const input = { requestId: crypto.randomUUID(), projectId: project.entityId, title: "Once" };
  await executeCommittedTool(f.db, identity, "create_task", input, turn);
  await f.db.update(idempotentRequests).set({ result: sql`'{}'::jsonb` });
  expect(
    await rejection(executeCommittedTool(f.db, identity, "create_task", input, turn)),
  ).toBeInstanceOf(Error);
  expect(await f.db.select().from(tasks)).toHaveLength(1);
});

test("MCP discussion replies preserve provenance, references and notification hints without wakes", async () => {
  const { identity, project, call, actor } = await fixture();
  const repos = await f.forSession("alice");
  await repos.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  const { result: task } = await repos.tasks.create({
    projectEntityId: project.entityId,
    title: "Mention",
  });
  const { conversationId } = await call("get_record_discussion", {
    recordId: task.entityId,
    requestId: crypto.randomUUID(),
  });
  const body = `Hello @[person:${f.bob}] about @[task:${task.entityId}]`;
  const mcp = await executeCommittedTool(
    f.db,
    identity,
    "reply",
    {
      to: { conversationId },
      body,
      requestId: crypto.randomUUID(),
    },
    turn,
  );
  const sent = mcp.result.output;
  expect((await call("read_conversation", { conversationId })).items).toMatchObject([
    { id: sent.messageId, author: { id: actor.entityId }, text: body },
  ]);
  const [stored] = await f.db
    .select()
    .from(messagingMessages)
    .where(eq(messagingMessages.id, sent.messageId));
  expect(stored).toMatchObject({
    originTurnId: (await contextFor(identity, turn)).turnId,
    authorActorEntityId: actor.entityId,
  });
  expect(
    await f.db
      .select()
      .from(messageEntityReferences)
      .where(eq(messageEntityReferences.messageId, sent.messageId)),
  ).toEqual([
    expect.objectContaining({
      entityId: task.entityId,
      purpose: "mention",
      createdByActorEntityId: actor.entityId,
    }),
  ]);
  expect(await f.db.select().from(agentWorkItems)).toEqual([]);
  expect(mcp.hints).toContainEqual({
    audience: realtimeKeys.actor(f.orgA, f.bob),
    domain: "notifications",
  });
});

test("record discussion tools inherit view and comment access and recheck access on replay", async () => {
  const { call } = await fixture();
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Discussion permissions" });
  const task = await bob.tasks.create({ projectEntityId: project.entityId, title: "Shared task" });
  const input = { recordId: task.entityId, requestId: crypto.randomUUID() };
  expect(await rejection(call("get_record_discussion", input))).toBeInstanceOf(AccessDeniedError);
  await bob.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  const { conversationId } = await call("get_record_discussion", input);
  expect(await call("get_record_discussion", { ...input, requestId: crypto.randomUUID() })).toEqual(
    {
      conversationId,
    },
  );
  expect((await call("read_conversation", { conversationId })).items).toEqual([]);
  const reply = { requestId: crypto.randomUUID(), to: { conversationId }, body: "Discuss" };
  expect(await rejection(call("reply", reply))).toBeInstanceOf(AccessDeniedError);
  await bob.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "comment",
  });
  const sent = await call("reply", reply);
  const thread = await call("reply", {
    ...reply,
    requestId: crypto.randomUUID(),
    to: { conversationId, threadId: sent.messageId },
    body: "A reply",
  });
  expect((await call("read_thread", { messageId: sent.messageId })).replies.items).toMatchObject([
    { id: thread.messageId },
  ]);
  await bob.permissions.revoke({ entityId: project.entityId, actorEntityId: f.alice });
  expect(await rejection(call("get_record_discussion", input))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(call("read_conversation", { conversationId }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(call("reply", reply))).toBeInstanceOf(AccessDeniedError);
});

test("task tools use the owner's access, attribute writes and keep the source message across retries", async () => {
  const { actor, human, call } = await fixture();
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  const project = await f.forActor(f.bob).projects.create({ name: "Shared" });
  expect(await rejection(call("get_record", { recordId: project.entityId }))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f.forActor(f.bob).permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "edit",
  });
  const channel = await human.createConversation({ kind: "channel", name: "general" });
  const message = await human.sendMessage(channel.id, "Please follow up");
  const input = {
    requestId: crypto.randomUUID(),
    projectId: project.entityId,
    title: "Follow up",
    sourceMessageId: message.id,
  };
  const created = await call("create_task", input);
  expect(created.source).toEqual({
    type: "message",
    id: message.id,
    conversationId: channel.id,
    threadId: null,
  });
  expect(await call("create_task", input)).toEqual(created);
  expect(await rejection(call("create_task", { ...input, title: "Different" }))).toBeInstanceOf(
    ConflictError,
  );
  const events = await f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.entityId, created.id));
  expect(events).toHaveLength(2);
  expect(events.every((event) => event.actorEntityId === actor.entityId)).toBe(true);
  const [source] = await f.db
    .select()
    .from(messageEntityReferences)
    .where(eq(messageEntityReferences.entityId, created.id));
  expect(source).toMatchObject({ purpose: "source", createdByActorEntityId: actor.entityId });
  const discussionInput = {
    requestId: crypto.randomUUID(),
    recordId: created.id,
  };
  const { conversationId } = await call("get_record_discussion", discussionInput);
  expect(await call("get_record_discussion", discussionInput)).toEqual({ conversationId });
  const posted = await call("reply", {
    requestId: crypto.randomUUID(),
    to: { conversationId },
    body: "Working on it",
  });
  expect((await call("read_conversation", { conversationId })).items[0]).toMatchObject({
    id: posted.messageId,
    author: { id: actor.entityId },
  });
  const updated = await call("update_task", {
    requestId: crypto.randomUUID(),
    taskId: created.id,
    changes: { status: "completed" },
  });
  expect(updated).toMatchObject({
    status: "completed",
    discussionConversationId: conversationId,
    linked: { messageCount: 1 },
  });
  expect(
    detail("project", await call("get_record", { recordId: project.entityId })).taskCounts,
  ).toMatchObject({
    completed: 1,
    not_started: 0,
  });
  expect(
    (await call("list_tasks", { projectId: project.entityId, statuses: ["completed"] })).items.map(
      (item) => item.id,
    ),
  ).toEqual([created.id]);
  expect(
    (await call("list_task_activity", { taskId: created.id })).items.every(
      (item) => item.actor.type === "agent",
    ),
  ).toBe(true);
  const link = { messageId: message.id, target: { type: "task", id: created.id } };
  const attached = [await call("attach_message", link), await call("attach_message", link)];
  expect(attached).toEqual([{ changed: true }, { changed: false }]);
  const messageRecords = async () =>
    (await call("read_thread", { messageId: message.id })).root.records;
  expect(
    (await messageRecords()).map((record) => `${record.kind}:${record.id}`).toSorted(),
  ).toEqual([`attachment:${created.id}`, `origin:${created.id}`]);
  expect(await call("detach_message", link)).toEqual({ changed: true });
  expect(
    detail("task", await call("get_record", { recordId: created.id })).linked.messages.map(
      (item) => item.kind,
    ),
  ).toEqual(["origin"]);
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, created.id));
  expect(await messageRecords()).toEqual([]);
  await f.db.update(entities).set({ deletedAt: null }).where(eq(entities.entityId, created.id));
  await f
    .forActor(f.bob)
    .permissions.revoke({ entityId: project.entityId, actorEntityId: f.alice });
  expect(await rejection(call("create_task", input))).toBeInstanceOf(AccessDeniedError);
});

test("a task created from a thread reply links to a message that read_thread can open", async () => {
  const { human, call, createTask } = await fixture();
  const channel = await human.createConversation({ kind: "channel", name: "general" });
  const root = await human.sendMessage(channel.id, "Launch plan");
  const first = await human.sendMessage(channel.id, "We need a checklist", root.id);
  await human.sendMessage(channel.id, "Agreed", root.id);
  const task = await createTask({ title: "Write checklist", sourceMessageId: first.id });
  const [linked] = detail("task", await call("get_record", { recordId: task.id })).linked.messages;
  expect(linked).toMatchObject({
    id: first.id,
    threadId: root.id,
    text: "We need a checklist",
  });
  const thread = await call("read_thread", { messageId: linked!.id });
  expect(thread.root.body).toBe("Launch plan");
  expect(thread.replies.items.map((item) => item.body)).toEqual(["We need a checklist", "Agreed"]);
});

test("read_conversation shows older threads with replies in the window, with one cursor", async () => {
  const { human, call } = await fixture();
  const channel = await human.createConversation({ kind: "channel", name: "general" });
  const old = await human.sendMessage(channel.id, "old root");
  await setCreatedAt(old.id, "2026-11-06T12:00:00Z");
  const reply = await human.sendMessage(channel.id, "today's reply", old.id);
  await setCreatedAt(reply.id, "2026-11-07T15:00:00Z");
  for (const [body, createdAt] of [
    ["before", "2026-11-06T23:59:59Z"],
    ["start", "2026-11-07T00:00:00Z"],
    ["middle", "2026-11-07T12:00:00Z"],
    ["end", "2026-11-08T00:00:00Z"],
  ] as const)
    await setCreatedAt((await human.sendMessage(channel.id, body)).id, createdAt);
  const input = {
    conversationId: channel.id,
    since: "2026-11-07T00:00:00Z",
    until: "2026-11-08T00:00:00Z",
    limit: 2,
  };
  const first = await call("read_conversation", input);
  expect(first.items.map((item) => [item.text, item.includedBecause])).toEqual([
    ["old root", "thread_activity"],
    ["middle", "posted"],
  ]);
  expect(first.items[0]).toMatchObject({ replyCount: 1, truncated: false });
  const second = await call("read_conversation", { ...input, cursor: first.nextCursor });
  expect(second.items.map((item) => item.text)).toEqual(["start"]);
  expect(second.nextCursor).toBeNull();
  expect(
    await rejection(
      call("read_conversation", {
        ...input,
        since: "2026-11-06T00:00:00Z",
        cursor: first.nextCursor,
      }),
    ),
  ).toMatchObject({ message: expect.stringContaining("cursor") });
  expect(
    (await call("list_conversations", { activeSince: input.since })).items.map((item) => item.id),
  ).toEqual([channel.id]);
});

test("task counts and links leave out messages in conversations the caller cannot see", async () => {
  const { human, call, createTask, project } = await fixture();
  await f.forActor(f.alice).permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  const task = await createTask({ title: "Launch" });
  const bob = createMessagingService(f.db, { organizationId: f.orgA, userId: "bob" });
  const hidden = await bob.createConversation({ kind: "channel", name: "bob-only", private: true });
  await bob.sendMessage(hidden.id, `See @[task:${task.id}]`);
  const visible = await human.createConversation({ kind: "channel", name: "general" });
  const mention = await human.sendMessage(visible.id, `Working on @[task:${task.id}]`);
  const { linked } = detail("task", await call("get_record", { recordId: task.id }));
  expect(linked.messageCount).toBe(1);
  expect(linked.messages.map((item) => [item.kind, item.id])).toEqual([["mention", mention.id]]);
  expect(
    (await call("list_linked_messages", { target: { type: "task", id: task.id } })).items.map(
      (item) => item.id,
    ),
  ).toEqual([mention.id]);
});

test("get_record returns the parent and counts only live subtasks", async () => {
  const { call, createTask } = await fixture();
  const parent = await createTask({ title: "Launch" });
  const kept = await createTask({ title: "Checklist", parentTaskId: parent.id });
  const removed = await createTask({ title: "Dropped", parentTaskId: parent.id });
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, removed.id));
  expect(detail("task", await call("get_record", { recordId: parent.id }))).toMatchObject({
    parent: null,
    subtaskCount: 1,
    discussionConversationId: null,
  });
  expect(detail("task", await call("get_record", { recordId: kept.id })).parent).toEqual({
    id: parent.id,
    title: "Launch",
  });
});

test("assignees resolve by name and list_tasks accepts me for the agent's own tasks", async () => {
  const { actor, call, createTask, project } = await fixture();
  const [assignee] = (await call("list_assignees", { projectId: project.entityId, query: "resea" }))
    .items;
  expect(assignee).toEqual({
    id: actor.entityId,
    name: "Research",
    type: "agent",
    assignable: true,
  });
  const mine = await createTask({ title: "Mine", assigneeActorId: assignee!.id });
  await createTask({ title: "Unassigned" });
  expect(
    (await call("list_tasks", { projectId: project.entityId, assigneeActorId: "me" })).items.map(
      (item) => item.id,
    ),
  ).toEqual([mine.id]);
});

test("list_assignees also finds a person who cannot open the project yet, marked not assignable", async () => {
  const { call, project } = await fixture();
  const { items } = await call("list_assignees", { projectId: project.entityId, query: "bob" });
  expect(items).toEqual([{ id: f.bob, name: "Bob", type: "human", assignable: false }]);
});

test("list_assignees without a project finds everyone in the workspace", async () => {
  const { actor, call } = await fixture();
  expect((await call("list_assignees", { query: "bob" })).items).toEqual([
    { id: f.bob, name: "Bob", type: "human" },
  ]);
  expect((await call("list_assignees", {})).items.map((item) => item.id)).toContain(actor.entityId);
});

test("list_tasks reaches every match while the agent completes the tasks it has read", async () => {
  const { call, createTask, project } = await fixture();
  const created = [];
  for (const title of ["One", "Two", "Three", "Four", "Five"])
    created.push((await createTask({ title })).id);
  const input = { projectId: project.entityId, statuses: ["not_started"], limit: 2 };
  const seen: string[] = [];
  let cursor: string | null = null;
  do {
    const page: McpOutput<"list_tasks"> = await call(
      "list_tasks",
      cursor ? { ...input, cursor } : input,
    );
    for (const item of page.items) {
      seen.push(item.id);
      await call("update_task", {
        requestId: crypto.randomUUID(),
        taskId: item.id,
        changes: { status: "completed" },
      });
    }
    cursor = page.nextCursor;
  } while (cursor);
  expect(seen).toEqual(created.toReversed());
});

test("conversation pages never repeat a conversation or a thread that moves up", async () => {
  const { human, call } = await fixture();
  const names = ["first", "second", "third"];
  const channels = [];
  for (const [index, name] of names.entries()) {
    const channel = await human.createConversation({ kind: "channel", name });
    const root = await human.sendMessage(channel.id, name);
    await setCreatedAt(root.id, `2026-11-0${index + 1}T00:00:00Z`);
    channels.push({ channel, root });
  }
  const [first] = channels;
  const listed = await call("list_conversations", { limit: 1 });
  expect(listed.items.map((item) => item.name)).toEqual(["third"]);
  await human.sendMessage(first!.channel.id, "new activity");
  const rest = await call("list_conversations", { limit: 1, cursor: listed.nextCursor });
  expect(rest.items.map((item) => item.name)).toEqual(["second"]);

  const general = await human.createConversation({ kind: "channel", name: "general" });
  const roots = [];
  for (const [index, body] of ["a", "b", "c"].entries()) {
    const root = await human.sendMessage(general.id, body);
    await setCreatedAt(root.id, `2026-11-0${index + 1}T00:00:00Z`);
    roots.push(root);
  }
  const page = await call("read_conversation", { conversationId: general.id, limit: 1 });
  expect(page.items.map((item) => item.text)).toEqual(["c"]);
  await human.sendMessage(general.id, "a reply moves a up", roots[0]!.id);
  const next = await call("read_conversation", {
    conversationId: general.id,
    limit: 1,
    cursor: page.nextCursor,
  });
  expect(next.items.map((item) => item.text)).toEqual(["b"]);
});

test("conversations are named after other participants and sorted by latest activity", async () => {
  const { human, call } = await fixture();
  const dm = await human.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const channel = await human.createConversation({ kind: "channel", name: "general" });
  await setCreatedAt((await human.sendMessage(channel.id, "older")).id, "2026-11-06T00:00:00Z");
  await setCreatedAt((await human.sendMessage(dm.id, "newer")).id, "2026-11-07T00:00:00Z");
  expect((await call("list_conversations", {})).items.map((item) => item.name)).toEqual([
    "Bob",
    "general",
  ]);
});

test("conversation names leave out partners who have not consented", async () => {
  const { human, call, agentId } = await fixture();
  const group = await human.createConversation({
    kind: "group",
    emails: ["bob@example.com"],
    agentIds: [agentId],
  });
  await f.db.insert(messagingParticipants).values({
    conversationId: group.id,
    organizationId: f.orgB,
    actorEntityId: f.outsider,
    actorType: "human",
  });
  expect((await call("list_conversations", {})).items).toMatchObject([{ name: "Bob" }]);
});

test("get_me returns the agent, its owner's actor and the organization", async () => {
  const { actor, call } = await fixture();
  expect(await call("get_me", {})).toEqual({
    actor: { id: actor.entityId, name: "Research", type: "agent" },
    owner: { id: f.alice, name: "Alice" },
    organization: { id: f.orgA, name: "A" },
  });
});

test("name search pages with a cursor bound to its query", async () => {
  const { call, createTask } = await fixture();
  for (const title of ["Launch one", "Launch two", "Launch three"]) await createTask({ title });
  const input = { query: "Launch", type: "task", limit: 2 };
  const first = await call("search_names", input);
  expect(first.items).toHaveLength(2);
  const second = await call("search_names", { ...input, cursor: first.nextCursor });
  expect(second.items).toHaveLength(1);
  expect(second.nextCursor).toBeNull();
  expect(new Set([...first.items, ...second.items].map((item) => item.id)).size).toBe(3);
  expect(
    await rejection(call("search_names", { ...input, query: "Other", cursor: first.nextCursor })),
  ).toMatchObject({ message: expect.stringContaining("cursor") });
});

test("reply resolves the agent once and does not re-authenticate inside messaging", async () => {
  const { human, identity } = await fixture();
  const channel = await human.createConversation({ kind: "channel", name: "general" });
  const { db, queries } = recordQueries();
  const input = {
    requestId: crypto.randomUUID(),
    body: "Agent note",
    to: { conversationId: channel.id },
  };
  const sent = await executeCommittedTool(db, identity, "reply", input, turn);
  expect(
    (await human.listMessages(channel.id)).find((item) => item.id === sent.result.output.messageId)
      ?.authorType,
  ).toBe("agent");
  const identityReads = () => queries.filter((query) => query.includes('from "user"'));
  expect(identityReads()).toHaveLength(1);
  const conversationHint: RealtimeHint = {
    audience: realtimeKeys.conversation(channel.id),
    domain: "messaging",
    scope: "messages",
    messageId: sent.result.output.messageId,
    threadId: null,
  };
  expect(sent.hints).toContainEqual(conversationHint);
  queries.length = 0;
  const replay = await executeCommittedTool(db, identity, "reply", input, turn);
  expect(replay.result.output).toEqual(sent.result.output);
  expect(replay.hints).toEqual([conversationHint]);
  expect(identityReads()).toHaveLength(1);
});

test("read and write tools take no row locks", async () => {
  const { identity, project } = await fixture();
  const { db, queries } = recordQueries();
  await executeAgentTool(db, identity, "list_projects", {}, turn);
  await executeAgentTool(db, identity, "get_record", { recordId: project.entityId }, turn);
  const input = { requestId: crypto.randomUUID(), projectId: project.entityId, title: "Task" };
  await executeAgentTool(db, identity, "create_task", input, turn);
  expect(queries.some((query) => /for (no key )?(update|share)/i.test(query))).toBe(false);
});

test("failed source validation rolls back task creation; foreign owners and organizations cannot impersonate agents", async () => {
  const { identity, project, createTask } = await fixture();
  const before = (await f.forActor(f.alice).tasks.list(project.entityId)).length;
  expect(
    await rejection(createTask({ title: "No", sourceMessageId: crypto.randomUUID() })),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await f.forActor(f.alice).tasks.list(project.entityId)).length).toBe(before);
  expect(
    await rejection(
      executeAgentTool(f.db, { ...identity, userId: "bob" }, "list_projects", {}, turn),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(
      executeAgentTool(f.db, { ...identity, organizationId: f.orgB }, "list_projects", {}, turn),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("list_tasks without a project finds the owner's overdue tasks in every active project", async () => {
  const { call, project } = await fixture();
  const projects = f.forActor(f.alice).projects;
  const other = await projects.create({ name: "Other" });
  const archived = await projects.create({ name: "Old" });
  const task = (
    projectId: string,
    title: string,
    fields: { assigneeActorId: string; dueDate: string; status?: string },
  ) => call("create_task", { requestId: crypto.randomUUID(), projectId, title, ...fields });
  const late = await task(project.entityId, "Late", {
    assigneeActorId: "owner",
    dueDate: "2026-01-05",
  });
  const lateElsewhere = await task(other.entityId, "Late elsewhere", {
    assigneeActorId: "owner",
    dueDate: "2026-01-06",
  });
  await task(project.entityId, "Later", { assigneeActorId: "owner", dueDate: "2026-03-01" });
  await task(project.entityId, "Late, mine", { assigneeActorId: "me", dueDate: "2026-01-05" });
  await task(project.entityId, "Late, done", {
    assigneeActorId: "owner",
    dueDate: "2026-01-05",
    status: "completed",
  });
  await task(archived.entityId, "Late, archived", {
    assigneeActorId: "owner",
    dueDate: "2026-01-05",
  });
  await projects.archive(archived.entityId);
  expect(late.assignee).toMatchObject({ id: f.alice });

  const { items } = await call("list_tasks", {
    assigneeActorId: "owner",
    dueBefore: "2026-02-01",
    statuses: ["not_started", "in_progress", "in_review"],
  });
  expect(items.map((item) => `${item.title} in ${item.project.name}`).sort()).toEqual([
    "Late elsewhere in Other",
    "Late in Work",
  ]);
  expect(items.map((item) => item.id).sort()).toEqual([late.id, lateElsewhere.id].sort());
});

test("list_tasks without a project leaves out projects the owner cannot open", async () => {
  const { call } = await fixture();
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "alice-a"));
  const hidden = await f.forActor(f.bob).projects.create({ name: "Private" });
  await f.forActor(f.bob).tasks.create({ projectEntityId: hidden.entityId, title: "Secret" });
  expect((await call("list_tasks", {})).items).toEqual([]);
});

test("list_crm_records without a kind searches companies, contacts and deals, and names deal stages", async () => {
  const { call } = await fixture();
  const account = await call("create_company", {
    requestId: crypto.randomUUID(),
    name: "Acme Freight",
  });
  const contact = await call("create_contact", {
    requestId: crypto.randomUUID(),
    displayName: "Ann Acme",
    email: "ann@acme.example",
    companyEntityId: account.record.entityId,
    title: "Buyer",
  });
  expect(contact.record).toMatchObject({
    identifiers: [{ type: "email", value: "ann@acme.example", isPrimary: true }],
    affiliations: [{ affiliation: { companyEntityId: account.record.entityId, title: "Buyer" } }],
  });
  const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
  const deal = await call("create_crm_deal", {
    requestId: crypto.randomUUID(),
    title: "Acme pilot",
    companyEntityId: account.record.entityId,
    stageId: stage!.id,
  });
  await call("create_company", { requestId: crypto.randomUUID(), name: "Unrelated" });

  const found = await call("list_crm_records", { search: "acme" });
  expect(new Set(found.items.map((item) => item.kind))).toEqual(
    new Set(["company", "contact", "deal"]),
  );
  expect(found.items).toHaveLength(3);
  expect(found.items.find((item) => item.kind === "deal")).toMatchObject({
    entityId: deal.record.entityId,
    stageName: stage!.name,
  });
  const read = detail("deal", await call("get_record", { recordId: deal.record.entityId }));
  expect(read.record.deal).toMatchObject({ stageName: stage!.name });
});

test("a task hit of a search carries status, priority, due date and project, without a task read", async () => {
  const { call, createTask } = await fixture();
  await createTask({ title: "Renew zebra contract", dueDate: "2026-12-01", priority: "high" });
  const { items } = await call("search_content", { query: "zebra", type: "task" });
  expect(items).toMatchObject([
    {
      title: "Renew zebra contract",
      status: "not_started",
      priority: "high",
      dueDate: "2026-12-01",
      projectName: "Work",
    },
  ]);
});

test("transition_crm_deal without a stage closes the deal in the stage it is in", async () => {
  const { call } = await fixture();
  const stages = await f.forActor(f.alice).crm.ensurePipeline();
  const stage = stages.at(1)!;
  const account = await call("create_company", {
    requestId: crypto.randomUUID(),
    name: "Harbor",
  });
  const deal = await call("create_crm_deal", {
    requestId: crypto.randomUUID(),
    title: "Harbor pilot",
    companyEntityId: account.record.entityId,
    stageId: stage.id,
  });
  const won = await call("transition_crm_deal", {
    requestId: crypto.randomUUID(),
    entityId: deal.record.entityId,
    expectedVersion: 1,
    outcome: "won",
  });
  expect(won.record).toMatchObject({ outcome: "won", stageId: stage.id });
});

test("update_crm_deal changes only the supplied fields and keeps the deal's contacts", async () => {
  const { call } = await fixture();
  const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
  const account = await call("create_company", {
    requestId: crypto.randomUUID(),
    name: "Brightline",
    summary: "Freight broker.",
  });
  const contact = await call("create_contact", {
    requestId: crypto.randomUUID(),
    displayName: "Elena",
  });
  const deal = await call("create_crm_deal", {
    requestId: crypto.randomUUID(),
    title: "Annual plan",
    companyEntityId: account.record.entityId,
    contactEntityIds: [contact.record.entityId],
    primaryContactEntityId: contact.record.entityId,
    stageId: stage!.id,
    amount: "48000",
    currency: "USD",
    expectedCloseDate: "2026-12-18",
  });
  await call("update_crm_deal", {
    requestId: crypto.randomUUID(),
    entityId: deal.record.entityId,
    expectedVersion: 1,
    amount: "78000",
  });
  const read = detail("deal", await call("get_record", { recordId: deal.record.entityId }));
  expect(read.record.deal).toMatchObject({
    title: "Annual plan",
    amount: "78000.0000",
    currency: "USD",
    expectedCloseDate: "2026-12-18",
    companyEntityId: account.record.entityId,
  });
  expect(read.record.contacts).toMatchObject([
    { contact: { entityId: contact.record.entityId }, isPrimary: true },
  ]);

  await call("update_company", {
    requestId: crypto.randomUUID(),
    entityId: account.record.entityId,
    domain: "brightline.example",
  });
  const kept = detail("company", await call("get_record", { recordId: account.record.entityId }));
  expect(kept.record.company).toMatchObject({
    name: "Brightline",
    summary: "Freight broker.",
    domain: "brightline.example",
  });
});

test("a project hit of a search says whether the project is archived", async () => {
  const { call, project } = await fixture();
  const projects = f.forActor(f.alice).projects;
  const old = await projects.create({ name: "Old Work" });
  await projects.archive(old.entityId);
  const { items } = await call("search_names", { query: "work", type: "project" });
  expect(items.map((item) => [item.id, "archived" in item && item.archived])).toEqual(
    expect.arrayContaining([
      [project.entityId, false],
      [old.entityId, true],
    ]),
  );
});
