import { attentionHint, realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { commit } from "./core/effects";
import { workspaceContext } from "./core/session/workspace";
import { AccessDeniedError, ConflictError } from "./errors";
import { claimTurns } from "./features/agent-work/host/claims/claim";
import { proposeToolCall } from "./features/mcp/execution/proposals";
import { resolveAgentCall } from "./features/mcp/execution/turn";
import { createRepositories } from "./repositories";
import { connectionInvitations, member, notifications, organization, user } from "./schema";
import { agentWorkFixture, hostWork, ownerAgentWork } from "./testing/agent-work/agent-work";
import { dmTurn } from "./testing/agent-work/turns";
import { setupDatabase } from "./testing/database/database";
import { recordQueries } from "./testing/queries";
import { rejection } from "./testing/rejection";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("workspace reads reuse the scope already resolved by forSession", async () => {
  const channel = await f.messaging("alice").createConversation({ kind: "channel", name: "Scope" });
  const { db, queries } = recordQueries();
  const repositories = await createRepositories(db).forSession({
    userId: "alice",
    organizationId: f.orgA,
  });
  queries.length = 0;
  expect(await repositories.messaging.listMessages(channel.id)).toEqual([]);
  expect(await repositories.context.messagePage([])).toEqual([]);
  expect(await repositories.feed.hasUnread()).toBe(false);
  expect(await repositories.sharing.listConversations()).toEqual([]);
  expect(await repositories.agentWork.listStatus()).toEqual([]);
  expect(await repositories.agentWork.listConversationRequests(channel.id)).toEqual([]);
  expect(await repositories.connections.list()).toEqual({
    connections: [],
    invitations: [],
    admin: true,
  });
  expect(
    queries.filter(
      (query) => query.startsWith("select") && query.includes('from "user" inner join "member"'),
    ),
  ).toEqual([]);
  // Standalone domains are built lazily and memoized on first property access.
  expect(Object.getOwnPropertyDescriptor(repositories, "tasks")).toMatchObject({
    get: expect.any(Function),
  });
  expect(repositories.tasks).toBe(repositories.tasks);
});

test("standalone writes expose the same effects as transaction writes", async () => {
  const repositories = await f.forSession("alice");
  const created = await repositories.projects.create({ name: "Standalone" });
  expect(created.hints).toEqual([
    {
      audience: realtimeKeys.entity(f.orgA, created.result.entityId),
      domain: "records",
      entityType: "project",
      entityId: created.result.entityId,
      location: null,
      aspects: ["detail", "activity"],
    },
    {
      audience: realtimeKeys.entity(f.orgA, created.result.entityId),
      domain: "tasks",
      projectId: created.result.entityId,
    },
  ]);
  const direct = await repositories.tasks.create({
    projectEntityId: created.result.entityId,
    title: "Direct",
  });
  const grouped = await repositories.transaction((tx) =>
    tx.tasks.create({ projectEntityId: created.result.entityId, title: "Grouped" }),
  );
  expect(direct.result.title).toBe("Direct");
  expect(grouped.result.title).toBe("Grouped");
  const taskHint = (taskId: string): RealtimeHint => ({
    audience: realtimeKeys.entity(f.orgA, created.result.entityId),
    domain: "tasks",
    projectId: created.result.entityId,
    taskIds: [taskId],
  });
  const detailHint = (taskId: string): RealtimeHint => ({
    audience: realtimeKeys.entity(f.orgA, taskId),
    domain: "records",
    entityType: "task",
    entityId: taskId,
    location: created.result.entityId,
    aspects: ["detail", "activity"],
  });
  for (const { result, hints } of [direct, grouped])
    expect(hints).toEqual([detailHint(result.entityId), taskHint(result.entityId)]);
});

test("messaging collects send, reaction, membership and removal effects", async () => {
  const repositories = await f.forSession("alice");
  const channel = await repositories.messaging.createConversation({
    kind: "channel",
    name: "Updates",
  });
  // Membership changes refresh the conversation's row and members for its readers, not every
  // messaging query about it.
  const hint = {
    audience: realtimeKeys.conversation(channel.result.id),
    domain: "messaging" as const,
    scope: "members" as const,
  };
  expect(channel.hints).toEqual([
    {
      audience: realtimeKeys.entity(f.orgA, channel.result.id),
      domain: "records",
      entityType: "channel",
      entityId: channel.result.id,
      location: null,
      aspects: ["detail", "activity"],
    },
    hint,
  ]);
  const joined = await repositories.messaging.joinConversation(channel.result.id);
  expect(joined.hints).toEqual([]);
  const added = await repositories.messaging.addMembers(channel.result.id, ["bob@example.com"]);
  // A public channel's readers are the whole workspace; Bob also reads his own unread row.
  expect(added.hints).toEqual([
    hint,
    {
      audience: realtimeKeys.actor(f.orgA, f.bob),
      domain: "messaging",
      scope: "read",
      conversationId: channel.result.id,
    },
  ]);
  const duplicate = await repositories.messaging.addMembers(channel.result.id, ["bob@example.com"]);
  expect(duplicate.hints).toEqual([]);
  const sent = await repositories.messaging.sendMessage(
    channel.result.id,
    `Hello @[person:${f.bob}]`,
  );
  expect(sent.hints).toContainEqual({
    ...hint,
    scope: "messages",
    messageId: sent.result.id,
    threadId: null,
  });
  expect(sent.hints).toContainEqual({
    audience: realtimeKeys.actor(f.orgA, f.bob),
    domain: "notifications",
  });
  const reaction = await repositories.messaging.toggleReaction(sent.result.id, "👍");
  expect(reaction.result.active).toBe(true);
  expect(reaction.hints).toEqual([
    {
      ...hint,
      scope: "reactions",
      messageId: sent.result.id,
      threadId: null,
      actorId: f.alice,
      emoji: "\u{1F44D}",
    },
  ]);
  const bob = await f.forSession("bob");
  const left = await bob.messaging.leaveConversation(channel.result.id);
  expect(left.hints).toContainEqual({ audience: realtimeKeys.user("bob"), domain: "messaging" });
  const deleted = await repositories.messaging.deleteConversation(channel.result.id);
  expect(deleted.hints).toContainEqual({
    audience: realtimeKeys.organization(f.orgA),
    domain: "context",
  });
  expect(await repositories.messaging.listConversations()).toEqual([]);
});

test("a nested invitation returns hints and mail at both levels and an outbox only on commit", async () => {
  const repositories = await f.forSession("alice");
  const outer = await repositories.transaction((tx) =>
    tx.transaction((nested) => nested.connections.invite("outside@example.com")),
  );
  const hints: RealtimeHint[] = [
    { audience: realtimeKeys.actor(f.orgA, f.alice), domain: "access" },
    { audience: realtimeKeys.user("outsider"), domain: "access" },
  ];
  for (const committed of [outer.result, outer]) {
    expect(committed.hints).toEqual(hints);
    expect(committed.mail).toEqual(["sharing"]);
  }
  expect(outer.result.outbox).toBeUndefined();
  expect(outer.outbox?.changes).toEqual(hints.map((hint) => ({ ...hint, id: expect.any(String) })));
});

test("connection mail is collected only for queued invitations and survives no failed savepoint", async () => {
  const repositories = await f.forSession("alice");
  const failure = new Error("rollback sharing");
  const rolledBack = await repositories.transaction(async (tx) => {
    expect(
      await rejection(
        tx.transaction(async (nested) => {
          await nested.connections.invite("outside@example.com");
          throw failure;
        }),
      ),
    ).toBe(failure);
    return null;
  });
  expect(rolledBack).toEqual({ result: null, hints: [] });
  expect(await f.db.select().from(connectionInvitations)).toEqual([]);
  const invited = await repositories.connections.invite("outside@example.com");
  expect(invited.mail).toEqual(["sharing"]);
  const revoked = await repositories.connections.revoke(invited.result.id);
  expect(revoked.mail).toBeUndefined();
});

test("owner-session invitation acceptance checks the chosen workspace and decline needs no membership", async () => {
  const repositories = await f.forSession("alice");
  const invited = await repositories.connections.invite("outside@example.com");
  const owner = await createRepositories(f.db).forOwnerSession({ userId: "outsider" });
  expect(await rejection(owner.sharing.accept(invited.result.id, f.orgA))).toBeInstanceOf(
    AccessDeniedError,
  );
  const accepted = await owner.sharing.accept(invited.result.id, f.orgB);
  expect(accepted.result.status).toBe("accepted");
  expect(accepted.hints).toContainEqual({
    audience: realtimeKeys.organization(f.orgB),
    domain: "access",
  });
  expect(accepted.mail).toBeUndefined();
  await f.db.insert(organization).values({ id: "org-c", name: "C", slug: "c" });
  await f.db
    .insert(member)
    .values({ id: "carol-c", userId: "alice", organizationId: "org-c", role: "owner" });
  const another = await (
    await f.forSession("alice", "org-c")
  ).connections.invite("outside@example.com");
  await f.db.delete(member).where(eq(member.userId, "outsider"));
  const declined = await owner.sharing.decline(another.result.id);
  expect(declined.result.declined).toBe(true);
  expect(declined.hints).toContainEqual({
    audience: realtimeKeys.user("outsider"),
    domain: "access",
  });
  expect(declined.mail).toBeUndefined();
});

test("feed read hints reflect changed rows and repeated reads cause no echo", async () => {
  const alice = await f.forSession("alice");
  const { result: project } = await alice.projects.create({ name: "Notifications" });
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  const { result: task } = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Assigned",
    assigneeActorEntityId: f.bob,
  });
  const bob = await f.forSession("bob");
  const read = await bob.feed.markEntityRead(task.entityId);
  expect(read.hints).toEqual([
    { audience: realtimeKeys.user("bob"), domain: "notifications", scope: "read" },
    attentionHint("bob", f.orgA),
  ]);
  expect((await bob.feed.markEntityRead(task.entityId)).hints).toEqual([]);
  expect((await bob.feed.markAllRead()).hints).toEqual([
    { audience: realtimeKeys.user("bob"), domain: "notifications", scope: "read" },
    attentionHint("bob", f.orgA),
  ]);
  expect((await bob.feed.markAllRead()).hints).toEqual([]);
});

test("owner agent writes return committed effects", async () => {
  const owner = await createRepositories(f.db).forOwnerSession({
    userId: "alice",
    organizationId: f.orgA,
  });
  const saved = await owner.agents.saveAgent({
    name: "Helper",
    instructions: "Help",
    harness: "opencode",
    maxConcurrentTurns: 3,
    enabled: true,
    disabledApps: [],
    substrateGuide: true,
  });
  expect(saved.hints).toEqual([
    { audience: realtimeKeys.user("alice"), domain: "agents" },
    { audience: realtimeKeys.organization(f.orgA), domain: "profile" },
  ]);
  const deleted = await owner.agents.deleteAgent(saved.result.id);
  expect(deleted.hints).toEqual(saved.hints);
  expect((await owner.agents.list()).agents).toEqual([]);
});

test("owner writes recheck the account after the repositories were created", async () => {
  const owner = await createRepositories(f.db).forOwnerSession({ userId: "alice" });
  const id = crypto.randomUUID();
  await f.db.update(user).set({ emailVerified: false }).where(eq(user.id, "alice"));
  const writes = [
    () => owner.notifications.update({ sound: false }),
    () => owner.push.remove("https://push.example.com/subscription"),
    () => owner.devices.register({ installationId: id, name: "Desktop", platform: "win32" }),
    () => owner.agents.deleteAgent(id),
    () => owner.sharing.decline(id),
  ];
  for (const write of writes) expect(await rejection(write())).toBeInstanceOf(AccessDeniedError);
});

test("MCP proposals and approved actions expose owner and confirmed notification effects", async () => {
  const { owner, agent, agentIdentity, dm, turn } = await agentWorkFixture(f);
  const context = await turn(dmTurn(dm.id));
  const repositories = await f.forSession("alice");
  const { result: project } = await repositories.projects.create({ name: "Approval" });
  await repositories.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  const proposed = await commit(f.db, async (tx) => {
    const { context: ctx } = await workspaceContext(tx, agentIdentity);
    const { installationId } = agent.identity;
    const live = (await resolveAgentCall(tx, { ...agentIdentity, installationId }, context)).live();
    return proposeToolCall(
      ctx,
      agentIdentity,
      { entityId: agent.actorId, userAgentId: agent.agentId },
      live,
      {
        tool: "create_tasks",
        input: {
          records: [{ projectId: project.entityId, title: "Follow up", assigneeActorId: f.bob }],
        },
      },
    );
  });
  const ownerHint = {
    audience: realtimeKeys.user("alice"),
    domain: "agent-work" as const,
    workOrganizationId: f.orgA,
  };
  // The proposing host has APPROVAL_PENDING in its call result, so its hint names it as the cause,
  // and the proposal needs the owner. The owner's approval wakes the host without a scope.
  expect(proposed.hints).toEqual([{ ...ownerHint, scope: "host-attention" }]);
  const ownerWork = await ownerAgentWork(f.db, owner);
  const approved = await ownerWork.approveProposal(proposed.result);
  expect(approved.result.outcome.status).toBe("executed");
  expect(approved.hints).toContainEqual(ownerHint);
  expect(approved.hints).toContainEqual(
    expect.objectContaining({
      audience: realtimeKeys.entity(f.orgA, project.entityId),
      domain: "tasks",
      projectId: project.entityId,
    }),
  );
  expect(approved.hints).toContainEqual({
    audience: realtimeKeys.actor(f.orgA, f.bob),
    domain: "notifications",
  });
  expect(await rejection(ownerWork.approveProposal(proposed.result))).toBeInstanceOf(ConflictError);
  expect(
    await f.db.select().from(notifications).where(eq(notifications.kind, "assignment")),
  ).toHaveLength(1);
});

test("a host claim exposes the owner's agent-work hint, and an empty claim exposes none", async () => {
  const { agent, alice, dm } = await agentWorkFixture(f);
  const host = await hostWork(f.db, agent.identity);
  expect((await host.claim({})).hints).toEqual([]);
  await alice.sendMessage(dm.id, "Summarize the week");
  const later = new Date(Date.now() + 5_000);
  const claimed = await commit(f.db, (tx) =>
    claimTurns(tx, { ...agent.identity, deviceId: agent.device.id }, {}, later),
  );
  expect(claimed.result).toHaveLength(1);
  // The claiming host has the claim in its response, so the hint names it as the cause.
  expect(claimed.hints).toEqual([
    {
      audience: realtimeKeys.user("alice"),
      domain: "agent-work",
      scope: "host",
      workOrganizationId: f.orgA,
    },
  ]);
});

test("a private conversation's membership changes reach its readers and the admins, not the workspace", async () => {
  const bob = await f.forSession("bob");
  const secret = await bob.messaging.createConversation({
    kind: "channel",
    name: "Secret",
    private: true,
  });
  const members = {
    audience: realtimeKeys.conversation(secret.result.id),
    domain: "messaging" as const,
    scope: "members" as const,
  };
  // Alice owns the workspace: her managed list shows the conversation's member count.
  const admin = {
    audience: realtimeKeys.actor(f.orgA, f.alice),
    domain: "messaging" as const,
    scope: "members" as const,
    conversationId: secret.result.id,
  };
  const added = await bob.messaging.addMembers(secret.result.id, ["alice@example.com"]);
  expect(added.hints).toEqual([
    members,
    {
      audience: realtimeKeys.actor(f.orgA, f.alice),
      domain: "messaging",
      scope: "read",
      conversationId: secret.result.id,
    },
    admin,
  ]);
  const removed = await bob.messaging.removeMember(secret.result.id, f.alice);
  // The removed person loses access, so their devices recheck it in full.
  expect(removed.hints).toEqual([
    members,
    admin,
    { audience: realtimeKeys.user("alice"), domain: "access" },
  ]);
});
