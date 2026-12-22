import { generateAvatarCode } from "@substrate/agent-avatars/config";
import { externalAssistantLimits } from "@substrate/contracts/external-assistants";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { activeActorCondition } from "../../../core/actors/access";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { createRepositories } from "../../../repositories";
import { actors, apikey, externalAssistants, member, user, userAgents } from "../../../schema";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import {
  authenticateExternalKey,
  externalAssistantFirstContactHint,
  hashExternalKey,
} from "./repository";
import {
  createPluginKey,
  expectAuthenticationBudget,
  issueTestKey,
  assistantSettings,
} from "./test-support";
import { beforeEach, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();
// Authentication requires the owner's verified email.
beforeEach(async () => {
  await f.verifyEmails();
});
const assistants = (userId = "alice", organizationId = f.orgA) =>
  assistantSettings(f.db, userId, organizationId);
const muse = { provider: "muse" as const, name: "Muse" };

async function actorOf(assistantId: string) {
  return f.db
    .select({
      entityId: actors.entityId,
      organizationId: actors.organizationId,
      type: actors.type,
      userAgentId: actors.userAgentId,
      active: sql<boolean>`${activeActorCondition()}`,
    })
    .from(actors)
    .where(eq(actors.userAgentId, assistantId));
}

test("creating an assistant creates its active agent actor in the workspace", async () => {
  const created = await assistants().create({ ...muse, label: "Work account" });
  expect(created).toEqual({
    kind: "external",
    id: created.id,
    organizationId: f.orgA,
    provider: "muse",
    name: "Muse",
    label: "Work account",
    instructions: "",
    enabled: true,
    disabledApps: [],
    avatar: generateAvatarCode(created.id),
    verifiedAt: null,
    connection: {
      kind: "key",
      connectedAt: null,
      keyPrefix: null,
      keyCreatedAt: null,
      lastSeenAt: null,
      signalUrl: "missing",
      webhook: null,
      eventSubscriptions: { active: 0, refreshBefore: null },
    },
  });
  expect(await actorOf(created.id)).toEqual([
    {
      entityId: expect.any(String),
      organizationId: f.orgA,
      type: "agent",
      // The ordinary agent actor of its user_agents row of kind external.
      userAgentId: created.id,
      active: true,
    },
  ]);
  expect(await assistants().list()).toEqual([created]);
  expect(await assistants("bob").list()).toEqual([]);
  expect(await rejection(assistants("outsider").create(muse))).toBeInstanceOf(AccessDeniedError);
});

test("a user connects a limited number of assistants per workspace; removed ones do not count", async () => {
  const owner = assistants();
  const created = [];
  for (let index = 0; index < externalAssistantLimits.perUser; index++)
    created.push(await owner.create({ ...muse, name: `Muse ${index}` }));
  expect(await rejection(owner.create(muse))).toBeInstanceOf(ValidationError);
  expect((await assistants("bob").create({ ...muse, name: "Bob's Muse" })).name).toBe("Bob's Muse");
  await owner.remove(created[0]!.id);
  expect((await owner.create(muse)).name).toBe("Muse");
  expect(await owner.list()).toHaveLength(externalAssistantLimits.perUser);
});

test("update changes only the supplied fields", async () => {
  const owner = assistants();
  const created = await owner.create({ ...muse, label: "Work", instructions: "Be brief" });
  const renamed = await owner.update({ id: created.id, name: "Renamed" });
  expect(renamed).toEqual({ ...created, name: "Renamed" });
  const changed = await owner.update({
    id: created.id,
    label: null,
    enabled: false,
    disabledApps: ["tasks"],
  });
  expect(changed).toEqual({
    ...created,
    name: "Renamed",
    label: null,
    enabled: false,
    disabledApps: ["tasks"],
  });
});

const alice = () => ({ userId: "alice", organizationId: f.orgA });
const keysOf = (assistantId: string) =>
  f.db
    .select({ id: apikey.id, key: apikey.key, start: apikey.start })
    .from(apikey)
    .where(sql`${apikey.metadata}::jsonb ->> 'assistantId' = ${assistantId}`);
const boundKeyOf = async (assistantId: string) =>
  (
    await f.db
      .select({ apiKeyId: externalAssistants.apiKeyId })
      .from(externalAssistants)
      .where(eq(externalAssistants.userAgentId, assistantId))
  )[0]!.apiKeyId;

test("issuing a key binds it and ends the previous key in the same commit", async () => {
  const owner = assistants();
  const { id } = await owner.create(muse);
  const [actor] = await actorOf(id);
  const first = await issueTestKey(f.db, alice(), id);
  expect(first.keyPrefix).toBe(first.key.slice(4, 12));
  const identity = {
    assistantId: id,
    userId: "alice",
    organizationId: f.orgA,
    actorEntityId: actor!.entityId,
    provider: "muse" as const,
    name: "Muse",
    disabledApps: [],
  };
  expect(await authenticateExternalKey(f.db, first.key)).toEqual({
    ...identity,
    firstContact: true,
  });
  const second = await issueTestKey(f.db, alice(), id);
  expect(await authenticateExternalKey(f.db, first.key)).toBeNull();
  expect(await authenticateExternalKey(f.db, second.key)).toEqual({
    ...identity,
    firstContact: true,
  });
  // The old key row is gone; the plugin's table holds only the new key's hash and start.
  const stored = await keysOf(id);
  expect(stored).toEqual([
    {
      id: (await boundKeyOf(id))!,
      key: hashExternalKey(second.key),
      start: second.key.slice(0, 12),
    },
  ]);
  const [listed] = await owner.list();
  expect(listed!.connection).toMatchObject({
    keyPrefix: second.keyPrefix,
    keyCreatedAt: expect.any(String),
    lastSeenAt: expect.any(String),
  });
});

test("a key that the assistant does not name authenticates nothing", async () => {
  const { id } = await assistants().create(muse);
  const bound = await issueTestKey(f.db, alice(), id);
  // Created by the plugin for the owner and this assistant, but never bound.
  const unbound = await createPluginKey(f.db, "alice", id);
  expect(await authenticateExternalKey(f.db, unbound.key)).toBeNull();
  expect(await authenticateExternalKey(f.db, bound.key)).not.toBeNull();
  // A key of another user is refused even when the assistant names it.
  const foreign = await createPluginKey(f.db, "bob", id);
  await f.db
    .update(externalAssistants)
    .set({ apiKeyId: foreign.id })
    .where(eq(externalAssistants.userAgentId, id));
  expect(await authenticateExternalKey(f.db, foreign.key)).toBeNull();
});

test("a disabled or expired key is refused, as the plugin refuses it", async () => {
  const { id } = await assistants().create(muse);
  const { key } = await issueTestKey(f.db, alice(), id);
  const keyId = (await boundKeyOf(id))!;
  const change = (values: Partial<typeof apikey.$inferInsert>) =>
    f.db.update(apikey).set(values).where(eq(apikey.id, keyId));
  await change({ enabled: false });
  expect(await authenticateExternalKey(f.db, key)).toBeNull();
  await change({ enabled: true, expiresAt: new Date(Date.now() - 1000) });
  expect(await authenticateExternalKey(f.db, key)).toBeNull();
  await change({ expiresAt: new Date(Date.now() + 60_000) });
  expect(await authenticateExternalKey(f.db, key)).not.toBeNull();
});

test("an authenticated request costs one read, plus one guarded write at most once a minute", async () => {
  const { id } = await assistants().create(muse);
  const { key } = await issueTestKey(f.db, alice(), id);
  await expectAuthenticationBudget(f.db, id, (db) => authenticateExternalKey(db, key));
  // The plugin's own usage column is not written.
  const [stored] = await f.db.select({ at: apikey.lastRequest }).from(apikey);
  expect(stored!.at).toBeNull();
  // The settings show the assistant's last seen.
  expect((await assistants().list())[0]!.connection.lastSeenAt).toEqual(expect.any(String));
  // A replaced key is not seen yet: its first call is a first contact again.
  const replaced = await issueTestKey(f.db, alice(), id);
  expect((await assistants().list())[0]!.connection.lastSeenAt).toBeNull();
  expect((await authenticateExternalKey(f.db, replaced.key))?.firstContact).toBe(true);
  // A malformed key costs no statement.
  const malformed = recordQueries();
  expect(await authenticateExternalKey(malformed.db, `sbx_${"A".repeat(63)}`)).toBeNull();
  expect(malformed.queries).toEqual([]);
});

test("the first-contact hint refreshes only the owner's assistant settings", () => {
  expect(externalAssistantFirstContactHint("alice")).toEqual({
    result: null,
    hints: [{ audience: realtimeKeys.user("alice"), domain: "agents" }],
  });
});

test("the owner changes the assistant's look; members are told, and a malformed code is refused", async () => {
  const { id, avatar } = await assistants().create(muse);
  const chosen = avatar === "131005" ? "141005" : "131005";
  const owner = await createRepositories(f.db).forOwnerSession({
    userId: "alice",
    organizationId: f.orgA,
  });
  const committed = await owner.agents.updateAgent({ id, avatar: chosen });
  expect(committed.result.avatar).toBe(chosen);
  expect(committed.hints).toContainEqual({
    audience: realtimeKeys.organization(f.orgA),
    domain: "profile",
  });
  const stored = async () =>
    (
      await f.db
        .select({ code: userAgents.avatarCode })
        .from(userAgents)
        .where(eq(userAgents.id, id))
    )[0]!.code;
  expect(await stored()).toBe(chosen);
  // "1zzzzz" fits the column's check but names no preset.
  for (const malformed of ["", "1ABCDE", "1zzzzz", "1a3f0c0"])
    expect(await rejection(assistants().update({ id, avatar: malformed }))).toBeInstanceOf(
      ValidationError,
    );
  expect(await stored()).toBe(chosen);
});

test("authentication fails for malformed keys, disabled or removed assistants, and a departed owner", async () => {
  const owner = assistants();
  const { id } = await owner.create(muse);
  const { key } = await issueTestKey(f.db, alice(), id);
  for (const malformed of ["", "sbx_short", `sbk_${key.slice(4)}`, `${key}x`])
    expect(await authenticateExternalKey(f.db, malformed)).toBeNull();
  expect(await authenticateExternalKey(f.db, `sbx_${"A".repeat(64)}`)).toBeNull();
  await owner.update({ id, enabled: false });
  expect(await authenticateExternalKey(f.db, key)).toBeNull();
  await owner.update({ id, enabled: true });
  expect(await authenticateExternalKey(f.db, key)).not.toBeNull();
  await f.db.delete(member).where(eq(member.id, "alice-a"));
  expect(await authenticateExternalKey(f.db, key)).toBeNull();
  await f.db.insert(member).values({ id: "alice-a", userId: "alice", organizationId: f.orgA });
  expect(await authenticateExternalKey(f.db, key)).not.toBeNull();
  await f.db.update(user).set({ emailVerified: false }).where(eq(user.id, "alice"));
  expect(await authenticateExternalKey(f.db, key)).toBeNull();
  await f.verifyEmails();
  await owner.remove(id);
  expect(await authenticateExternalKey(f.db, key)).toBeNull();
  // The key row ends with the assistant, and the actor stays for the messages it wrote.
  expect(await keysOf(id)).toEqual([]);
  expect(await boundKeyOf(id)).toBeNull();
  expect(await actorOf(id)).toMatchObject([{ active: false }]);
  expect(await owner.list()).toEqual([]);
});

test("only the owner changes it, and its connection only in its workspace", async () => {
  const { id } = await assistants().create(muse);
  await f.db.insert(member).values({ id: "alice-b", organizationId: f.orgB, userId: "alice" });
  for (const [userId, other] of [
    ["bob", assistants("bob")],
    ["alice", assistants("alice", f.orgB)],
  ] as const) {
    // Its own fields follow the agents' rule: only its owner changes them, from any of her
    // workspaces, as she changes a harness agent's.
    if (userId === "bob") {
      expect(await rejection(other.update({ id, name: "Taken" }))).toBeInstanceOf(
        AccessDeniedError,
      );
      expect(await rejection(other.update({ id }))).toBeInstanceOf(AccessDeniedError);
    }
    expect(await rejection(other.requireKeyable(id))).toBeInstanceOf(AccessDeniedError);
    const created = await createPluginKey(f.db, userId, id);
    expect(await rejection(other.bindKey(id, created))).toBeInstanceOf(AccessDeniedError);
    // The service then deletes the key it could not bind.
    await other.discardKey(created.id);
    if (userId === "bob")
      expect(await rejection(other.remove(id))).toBeInstanceOf(AccessDeniedError);
  }
  const [row] = await f.db
    .select({
      name: userAgents.name,
      deletedAt: userAgents.deletedAt,
      apiKeyId: externalAssistants.apiKeyId,
    })
    .from(userAgents)
    .innerJoin(externalAssistants, eq(externalAssistants.userAgentId, userAgents.id))
    .where(eq(userAgents.id, id));
  expect(row).toEqual({ name: "Muse", deletedAt: null, apiKeyId: null });
  expect(await keysOf(id)).toEqual([]);
});

test("discarding deletes only an unbound key of the owner", async () => {
  const { id } = await assistants().create(muse);
  const { key } = await issueTestKey(f.db, alice(), id);
  const owner = assistants();
  await owner.discardKey((await boundKeyOf(id))!);
  expect(await authenticateExternalKey(f.db, key)).not.toBeNull();
  const unbound = await createPluginKey(f.db, "alice", id);
  await assistants("bob").discardKey(unbound.id);
  expect(await keysOf(id)).toHaveLength(2);
  await owner.discardKey(unbound.id);
  expect(await keysOf(id)).toHaveLength(1);
});
