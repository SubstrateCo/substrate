import {
  contextSearch as searchInput,
  type ContextSearchBatchKind,
} from "@substrate/contracts/context/input";
import { createFolder } from "@substrate/contracts/files/library";
import type { ChannelMembership } from "@substrate/contracts/messaging/input";

import { userAgents } from "../../core/actors/user-agents.schema";
import { entities } from "../../core/entities/schema";
import { entityLinks } from "../../core/links/schema";
import { member } from "../../core/organizations/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError } from "../../errors";
import { agentIdentity } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { createAcceptedMessagingService } from "../../testing/messaging";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { assistantSettings } from "../external-assistants/identity/test-support";
import { libraryRepository } from "../files/library/library";
import { messagingParticipants } from "../messaging/schema";
import { contextSearch } from "./search";
import { createContextService } from "./service";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
const f = setupDatabase();

test("agent mention picker offers live colleague members without exposing private agent IDs", async () => {
  const chat = f.messaging("alice");
  const channel = await chat.createConversation({
    kind: "channel",
    name: "Agent mentions",
    emails: ["bob@example.com"],
  });
  const own = await agentIdentity(f, { name: "Own researcher" });
  const colleague = await agentIdentity(f, { userId: "bob", name: "Team researcher" });
  await chat.addAgent(channel.id, own.agentId);
  await f.messaging("bob").addAgent(channel.id, colleague.agentId);
  const assistant = await assistantSettings(f.db, "bob", f.orgA).create({
    provider: "muse",
    name: "External researcher",
  });
  await f.messaging("bob").addAgent(channel.id, assistant.id);
  const input = { kind: "agent" as const, conversationId: channel.id, query: "researcher" };
  const rows = await f.context().search({
    conversationId: channel.id,
    query: input.query,
    kinds: ["person", "agent"],
    picker: {},
  });
  expect(
    rows
      .filter((row) => row.kind === "agent")
      .map((row) => row.id)
      .toSorted(),
  ).toEqual([own.actor.entityId, colleague.actor.entityId].toSorted());
  expect(rows.find((row) => row.id === own.actor.entityId)).toMatchObject({
    agentId: own.agentId,
    title: "Own researcher",
    ownerName: "Alice",
  });
  expect(rows.find((row) => row.id === colleague.actor.entityId)).toEqual({
    id: colleague.actor.entityId,
    kind: "agent",
    title: "Team researcher",
    avatar: "100000",
    provider: null,
    ownerName: "Bob",
  });
  const ordinary = await f.context().search(input);
  expect(ordinary.map((row) => row.id)).toEqual([own.actor.entityId]);
  expect(ordinary[0]).toMatchObject({ ownerName: "Alice" });
});

test("agent mention picker rechecks colleague membership, availability and owner access", async () => {
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const channel = await alice.createConversation({
    kind: "channel",
    name: "Private agent mentions",
    private: true,
    emails: ["bob@example.com"],
  });
  const colleague = await agentIdentity(f, { userId: "bob" });
  await bob.addAgent(channel.id, colleague.agentId);
  const search = () =>
    f.context().search({ kinds: ["agent"], conversationId: channel.id, picker: {} });
  expect((await search()).map((row) => row.id)).toEqual([colleague.actor.entityId]);
  await f.db.update(userAgents).set({ enabled: false }).where(eq(userAgents.id, colleague.agentId));
  expect(await search()).toEqual([]);
  await f.db.update(userAgents).set({ enabled: true }).where(eq(userAgents.id, colleague.agentId));
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, colleague.actor.entityId));
  expect(await search()).toEqual([]);
  await f.db
    .update(entities)
    .set({ deletedAt: null })
    .where(eq(entities.entityId, colleague.actor.entityId));
  await bob.leaveConversation(channel.id);
  expect(await search()).toEqual([]);
  await alice.addMembers(channel.id, ["bob@example.com"]);
  expect((await search()).map((row) => row.id)).toEqual([colleague.actor.entityId]);
  await bob.removeAgent(channel.id, colleague.actor.entityId);
  expect(await search()).toEqual([]);
});

test("agent mention picker hides inaccessible conversations and foreign colleague agents", async () => {
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({
    kind: "channel",
    name: "Shared agent mentions",
    private: true,
    emails: ["bob@example.com", "outside@example.com"],
  });
  const colleague = await agentIdentity(f, { userId: "bob" });
  const foreign = await agentIdentity(f, { userId: "outsider", organizationId: f.orgB });
  await f.messaging("bob").addAgent(channel.id, colleague.agentId);
  await f.messaging("outsider", f.orgB).addAgent(channel.id, foreign.agentId);
  const input = { kinds: ["agent"] as const, conversationId: channel.id, picker: {} };
  expect((await f.context().search(input)).map((row) => row.id)).toEqual([
    colleague.actor.entityId,
  ]);
  await alice.leaveConversation(channel.id, "bob");
  expect(await f.context().search(input)).toEqual([]);
});

test("reference picker ranks local threads before limiting, but exact text beats a local prefix", async () => {
  const chat = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const other = await chat.createConversation({ kind: "channel", name: "Elsewhere" });
  const here = await chat.createConversation({ kind: "channel", name: "Here" });
  const thread = async (id: string, body: string) => {
    const root = await chat.sendMessage(id, body);
    await chat.sendMessage(id, "reply", root.id);
    return root.id;
  };
  const remote = await thread(other.id, "Launch");
  const local = await thread(here.id, "Launch checklist");
  const older = await thread(here.id, "Launch plan");
  await chat.sendMessage(here.id, "newest", local);
  const search = (query: string, limit = 1) =>
    f.context().search({ query, kind: "thread", conversationId: here.id, picker: {}, limit });
  expect((await search("")).map((row) => row.id)).toEqual([local]);
  expect((await search("", 3)).map((row) => row.id)).toEqual([local, older, remote]);
  expect((await search("newest")).map((row) => row.id)).toEqual([local]);
  expect((await search("lau", 3)).map((row) => row.id)).toEqual([local, older, remote]);
  expect((await search("launch")).map((row) => row.id)).toEqual([remote]);
});

test("reference picker prefers joined channels and rejects an inaccessible source", async () => {
  const alice = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const bob = createAcceptedMessagingService(f.db, { userId: "bob", organizationId: f.orgA });
  const remote = await bob.createConversation({ kind: "channel", name: "Alpha" });
  const hidden = await bob.createConversation({ kind: "channel", name: "Hidden", private: true });
  const joined = await alice.createConversation({ kind: "channel", name: "Zeta" });
  const suggestions = (conversationId: string, query = "") =>
    f.context().search({ kind: "channel", conversationId, picker: {}, query });
  expect((await suggestions(joined.id)).map((row) => row.id)).toEqual([joined.id, remote.id]);
  expect((await suggestions(joined.id, "a")).map((row) => row.id)).toEqual([remote.id, joined.id]);
  expect(await suggestions(hidden.id)).toEqual([]);
  expect((await f.context().search({ kind: "channel", query: "" })).map((row) => row.id)).toEqual([
    remote.id,
    joined.id,
  ]);
});

test("reference picker promotes thread authors and referenced records without losing workspace matches", async () => {
  const chat = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const bob = createAcceptedMessagingService(f.db, { userId: "bob", organizationId: f.orgA });
  const channel = await chat.createConversation({
    kind: "channel",
    name: "Discussion",
    emails: ["bob@example.com"],
  });
  const root = await bob.sendMessage(channel.id, "Question");
  const unrelated = await chat.sendMessage(channel.id, "Elsewhere");
  const projects = f.forActor(f.alice).projects;
  const other = await projects.create({ name: "Board A" });
  const linked = await projects.create({ name: "Board Z" });
  const context = f.context();
  const reply = await chat.sendMessage(channel.id, `@[project:${linked.entityId}]`, root.id);
  await context.attach(reply.id, linked.entityId);
  await context.attach(unrelated.id, other.entityId);
  const search = (query: string, limit: number, threadId = root.id) =>
    context.search({
      conversationId: channel.id,
      picker: { threadId },
      kinds: ["person", "project"],
      query,
      limit,
    });
  expect((await search("", 1)).map((row) => row.id)).toEqual([f.bob, linked.entityId]);
  expect((await search("", 1, unrelated.id)).map((row) => row.id)).toEqual([
    f.alice,
    other.entityId,
  ]);
  expect((await search("board", 2)).map((row) => row.id)).toEqual([
    linked.entityId,
    other.entityId,
  ]);
  expect((await search("alice", 1)).map((row) => row.id)).toEqual([f.alice]);
});

test("mixed picker keeps the discussion subject ahead of other tasks within its own group", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Work" });
  await alice.tasks.create({ projectEntityId: project.entityId, title: "Alpha" });
  const subject = await alice.tasks.create({ projectEntityId: project.entityId, title: "Zeta" });
  const conversationId = await alice.tasks.ensureDiscussion(subject.entityId);
  const rows = await f.context().search({
    query: "",
    conversationId,
    picker: {},
    kinds: ["task", "project"],
    limit: 1,
  });
  expect(rows.map((row) => row.id)).toEqual([subject.entityId, project.entityId]);
});

test("editor destinations filter by access root before the first 30 folder matches", async () => {
  const organizationId = f.orgA;
  const library = libraryRepository(
    new RepositoryContext(f.db, { organizationId, actorEntityId: f.alice }),
  );
  const folder = (name: string, parentFolderId?: string) =>
    library.createFolder(
      createFolder.parse({ requestId: crypto.randomUUID(), name, parentFolderId }),
    );
  const other = await folder("Other");
  const shared = await folder("Shared");
  for (const root of [other, shared])
    await f
      .forActor(f.alice)
      .permissions.grant({ entityId: root.entityId, actorEntityId: f.bob, level: "edit" });
  for (let i = 0; i < 30; i++) await folder(`Destination A${i}`, other.entityId);
  const valid = await folder("Destination Z", shared.entityId);
  const search = (userId: string, accessRootId?: string, query = "Destination") =>
    createContextService(f.db, { userId, organizationId }).search(
      searchInput.parse({
        organizationId,
        query,
        kinds: ["file_folder"],
        editable: true,
        limit: 30,
        accessRootId,
      }),
    );
  const first = await search("bob");
  expect(first).toHaveLength(30);
  expect(first.every((row) => row.location === other.entityId)).toBe(true);
  expect((await search("bob", shared.entityId)).map((row) => row.id)).toEqual([valid.entityId]);
  expect((await search("bob", shared.entityId, "Shared")).map((row) => row.id)).toEqual([
    shared.entityId,
  ]);
  expect((await search("alice", undefined, "Destination Z")).map((row) => row.id)).toEqual([
    valid.entityId,
  ]);
  await f
    .forActor(f.alice)
    .permissions.grant({ entityId: shared.entityId, actorEntityId: f.bob, level: "view" });
  expect(await search("bob", shared.entityId)).toEqual([]);
});

test("entity transfer is globally capped unless kinds request separate pages", async () => {
  const alice = f.forActor(f.alice);
  for (let i = 0; i < 3; i++) {
    const project = await alice.projects.create({ name: `Transfer ${i}` });
    await alice.tasks.create({ projectEntityId: project.entityId, title: `Transfer task ${i}` });
  }
  const chat = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const channel = await chat.createConversation({ kind: "channel", name: "Transfer channel" });
  await chat.sendMessage(channel.id, "Transfer message");
  const recorded = recordQueries();
  const context = createContextService(recorded.db, { userId: "alice", organizationId: f.orgA });
  const all = await context.search({ query: "Transfer", limit: 100 });
  const search = async (input: Parameters<typeof context.search>[0]) => {
    recorded.queries.length = 0;
    recorded.parameters.length = 0;
    const result = await context.search(input);
    const index = recorded.queries.findIndex((query) => query.includes("FROM entities rec"));
    const transferred =
      index < 0
        ? []
        : await f.db.$client.unsafe(
            recorded.queries[index]!,
            // SAFETY: replay the parameters recorded for this statement.
            recorded.parameters[index] as never[],
          );
    return { result, transferred };
  };
  const first = await search({ query: "Transfer", limit: 2 });
  expect(first.result).toEqual(all.slice(0, 2));
  expect(first.transferred).toHaveLength(2);
  const after = first.result.at(-1)!.id;
  const second = await search({ query: "Transfer", limit: 2, after });
  expect(second.result).toEqual(all.filter((row) => row.id.localeCompare(after) > 0).slice(0, 2));
  expect(second.transferred.length).toBeLessThanOrEqual(2);
  const batch = await search({ query: "Transfer", kinds: ["project", "task"], limit: 2 });
  expect(batch.result).toEqual(
    ["project", "task"].flatMap((kind) => all.filter((row) => row.kind === kind).slice(0, 2)),
  );
  expect(batch.transferred).toHaveLength(4);
  expect(await search({ query: "", kinds: [], limit: 2 })).toEqual({
    result: [],
    transferred: [],
  });
});

test("an already cancelled search runs no queries", async () => {
  const controller = new AbortController();
  controller.abort();
  const { db, queries } = recordQueries();
  const context = new RepositoryContext(db, { organizationId: f.orgA, actorEntityId: f.alice });
  expect(
    await rejection(
      contextSearch(
        context,
        { userId: "alice", organizationId: f.orgA },
        { query: "" },
        controller.signal,
      ),
    ),
  ).toBe(controller.signal.reason);
  expect(queries).toEqual([]);
});

test("cancelling a message search skips excerpt reference lookups", async () => {
  const project = await f.forActor(f.alice).projects.create({ name: "Referenced work" });
  const chat = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const channel = await chat.createConversation({ kind: "channel", name: "Search cancellation" });
  await chat.sendMessage(channel.id, `Find @[project:${project.entityId}]`);
  const controller = new AbortController();
  const { db, queries } = recordQueries((query) => {
    if (query.includes('from "messaging_messages"')) controller.abort();
  });
  const context = createContextService(db, { userId: "alice", organizationId: f.orgA });
  const result = context.search({ query: "Find", kind: "message" }, controller.signal);
  expect(await rejection(result)).toMatchObject({ name: "AbortError" });
  expect(queries).toHaveLength(2);
});

test("mixed message search keeps people and agent labels within each conversation's visibility", async () => {
  const chat = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const visible = await chat.createConversation({
    kind: "channel",
    name: "Visible mentions",
    private: true,
    emails: ["bob@example.com", "outside@example.com"],
  });
  const hidden = await chat.createConversation({
    kind: "channel",
    name: "Hidden mentions",
    private: true,
    emails: ["bob@example.com", "outside@example.com"],
  });
  const { actor: agent, agentId } = await agentIdentity(f, { harness: "claude" });
  await chat.addAgent(visible.id, agentId);
  await chat.addAgent(hidden.id, agentId);
  const body = `Visibility @[person:${f.outsider}] @[agent:${agent.entityId}]`;
  const readableMention = await chat.sendMessage(visible.id, body);
  await chat.sendMessage(hidden.id, body);
  await f.messaging("outsider", f.orgB).leaveConversation(hidden.id);
  await chat.removeAgent(hidden.id, agent.entityId);
  const rows = await createContextService(f.db, { userId: "bob", organizationId: f.orgA }).search({
    query: "Visibility",
    kind: "message",
  });
  expect(rows).toHaveLength(2);
  expect(rows.find((row) => row.id === readableMention.id)?.excerpt).toBe(
    "Visibility @Outsider @Research",
  );
  expect(rows.find((row) => row.id !== readableMention.id)?.excerpt).toBe(
    "Visibility someone an agent",
  );
});

test("unnamed conversation results are named after the other approved members", async () => {
  const alice = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  await f.db.insert(messagingParticipants).values({
    conversationId: dm.id,
    organizationId: f.orgB,
    actorEntityId: f.outsider,
    actorType: "human",
  });
  expect(
    await createContextService(f.db, { userId: "alice", organizationId: f.orgA }).search({
      kind: "conversation",
      query: "",
    }),
  ).toMatchObject([{ id: dm.id, title: "Bob" }]);
});

test("channel browse lists readable channels by name with membership and live member counts", async () => {
  const alice = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const bob = createAcceptedMessagingService(f.db, { userId: "bob", organizationId: f.orgA });
  const zeta = await alice.createConversation({ kind: "channel", name: "zeta" });
  const alpha = await alice.createConversation({
    kind: "channel",
    name: "Alpha",
    emails: ["bob@example.com"],
  });
  const mid = await alice.createConversation({ kind: "channel", name: "mid" });
  await alice.createConversation({ kind: "channel", name: "hidden", private: true });
  await alice.createConversation({
    kind: "group",
    emails: ["bob@example.com", "outside@example.com"],
  });
  await createAcceptedMessagingService(f.db, {
    userId: "outsider",
    organizationId: f.orgB,
  }).createConversation({ kind: "channel", name: "foreign" });
  await bob.sendMessage(mid.id, "hello");
  await bob.leaveConversation(mid.id);
  const browse = (after?: string) =>
    createContextService(f.db, { userId: "bob", organizationId: f.orgA }).search({
      kind: "channel",
      query: "",
      limit: 2,
      after,
    });
  const channel = (
    row: { id: string; name: string | null },
    membership: ChannelMembership,
    memberCount: number,
  ) => ({
    id: row.id,
    kind: "channel" as const,
    title: row.name!,
    conversationId: row.id,
    private: false,
    membership,
    memberCount,
  });
  const first = await browse();
  expect(first).toEqual([channel(alpha, "joined", 2), channel(mid, "left", 1)]);
  expect(await browse(first[1]!.id)).toEqual([channel(zeta, "none", 1)]);
});

test("task, project and combined work search each run one statement", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Search project" });
  const tasks = [];
  for (let i = 0; i < 3; i++)
    tasks.push(
      await alice.tasks.create({ projectEntityId: project.entityId, title: `Search ${i}` }),
    );
  const { db, queries } = recordQueries();
  const context = createContextService(db, { userId: "alice", organizationId: f.orgA });
  const work = (query: string) => query.includes("FROM entities rec");
  const taskRows = tasks
    .sort((a, b) => a.entityId.localeCompare(b.entityId))
    .map((task) => ({
      id: task.entityId,
      title: task.title,
      kind: "task" as const,
      location: project.entityId,
      locationTitle: project.name,
      status: "not_started" as const,
    }));
  const projectRow = { id: project.entityId, title: project.name, kind: "project" as const };
  expect(await context.search({ query: "Search", kind: "task" })).toEqual(taskRows);
  expect(queries).toHaveLength(2);
  queries.length = 0;
  expect(await context.search({ query: "Search", kind: "project" })).toEqual([projectRow]);
  expect(queries).toHaveLength(2);
  queries.length = 0;
  const all = await context.search({ query: "Search", limit: 100 });
  expect(all.filter((row) => row.kind === "task" || row.kind === "project")).toEqual(
    [...taskRows, projectRow].sort((a, b) => a.id.localeCompare(b.id)),
  );
  const workQueries = queries.filter(work);
  expect(workQueries).toHaveLength(1);
});

test("work and directory search share one statement and keep each type's filters and access", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Pipeline work" });
  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Pipeline task",
  });
  const contact = await alice.contacts.createContact({ displayName: "Pipeline buyer" });
  const account = await alice.companies.createCompany({ name: "Pipeline account" });
  const archived = await alice.companies.createCompany({ name: "Pipeline archived" });
  await alice.companies.archiveCompany(archived.entityId, true);
  const { db, queries } = recordQueries();
  const search = (
    userId: string,
    input: Parameters<ReturnType<typeof createContextService>["search"]>[0],
  ) => createContextService(db, { userId, organizationId: f.orgA }).search(input);
  const entityStatements = () => queries.filter((query) => query.includes("FROM entities rec"));
  const accountRow = { id: account.entityId, title: account.name, kind: "company" as const };
  const archivedRow = {
    id: archived.entityId,
    title: archived.name,
    kind: "company" as const,
    archived: true,
  };
  const expected = [
    {
      id: task.entityId,
      title: task.title,
      kind: "task" as const,
      location: project.entityId,
      locationTitle: project.name,
      status: "not_started" as const,
    },
    { id: project.entityId, title: project.name, kind: "project" as const },
    { id: contact.entityId, title: contact.displayName, kind: "contact" as const },
    accountRow,
  ].sort((a, b) => a.id.localeCompare(b.id));
  // Archived records are found, marked archived, but not offered where a record must take edits.
  const withArchived = [...expected, archivedRow].sort((a, b) => a.id.localeCompare(b.id));
  expect(await search("alice", { query: "Pipeline", limit: 100 })).toEqual(withArchived);
  expect(entityStatements()).toHaveLength(1);
  expect(await search("alice", { query: "Pipeline", limit: 100, editable: true })).toEqual(
    expected,
  );
  expect(await search("alice", { query: "Pipeline", limit: 2 })).toEqual(withArchived.slice(0, 2));
  for (const row of expected) {
    queries.length = 0;
    expect(await search("alice", { query: "Pipeline", kind: row.kind, editable: true })).toEqual([
      row,
    ]);
    expect(entityStatements()).toHaveLength(1);
  }
  // Contacts and companies are shared with every member.
  const shared = expected.filter((row) => row.kind === "contact" || row.kind === "company");
  expect(await search("bob", { query: "Pipeline" })).toEqual(
    [...shared, archivedRow].sort((a, b) => a.id.localeCompare(b.id)),
  );
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  expect(await search("bob", { query: "Pipeline" })).toEqual(withArchived);
  expect(await search("bob", { query: "Pipeline", editable: true })).toEqual(expected);
});

test("searching several kinds returns each kind's first page in the requested order", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Picker project" });
  for (let i = 0; i < 3; i++)
    await alice.tasks.create({ projectEntityId: project.entityId, title: `Picker ${i}` });
  const chat = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const channel = await chat.createConversation({
    kind: "channel",
    name: "Picker",
    emails: ["bob@example.com"],
  });
  const { db, queries } = recordQueries();
  const context = createContextService(db, { userId: "alice", organizationId: f.orgA });
  const page = (kind: ContextSearchBatchKind) =>
    context.search({ query: "", kind, conversationId: channel.id, limit: 2 });
  const expected = [...(await page("person")), ...(await page("task")), ...(await page("project"))];
  expect(expected.map((row) => row.kind)).toEqual(["person", "person", "task", "task", "project"]);
  queries.length = 0;
  expect(
    await context.search({
      query: "",
      kinds: ["person", "task", "project"],
      conversationId: channel.id,
      limit: 2,
    }),
  ).toEqual(expected);
  expect(queries.filter((query) => query.includes("FROM entities rec"))).toHaveLength(1);
});

test("a several-kind search with text ranks matches before limiting and puts the strongest kind first", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Bobsled board" });
  for (const title of ["Kebobs", "Book a bob review", "Bobcat release", "Bob"])
    await alice.tasks.create({ projectEntityId: project.entityId, title });
  const chat = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const channel = await chat.createConversation({
    kind: "channel",
    name: "Ranking",
    emails: ["bob@example.com"],
  });
  const context = createContextService(f.db, { userId: "alice", organizationId: f.orgA });
  const rows = await context.search({
    query: "bob",
    kinds: ["project", "task", "person"],
    conversationId: channel.id,
    limit: 3,
  });
  expect(rows.map((row) => [row.kind, row.title])).toEqual([
    ["task", "Bob"],
    ["task", "Bobcat release"],
    ["task", "Book a bob review"],
    ["person", "Bob"],
    ["project", "Bobsled board"],
  ]);
  expect(rows.some((row) => "rank" in row)).toBe(false);
});

test("short fields match substrings, and words match by prefix", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({
    name: "Quarterly 100% plan_v2",
    description: "Budget review",
  });
  const chat = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const channel = await chat.createConversation({ kind: "channel", name: "Marketing" });
  const message = await chat.sendMessage(channel.id, "Shipping the dashboard redesign");
  const context = createContextService(f.db, { userId: "alice", organizationId: f.orgA });
  const ids = async (query: string, kind: "project" | "conversation" | "message") =>
    (await context.search({ query, kind })).map((row) => row.id);
  for (const query of ["terl", "100%", "N_V2", "Q"])
    expect(await ids(query, "project")).toEqual([project.entityId]);
  expect(await ids("0_%", "project")).toEqual([]);
  expect(await ids("ARKET", "conversation")).toEqual([channel.id]);
  expect(await ids("budg rev", "project")).toEqual([project.entityId]);
  expect(await ids("udget", "project")).toEqual([]);
  expect(await ids("dash, ship!", "message")).toEqual([message.id]);
  expect(await ids("board", "message")).toEqual([]);
  expect(await ids("?!", "message")).toEqual([]);
});

test("identifiers, versions and addresses are found by the same text or by any of their parts", async () => {
  const chat = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const channel = await chat.createConversation({ kind: "channel", name: "Releases" });
  const body =
    "Shared 0f8a1b2c-3456-4e9a-8123-9abc45de6f70 in v1.2.3 by sam@example.com, it's note-7";
  const message = await chat.sendMessage(channel.id, body);
  await chat.sendMessage(channel.id, "Shared 0f8a1b2c-9999-4e9a-8123-9abc45de6f70");
  const context = createContextService(f.db, { userId: "alice", organizationId: f.orgA });
  const ids = async (query: string) =>
    (await context.search({ query, kind: "message" })).map((row) => row.id);
  for (const query of [
    body,
    "0f8a1b2c-3456-4e9a-8123-9abc45de6f70",
    "0f8a1b2c-34",
    "v1.2.3",
    "sam@example.com",
    "it's note-7",
    "3456",
    "note 7",
    "example.com",
  ])
    expect(await ids(query)).toEqual([message.id]);
  expect(await ids("0f8a1b2c-3457")).toEqual([]);
});

test("person search filters conversation access before paging and includes only approved external members", async () => {
  const [excluded, caller] = [
    { id: f.alice, userId: "alice", email: "alice@example.com" },
    { id: f.bob, userId: "bob", email: "bob@example.com" },
  ].sort((a, b) => a.id.localeCompare(b.id));
  const scope = { userId: caller!.userId, organizationId: f.orgA };
  const chat = createAcceptedMessagingService(f.db, scope);
  const channel = await chat.createConversation({ kind: "channel", name: "People", private: true });
  const context = createContextService(f.db, scope);
  const search = (after?: string) =>
    context.search({ query: "", kind: "person", conversationId: channel.id, limit: 1, after });
  expect((await search()).map((row) => row.id)).toEqual([caller!.id]);
  const otherContext = createContextService(f.db, {
    userId: excluded!.userId,
    organizationId: f.orgA,
  });
  expect(
    await otherContext.search({ query: "", kind: "person", conversationId: channel.id }),
  ).toEqual([]);
  await chat.addMembers(channel.id, [excluded!.email]);
  await f.db.update(member).set({ role: "admin" }).where(eq(member.userId, caller!.userId));
  await chat.addMembers(channel.id, ["outside@example.com"]);
  const first = await search();
  const second = await search(first[0]!.id);
  const third = await search(second[0]!.id);
  expect([...first, ...second, ...third].map((row) => row.id)).toEqual(
    [excluded!.id, caller!.id, f.outsider].sort(),
  );
  expect(await search(third[0]!.id)).toEqual([]);
  const publicChannel = await chat.createConversation({ kind: "channel", name: "Everyone" });
  expect(
    (await context.search({ query: "", kind: "person", conversationId: publicChannel.id })).map(
      (row) => row.id,
    ),
  ).toEqual([excluded!.id, caller!.id]);
});

test("person search in a task discussion lists people with task access who are not members", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Discussion people" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Discuss" });
  const discussion = await alice.tasks.ensureDiscussion(task.entityId);
  const people = async () =>
    (await f.context().search({ query: "", kind: "person", conversationId: discussion })).map(
      (row) => row.id,
    );
  expect(await people()).toEqual([f.alice]);
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect(
    await f.db
      .select()
      .from(messagingParticipants)
      .where(eq(messagingParticipants.actorEntityId, f.bob)),
  ).toEqual([]);
  expect(await people()).toEqual([f.alice, f.bob].sort());
});

test("editable project search applies access checks before limiting results", async () => {
  const alice = f.forActor(f.alice);
  const projects = [
    await alice.projects.create({ name: "Search one" }),
    await alice.projects.create({ name: "Search two" }),
  ];
  projects.sort((a, b) => a.entityId.localeCompare(b.entityId));
  const [readOnly, editable] = projects;
  await alice.permissions.grant({
    entityId: readOnly!.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  await alice.permissions.grant({
    entityId: editable!.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  const bob = createContextService(f.db, { userId: "bob", organizationId: f.orgA });
  expect(
    (await bob.search({ query: "Search", kind: "project", editable: true, limit: 1 })).map(
      (row) => row.id,
    ),
  ).toEqual([editable!.entityId]);
});

test("task search filters project access before limiting results", async () => {
  const alice = f.forActor(f.alice);
  const first = await alice.projects.create({ name: "One" });
  const second = await alice.projects.create({ name: "Two" });
  const tasks = [
    await alice.tasks.create({ projectEntityId: first.entityId, title: "Search one" }),
    await alice.tasks.create({ projectEntityId: second.entityId, title: "Search two" }),
  ].sort((a, b) => a.entityId.localeCompare(b.entityId));
  const [blocked, allowed] = tasks;
  await alice.permissions.grant({
    entityId: blocked!.projectEntityId,
    actorEntityId: f.bob,
    level: "view",
  });
  await alice.permissions.grant({
    entityId: allowed!.projectEntityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  const bob = createContextService(f.db, { userId: "bob", organizationId: f.orgA });
  expect(
    (await bob.search({ query: "Search", kind: "task", editable: true, limit: 1 })).map(
      (row) => row.id,
    ),
  ).toEqual([allowed!.entityId]);
  await alice.permissions.revoke({ entityId: blocked!.projectEntityId, actorEntityId: f.bob });
  expect(
    (await bob.search({ query: "Search", kind: "task", limit: 1 })).map((row) => row.id),
  ).toEqual([allowed!.entityId]);
});

test("search finds each supported domain without leaking private work, and cursor pages do not overlap", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const titles = ["Launch one", "Launch two", "Launch three"];
  for (const title of titles)
    await alice.tasks.create({ projectEntityId: project.entityId, title });
  const chat = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const channel = await chat.createConversation({ kind: "channel", name: "Launch", private: true });
  const message = await chat.sendMessage(channel.id, "Launch discussion");
  const context = createContextService(f.db, { userId: "alice", organizationId: f.orgA });
  expect((await context.search({ query: "Launch" })).map((row) => row.kind).sort()).toEqual([
    "conversation",
    "message",
    "project",
    "task",
    "task",
    "task",
  ]);
  expect(await context.search({ query: "Laun", kind: "task" })).toHaveLength(3);
  const first = await context.search({ query: "Launch", kind: "task", limit: 2 });
  const second = await context.search({
    query: "Launch",
    kind: "task",
    after: first.at(-1)!.id,
    limit: 2,
  });
  expect(new Set([...first, ...second].map((row) => row.id)).size).toBe(3);
  const bob = createContextService(f.db, { userId: "bob", organizationId: f.orgA });
  expect(await bob.search({ query: "Launch" })).toEqual([]);
  await chat.addMembers(channel.id, ["bob@example.com"]);
  expect((await bob.search({ query: "Launch", kind: "message" })).map((row) => row.id)).toEqual([
    message.id,
  ]);
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, first[0]!.id));
  expect(await context.search({ query: "Launch", kind: "task" })).toHaveLength(2);
  await alice.entities.softDelete(project.entityId);
  expect(await context.search({ query: "Launch", kind: "task" })).toEqual([]);
});

test("message results carry their place, author and an excerpt that names only readable references", async () => {
  const alice = f.forActor(f.alice);
  const hidden = await alice.projects.create({ name: "Hidden" });
  const secret = await alice.tasks.create({ projectEntityId: hidden.entityId, title: "Secret" });
  const chat = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const channel = await chat.createConversation({
    kind: "channel",
    name: "launch",
    emails: ["bob@example.com"],
  });
  const message = await chat.sendMessage(
    channel.id,
    `Rollout for @[task:${secret.entityId}] with @[person:${f.bob}]`,
  );
  const search = (userId: string) =>
    createContextService(f.db, { userId, organizationId: f.orgA }).search({
      query: "Rollout",
      kind: "message",
    });
  const expected = {
    id: message.id,
    conversationName: "launch",
    conversationKind: "channel",
    private: false,
    authorName: "Alice",
  };
  expect(await search("alice")).toMatchObject([
    { ...expected, excerpt: "Rollout for Secret with @Bob" },
  ]);
  expect(await search("bob")).toMatchObject([
    { ...expected, excerpt: "Rollout for a task with @Bob" },
  ]);
});

test("conversation results report the conversation type and privacy", async () => {
  const alice = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const open = await alice.createConversation({ kind: "channel", name: "open" });
  const locked = await alice.createConversation({ kind: "channel", name: "locked", private: true });
  const direct = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const results = await createContextService(f.db, {
    userId: "alice",
    organizationId: f.orgA,
  }).search({ query: "", kind: "conversation" });
  const types = new Map(results.map((row) => [row.id, [row.conversationKind, row.private]]));
  expect(types.get(open.id)).toEqual(["channel", false]);
  expect(types.get(locked.id)).toEqual(["channel", true]);
  expect(types.get(direct.id)).toEqual(["dm", true]);
});

test("related search is one-hop, bidirectional, and includes structural membership without storing links", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Project" });
  const parent = await alice.tasks.create({ projectEntityId: project.entityId, title: "Parent" });
  const child = await alice.tasks.create({
    projectEntityId: project.entityId,
    parentTaskEntityId: parent.entityId,
    title: "Child",
  });
  const other = await alice.projects.create({ name: "Other" });
  const distant = await alice.projects.create({ name: "Distant" });
  await alice.links.create({ entityId: other.entityId, otherEntityId: parent.entityId });
  await alice.links.create({ entityId: other.entityId, otherEntityId: distant.entityId });
  const context = createContextService(f.db, { userId: "alice", organizationId: f.orgA });
  const ids = async (relatedToEntityId: string) =>
    (await context.search({ query: "", relatedToEntityId })).map((row) => row.id).sort();
  expect(await ids(parent.entityId)).toEqual(
    [project.entityId, child.entityId, other.entityId].sort(),
  );
  expect(await ids(other.entityId)).toEqual([parent.entityId, distant.entityId].sort());
  expect(await ids(project.entityId)).toEqual([parent.entityId, child.entityId].sort());
  expect(await ids(child.entityId)).toEqual([project.entityId, parent.entityId].sort());
  const first = await context.search({ query: "", relatedToEntityId: project.entityId, limit: 1 });
  const next = await context.search({
    query: "",
    relatedToEntityId: project.entityId,
    after: first[0]!.id,
    limit: 1,
  });
  expect([...first, ...next].map((row) => row.id).sort()).toEqual(
    [parent.entityId, child.entityId].sort(),
  );
  expect(
    (await context.search({ query: "Other", relatedToEntityId: parent.entityId })).map(
      (row) => row.id,
    ),
  ).toEqual([other.entityId]);
  expect(await f.db.select().from(entityLinks)).toHaveLength(2);
  const bob = createContextService(f.db, { userId: "bob", organizationId: f.orgA });
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect(
    (await bob.search({ query: "", relatedToEntityId: parent.entityId }))
      .map((row) => row.id)
      .sort(),
  ).toEqual([project.entityId, child.entityId].sort());
  expect(
    await rejection(bob.search({ query: "", relatedToEntityId: other.entityId })),
  ).toBeInstanceOf(AccessDeniedError);
  await alice.entities.softDelete(other.entityId);
  expect(await ids(parent.entityId)).toEqual([project.entityId, child.entityId].sort());
});

test("related search traverses message references in both directions and checks both endpoints", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Work" });
  const context = createContextService(f.db, { userId: "alice", organizationId: f.orgA });
  const chat = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const channel = await chat.createConversation({
    kind: "channel",
    name: "Discussion",
    private: true,
  });
  const message = await chat.sendMessage(channel.id, `Mention @[project:${project.entityId}]`);
  await context.attach(message.id, project.entityId);
  const ids = async (relatedToEntityId: string) =>
    (await context.search({ query: "", relatedToEntityId })).map((row) => row.id).sort();
  expect(await ids(project.entityId)).toEqual([message.id, channel.id].sort());
  expect(await ids(message.id)).toEqual([project.entityId, channel.id].sort());
  expect(await ids(channel.id)).toEqual([project.entityId, message.id].sort());
  const bob = createContextService(f.db, { userId: "bob", organizationId: f.orgA });
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect(await bob.search({ query: "", relatedToEntityId: project.entityId })).toEqual([]);
  expect(await rejection(bob.search({ query: "", relatedToEntityId: message.id }))).toBeInstanceOf(
    AccessDeniedError,
  );
  await chat.addMembers(channel.id, ["bob@example.com", "outside@example.com"]);
  expect(
    (await bob.search({ query: "", relatedToEntityId: project.entityId }))
      .map((row) => row.id)
      .sort(),
  ).toEqual([message.id, channel.id].sort());
  await alice.permissions.revoke({ entityId: project.entityId, actorEntityId: f.bob });
  expect(await bob.search({ query: "", kind: "project", relatedToEntityId: message.id })).toEqual(
    [],
  );
  const outsider = createContextService(f.db, { userId: "outsider", organizationId: f.orgB });
  expect(
    await outsider.search({ query: "", kind: "project", relatedToEntityId: message.id }),
  ).toEqual([]);
  expect(
    await rejection(outsider.search({ query: "", relatedToEntityId: project.entityId })),
  ).toBeInstanceOf(AccessDeniedError);
  await f.db.delete(messagingParticipants).where(eq(messagingParticipants.actorEntityId, f.bob));
  expect(await rejection(bob.search({ query: "", relatedToEntityId: channel.id }))).toBeInstanceOf(
    AccessDeniedError,
  );
  const sourced = await context.createTaskFromMessage({
    requestId: crypto.randomUUID(),
    messageId: message.id,
    projectEntityId: project.entityId,
    title: "From discussion",
  });
  expect(
    (await context.search({ query: "", kind: "task", relatedToEntityId: message.id })).map(
      (row) => row.id,
    ),
  ).toEqual([sourced.entityId]);
  expect(
    (await context.search({ query: "", kind: "message", relatedToEntityId: sourced.entityId })).map(
      (row) => row.id,
    ),
  ).toEqual([message.id]);
});
