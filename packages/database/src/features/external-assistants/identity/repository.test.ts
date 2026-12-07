import { generateAvatarCode } from "@substrate/agent-avatars/config";
import { externalAssistantLimits } from "@substrate/contracts/external-assistants";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { activeActorCondition } from "../../../core/actors/access";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { actors, externalAssistantCredentials, externalAssistants, member } from "../../../schema";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { externalAssistantRepositories } from "./committed";
import {
  authenticateExternalKey,
  createExternalAssistantRepository,
  externalAssistantFirstContactHint,
  hashExternalKey,
} from "./repository";
import { expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

const f = setupDatabase();
const assistants = (userId = "alice", organizationId = f.orgA) =>
  createExternalAssistantRepository(f.db, userId, organizationId);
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
    .where(eq(actors.externalAssistantId, assistantId));
}

test("creating an assistant creates its active agent actor in the workspace", async () => {
  const created = await assistants().create({ ...muse, label: "Work account" });
  expect(created).toEqual({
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
    connection: { keyPrefix: null, keyCreatedAt: null, lastSeenAt: null, signalUrl: "missing" },
  });
  expect(await actorOf(created.id)).toEqual([
    {
      entityId: expect.any(String),
      organizationId: f.orgA,
      type: "agent",
      userAgentId: null,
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
  expect((await assistants("bob").create(muse)).name).toBe("Muse");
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
    disabledApps: ["crm"],
  });
  expect(changed).toEqual({
    ...created,
    name: "Renamed",
    label: null,
    enabled: false,
    disabledApps: ["crm"],
  });
});

test("issuing a key replaces the previous one and stores only its hash", async () => {
  const owner = assistants();
  const { id } = await owner.create(muse);
  const [actor] = await actorOf(id);
  const first = await owner.issueKey(id);
  expect(first.key).toMatch(/^sbx_[A-Za-z0-9_-]{43}$/);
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
  const second = await owner.issueKey(id);
  expect(await authenticateExternalKey(f.db, first.key)).toBeNull();
  expect(await authenticateExternalKey(f.db, second.key)).toEqual({
    ...identity,
    firstContact: true,
  });
  const stored = await f.db
    .select({ keyHash: externalAssistantCredentials.keyHash })
    .from(externalAssistantCredentials)
    .where(eq(externalAssistantCredentials.assistantId, id));
  expect(new Set(stored.map((row) => row.keyHash))).toEqual(
    new Set([hashExternalKey(first.key), hashExternalKey(second.key)]),
  );
  const [listed] = await owner.list();
  expect(listed!.connection).toMatchObject({
    keyPrefix: second.keyPrefix,
    lastSeenAt: expect.any(String),
  });
});

test("authentication records a key's use at most once a minute, and reports only its first contact", async () => {
  const owner = assistants();
  const { id } = await owner.create(muse);
  const { key } = await owner.issueKey(id);
  const lastUsed = async () =>
    (
      await f.db
        .select({ at: externalAssistantCredentials.lastUsedAt })
        .from(externalAssistantCredentials)
        .where(eq(externalAssistantCredentials.keyHash, hashExternalKey(key)))
    )[0]!.at;
  const recorded = recordQueries();
  expect((await authenticateExternalKey(recorded.db, key))?.firstContact).toBe(true);
  // The read and the guarded update: first contact costs no extra statement.
  expect(recorded.queries).toHaveLength(2);
  const first = await lastUsed();
  expect(first).toBeInstanceOf(Date);
  expect((await authenticateExternalKey(f.db, key))?.firstContact).toBe(false);
  expect(await lastUsed()).toEqual(first);
  const old = new Date(Date.now() - 120_000);
  await f.db
    .update(externalAssistantCredentials)
    .set({ lastUsedAt: old })
    .where(eq(externalAssistantCredentials.keyHash, hashExternalKey(key)));
  expect((await authenticateExternalKey(f.db, key))?.firstContact).toBe(false);
  expect((await lastUsed())!.getTime()).toBeGreaterThan(old.getTime());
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
  const committed = await externalAssistantRepositories(f.db)("alice", f.orgA).update({
    id,
    avatar: chosen,
  });
  expect(committed.result.avatar).toBe(chosen);
  expect(committed.hints).toContainEqual({
    audience: realtimeKeys.organization(f.orgA),
    domain: "profile",
  });
  const stored = async () =>
    (
      await f.db
        .select({ code: externalAssistants.avatarCode })
        .from(externalAssistants)
        .where(eq(externalAssistants.id, id))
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
  const { key } = await owner.issueKey(id);
  for (const malformed of ["", "sbx_short", `sbk_${key.slice(4)}`, `${key}x`])
    expect(await authenticateExternalKey(f.db, malformed)).toBeNull();
  expect(await authenticateExternalKey(f.db, `sbx_${"A".repeat(43)}`)).toBeNull();
  await owner.update({ id, enabled: false });
  expect(await authenticateExternalKey(f.db, key)).toBeNull();
  await owner.update({ id, enabled: true });
  expect(await authenticateExternalKey(f.db, key)).not.toBeNull();
  await f.db.delete(member).where(eq(member.id, "alice-a"));
  expect(await authenticateExternalKey(f.db, key)).toBeNull();
  await f.db.insert(member).values({ id: "alice-a", userId: "alice", organizationId: f.orgA });
  expect(await authenticateExternalKey(f.db, key)).not.toBeNull();
  await owner.remove(id);
  expect(await authenticateExternalKey(f.db, key)).toBeNull();
  // The key ends with the assistant, and the actor stays for the messages it wrote.
  const live = await f.db
    .select()
    .from(externalAssistantCredentials)
    .where(
      and(
        eq(externalAssistantCredentials.assistantId, id),
        sql`${externalAssistantCredentials.revokedAt} IS NULL`,
      ),
    );
  expect(live).toEqual([]);
  expect(await actorOf(id)).toMatchObject([{ active: false }]);
  expect(await owner.list()).toEqual([]);
});

test("only the owner, in the assistant's workspace, changes it", async () => {
  const { id } = await assistants().create(muse);
  await f.db.insert(member).values({ id: "alice-b", organizationId: f.orgB, userId: "alice" });
  for (const other of [assistants("bob"), assistants("alice", f.orgB)]) {
    expect(await rejection(other.update({ id, name: "Taken" }))).toBeInstanceOf(AccessDeniedError);
    expect(await rejection(other.update({ id }))).toBeInstanceOf(AccessDeniedError);
    expect(await rejection(other.issueKey(id))).toBeInstanceOf(AccessDeniedError);
    expect(await rejection(other.remove(id))).toBeInstanceOf(AccessDeniedError);
  }
  const [row] = await f.db.select().from(externalAssistants).where(eq(externalAssistants.id, id));
  expect(row).toMatchObject({ name: "Muse", deletedAt: null });
  expect(
    await f.db
      .select()
      .from(externalAssistantCredentials)
      .where(eq(externalAssistantCredentials.assistantId, id)),
  ).toEqual([]);
});
