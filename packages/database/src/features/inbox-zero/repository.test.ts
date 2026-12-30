import {
  defaultInboxConfig,
  inboxConfigWrite,
  type InboxConfig,
  type InboxSource,
} from "@substrate/contracts/inbox-zero";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { actors } from "../../core/actors/schema";
import { userAgents } from "../../core/actors/user-agents.schema";
import { entityGrants } from "../../core/permissions/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { measureDatabaseWork } from "../../measurement";
import { ActorRepositories } from "../../repositories";
import { agentIdentity } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries, selectsFrom } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { messagingParticipants } from "../messaging/schema";
import { inboxOwner, readInboxConfig } from "./sources";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const tasks = (projectId: string | null, name = "My work"): InboxSource => ({
  id: crypto.randomUUID(),
  kind: "tasks",
  projectId,
  name,
  enabled: true,
});
const config = (sources: InboxSource[], revision = 0): InboxConfig => ({
  revision,
  defaultView: true,
  sources,
});
async function read(actorEntityId = f.alice, organizationId = f.orgA) {
  const ctx = RepositoryContext.forRead(f.db, { actorEntityId, organizationId });
  return readInboxConfig(ctx, await inboxOwner(ctx));
}

test("personal inbox settings persist in order, stay private, and hint only their owner", async () => {
  expect(await read()).toEqual(defaultInboxConfig);
  const project = await f.forActor(f.alice).projects.create({ name: "Launch" });
  const input = config([tasks(project.entityId, "Launch"), tasks(null)]);
  const changed = await f
    .forActor(f.alice)
    .transaction((repos) => repos.inboxZero.configure(input));
  expect(changed.result).toEqual({ ...input, revision: 1 });
  expect(await read()).toEqual(changed.result);
  expect(changed.hints).toContainEqual({
    audience: realtimeKeys.actor(f.orgA, f.alice),
    domain: "inbox-zero",
  });
  expect(await read(f.bob)).toEqual(defaultInboxConfig);
  expect(await read(f.outsider, f.orgB)).toEqual(defaultInboxConfig);
});

test("stale inbox replacement preserves the saved sources and default view", async () => {
  const repo = f.forActor(f.alice).inboxZero;
  const saved = await repo.configure(config([tasks(null)]));
  expect(
    await rejection(repo.configure({ revision: 0, sources: [], defaultView: false })),
  ).toBeInstanceOf(ConflictError);
  expect(await read()).toEqual(saved);
});

test("listing a human inbox resolves its owner once and rechecks active status each time", async () => {
  const saved = await f.forActor(f.alice).inboxZero.configure(config([]));
  const recorded = recordQueries();
  const repo = new ActorRepositories(recorded.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  }).inboxZero;
  const page = await repo.list({});
  expect(page.config).toEqual(saved);
  expect(page.total).toBe(0);
  expect(recorded.queries.filter((query) => selectsFrom(query, "actors"))).toHaveLength(1);
  // Empty queues need only the active actor, config and source queries.
  expect(recorded.queries.length).toBeLessThanOrEqual(3);
  await f.db.update(actors).set({ disabledAt: new Date() }).where(eq(actors.entityId, f.alice));
  expect(await rejection(repo.list({}))).toBeInstanceOf(AccessDeniedError);
});

test("inaccessible and cross-workspace sources roll back the whole replacement", async () => {
  const repo = f.forActor(f.alice).inboxZero;
  const saved = await repo.configure(config([tasks(null)]));
  const hidden = await f.forActor(f.bob).projects.create({ name: "Private" });
  const foreign = await f.forActor(f.outsider, f.orgB).projects.create({ name: "Foreign" });
  for (const project of [hidden, foreign]) {
    expect(
      await rejection(repo.configure(config([tasks(null), tasks(project.entityId)], 1))),
    ).toBeInstanceOf(AccessDeniedError);
    expect(await read()).toEqual(saved);
  }
});

test("source references must be projects or channels, not another readable record", async () => {
  expect(
    await rejection(f.forActor(f.alice).inboxZero.configure(config([tasks(f.alice)]))),
  ).toBeInstanceOf(AccessDeniedError);
  const direct = await f.messaging("alice").createConversation({
    kind: "dm",
    emails: ["bob@example.com"],
  });
  expect(
    await rejection(
      f.forActor(f.alice).inboxZero.configure(
        config([
          {
            id: crypto.randomUUID(),
            kind: "channel",
            conversationId: direct.id,
            name: "Not a channel",
            enabled: true,
          },
        ]),
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await read()).toEqual(defaultInboxConfig);
});

test("direct inbox writes reject blank and duplicate sources and normalize valid ones", async () => {
  const repo = f.forActor(f.alice).inboxZero;
  const source = tasks(null, "  Work  ");
  for (const sources of [[tasks(null, "  ")], [source, { ...source }], [source, tasks(null)]])
    expect(await rejection(repo.configure(config(sources)))).toBeInstanceOf(ValidationError);
  expect(await read()).toEqual(defaultInboxConfig);
  await repo.configure(config([{ ...source, id: source.id.toUpperCase() }]));
  expect((await read()).sources).toEqual([{ ...source, name: "Work" }]);
});

test("validated inbox sources stay immutable and edited copies are checked again", async () => {
  const repo = f.forActor(f.alice).inboxZero;
  const input = inboxConfigWrite.parse(config([tasks(null, "  Work  ")]));
  const source = input.sources[0]!;
  expect(Reflect.set(source, "name", "")).toBe(false);
  expect(Reflect.set(input.sources, 0, tasks(null, ""))).toBe(false);
  const edited = { ...input, sources: [{ ...source, name: "" }] };
  expect(await rejection(repo.configure(edited))).toBeInstanceOf(ValidationError);
  expect((await repo.configure(input)).sources).toEqual([{ ...source, name: "Work" }]);
});

test("a private channel source needs the owner's current channel access", async () => {
  const channel = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "Personal queue",
    private: true,
  });
  const source: InboxSource = {
    id: crypto.randomUUID(),
    kind: "channel",
    conversationId: channel.id,
    name: "Channel work",
    enabled: false,
  };
  const saved = await f.forActor(f.alice).inboxZero.configure(config([source]));
  expect(await read()).toEqual(saved);
  expect(await rejection(f.forActor(f.bob).inboxZero.configure(config([source])))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await read(f.bob)).toEqual(defaultInboxConfig);
});

test("private channel members and their agents can configure and list owner-visible work", async () => {
  const bob = f.messaging("bob");
  const channel = await bob.createConversation({
    kind: "channel",
    name: "Member queue",
    private: true,
    emails: ["alice@example.com"],
  });
  const root = await bob.sendMessage(channel.id, "Member-visible work");
  const source: InboxSource = {
    id: crypto.randomUUID(),
    kind: "channel",
    conversationId: channel.id,
    name: "Shared channel work",
    enabled: true,
  };
  const member = f.forActor(f.alice).inboxZero;
  const saved = await member.configure(config([source]));
  const page = await member.list({});
  expect(page.config).toEqual(saved);
  expect(page.counts).toEqual({ [source.id]: 1 });
  expect(page.items).toMatchObject([{ kind: "thread", messageId: root.id }]);
  const { actor } = await agentIdentity(f);
  const agent = f.forActor(actor.entityId).inboxZero;
  const changed = await agent.configure({
    ...saved,
    sources: [{ ...source, name: "Agent-configured channel" }],
  });
  const agentPage = await agent.list({});
  expect(agentPage.config).toEqual(changed);
  expect(agentPage.counts).toEqual({ [source.id]: 1 });
  expect(agentPage.items).toMatchObject([{ kind: "thread", messageId: root.id }]);
  expect((await member.list({})).config).toEqual(changed);
  // The agent's own membership must not retain access after its owner leaves.
  await f.db.insert(messagingParticipants).values({
    conversationId: channel.id,
    organizationId: f.orgA,
    actorEntityId: actor.entityId,
    actorType: "agent",
  });
  await f.messaging("alice").leaveConversation(channel.id);
  for (const repo of [member, agent]) {
    const hidden = await repo.list({});
    expect(hidden.config.sources).toEqual([]);
    expect(hidden.total).toBe(0);
    expect(hidden.items).toEqual([]);
  }
  expect(await rejection(agent.configure({ ...changed, sources: [] }))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("human edits preserve revoked sources without exposing their names", async () => {
  const project = await f.forActor(f.bob).projects.create({ name: "Private project" });
  await f.forActor(f.bob).permissions.change({
    type: "project",
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  const repo = f.forActor(f.alice).inboxZero;
  const saved = await repo.configure(
    config([tasks(null), tasks(project.entityId, "Sensitive source")]),
  );
  await f.db
    .delete(entityGrants)
    .where(
      and(eq(entityGrants.entityId, project.entityId), eq(entityGrants.actorEntityId, f.alice)),
    );
  const visible = await read();
  expect(visible.sources).toEqual([saved.sources[0]!]);
  const changed = await repo.configure({
    ...visible,
    defaultView: false,
    sources: [{ ...visible.sources[0]!, name: "Renamed visible source" }],
  });
  expect(changed).toEqual({
    revision: 2,
    defaultView: false,
    sources: [{ ...visible.sources[0]!, name: "Renamed visible source" }],
  });
  expect(await read()).toEqual(changed);
  await f.forActor(f.bob).permissions.change({
    type: "project",
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  expect(await read()).toEqual({
    ...changed,
    sources: [changed.sources[0]!, saved.sources[1]!],
  });
});

test("hidden source ID and target collisions reject replacement without changing settings", async () => {
  const project = await f.forActor(f.alice).projects.create({ name: "Temporarily hidden" });
  const source = tasks(project.entityId, "Preserve this source");
  const repo = f.forActor(f.alice).inboxZero;
  const saved = await repo.configure(config([source]));
  await f.db.delete(entityGrants).where(eq(entityGrants.entityId, project.entityId));
  for (const collision of [
    { ...tasks(null), id: source.id },
    tasks(project.entityId, "Do not overwrite the hidden source"),
  ]) {
    expect(await rejection(repo.configure(config([collision], 1)))).toBeInstanceOf(ConflictError);
    expect(await read()).toEqual({ ...saved, sources: [] });
  }
  await f.db.insert(entityGrants).values({
    organizationId: f.orgA,
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "owner",
  });
  expect(await read()).toEqual(saved);
});

test("preserved hidden sources count toward the cap while accessible edits still work", async () => {
  const sources: InboxSource[] = [];
  await f.forActor(f.alice).transaction(async (repos) => {
    for (let index = 0; index < 50; index++) {
      const project = await repos.projects.create({ name: `Project ${index}` });
      sources.push(tasks(project.entityId, `Source ${index}`));
    }
  });
  const hidden = sources[0]!;
  const repo = f.forActor(f.alice).inboxZero;
  await repo.configure(config(sources));
  await f.db
    .delete(entityGrants)
    .where(eq(entityGrants.entityId, hidden.kind === "tasks" ? hidden.projectId! : ""));
  const visible = await read();
  expect(visible.sources).toEqual(sources.slice(1));
  expect(
    await rejection(
      repo.configure({
        ...visible,
        sources: [...visible.sources, tasks(null)],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await read()).toEqual(visible);
  const changed = await repo.configure({ ...visible, defaultView: false });
  expect(changed).toEqual({ ...visible, revision: 2, defaultView: false });
  await f.db.insert(entityGrants).values({
    organizationId: f.orgA,
    entityId: hidden.kind === "tasks" ? hidden.projectId! : "",
    actorEntityId: f.alice,
    level: "owner",
  });
  expect(await read()).toEqual({ ...changed, sources });
});

test("validating fifty source references uses the same statement budget as one", async () => {
  const sources = [tasks(null)];
  await f.forActor(f.alice).transaction(async (repos) => {
    for (let index = 1; index < 50; index++) {
      const project = await repos.projects.create({ name: `Project ${index}` });
      sources.push(tasks(project.entityId, `Source ${index}`));
    }
  });
  const repo = f.forActor(f.alice).inboxZero;
  const one = await measureDatabaseWork(() => repo.configure(config(sources.slice(0, 1))));
  const fifty = await measureDatabaseWork(() => repo.configure(config(sources, 1)));
  expect(one.result.sources).toEqual(sources.slice(0, 1));
  expect(fifty.result.sources).toEqual(sources);
  expect(fifty.statements).toBeLessThanOrEqual(one.statements);
  expect(await read()).toEqual(fifty.result);
});

test("agents use their owner's config and cannot erase sources hidden by their app scope", async () => {
  const saved = await f.forActor(f.alice).inboxZero.configure(config([tasks(null, "Owner tasks")]));
  const agent = await agentIdentity(f);
  expect(await read(agent.actor.entityId)).toEqual(saved);
  await f.db
    .update(userAgents)
    .set({ disabledApps: ["tasks"] })
    .where(eq(userAgents.id, agent.agentId));
  const ctx = RepositoryContext.forRead(f.db, {
    organizationId: f.orgA,
    actorEntityId: agent.actor.entityId,
    disabledApps: ["tasks"],
  });
  const visible = await readInboxConfig(ctx, await inboxOwner(ctx));
  expect(visible.sources).toEqual([]);
  const repos = new ActorRepositories(f.db, {
    organizationId: f.orgA,
    actorEntityId: agent.actor.entityId,
    disabledApps: ["tasks"],
  });
  expect(await rejection(repos.inboxZero.configure(visible))).toBeInstanceOf(AccessDeniedError);
  expect(await read()).toEqual(saved);
});
