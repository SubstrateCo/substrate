import { findDevice, registerDevice } from "../../../core/devices/repository";
import { commit } from "../../../core/effects";
import { AccessDeniedError } from "../../../errors";
import { createRepositories } from "../../../repositories";
import { storedFiles, user, userAgents } from "../../../schema";
import { agentWorkFixture } from "../../../testing/agent-work/agent-work";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { createMessagingService } from "../../messaging/service";
import { claimTurns } from "../host/claims/claim";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("source pages join current human and agent names without per-message lookups", async () => {
  const { agent, alice, dm } = await agentWorkFixture(f);
  const ownerMessage = await alice.sendMessage(dm.id, "Owner text");
  const agentMessage = await createMessagingService(f.db, {
    userId: "alice",
    organizationId: f.orgA,
    actorEntityId: agent.actorId,
  }).sendMessage(dm.id, "Agent text");
  await f.db.update(user).set({ name: "Alice renamed" }).where(eq(user.id, "alice"));
  await f.db
    .update(userAgents)
    .set({ name: "Scout renamed" })
    .where(eq(userAgents.id, agent.agentId));
  const { db, queries } = recordQueries();
  const device = await createRepositories(db).forDeviceSession(agent.identity);
  queries.length = 0;
  const { result } = await device.agentWork.loadSources([ownerMessage.id, agentMessage.id]);
  expect(result.messages.find((message) => message.id === ownerMessage.id)?.author).toMatchObject({
    name: "Alice renamed",
    kind: "owner",
  });
  expect(result.messages.find((message) => message.id === agentMessage.id)?.author).toMatchObject({
    name: "Scout renamed",
    kind: "agent",
  });
  expect(queries.filter((query) => query.startsWith("select"))).toHaveLength(2);
  expect(queries.join("\n")).not.toMatch(/dn_user|dn_agent/);
});

test("source attachments are returned only with readable live messages", async () => {
  const { agent, alice, bob, dm } = await agentWorkFixture(f);
  const [visible, hidden] = await f.db
    .insert(storedFiles)
    .values(
      ["alice", "bob"].map((uploadedBy) => ({
        id: crypto.randomUUID(),
        organizationId: f.orgA,
        uploadedBy,
        purpose: "file" as const,
        filename: `${uploadedBy}.txt`,
        contentType: "text/plain",
        size: 6,
        objectKey: crypto.randomUUID(),
        sha256: "a".repeat(64),
      })),
    )
    .returning();
  const sent = await alice.sendMessage(dm.id, "", undefined, undefined, [visible!.id]);
  const privateChannel = await bob.createConversation({
    kind: "channel",
    name: "private",
    private: true,
  });
  const secret = await bob.sendMessage(privateChannel.id, "", undefined, undefined, [hidden!.id]);
  const device = await createRepositories(f.db).forDeviceSession(agent.identity);
  const page = (await device.agentWork.loadSources([sent.id, secret.id])).result;
  expect(page.messages.map((message) => message.attachments)).toEqual([
    [
      {
        file: {
          type: "message_attachment",
          messageId: sent.id,
          attachmentId: sent.attachments[0]!.id,
        },
        filename: "alice.txt",
        contentType: "text/plain",
        size: 6,
      },
    ],
  ]);
  expect(page.inaccessible).toEqual([secret.id]);
  await alice.deleteMessage(sent.id);
  expect((await device.agentWork.loadSources([sent.id])).result).toEqual({
    messages: [],
    inaccessible: [sent.id],
  });
});

test("native polling resolves membership and registration once at its factory boundary", async () => {
  await f.verifyEmails();
  const identity = { userId: "alice", organizationId: f.orgA, installationId: crypto.randomUUID() };
  await registerDevice(f.db, identity.userId, { ...identity, name: "Desktop", platform: "test" });
  const { db, queries } = recordQueries();
  const device = await createRepositories(db).forDeviceSession(identity);
  expect(await device.agentWork.requestAnswers()).toEqual([]);
  expect(await device.host.sync()).toEqual([]);
  expect((await device.agentWork.loadSources([])).result.messages).toEqual([]);
  expect(queries.filter((query) => query.includes('from "user"'))).toHaveLength(1);
  expect(queries.filter((query) => query.includes('from "desktop_devices"'))).toHaveLength(1);
});

test("resolved device work keeps home checks and current source access", async () => {
  const { agent, alice, dm } = await agentWorkFixture(f);
  const sent = await alice.sendMessage(dm.id, "Wake the home desktop");
  const repositories = createRepositories(f.db);
  const home = await repositories.forDeviceSession(agent.identity);
  const installationId = crypto.randomUUID();
  await registerDevice(f.db, "alice", { installationId, name: "Other", platform: "test" });
  const other = await repositories.forDeviceSession({ ...agent.identity, installationId });
  const later = new Date(Date.now() + 5_000);
  const claim = (deviceId: string) =>
    commit(f.db, (tx) =>
      claimTurns(tx, { ...agent.identity, installationId, deviceId }, {}, later),
    );
  const otherDevice = await findDevice(f.db, "alice", installationId);
  expect((await claim(otherDevice!.id)).result).toEqual([]);
  expect((await claim(agent.device.id)).result).toHaveLength(1);
  expect(await other.host.sync()).toEqual([]);
  expect((await home.host.sync()).map(({ items }) => items.map((item) => item.sourceRef))).toEqual([
    [
      {
        source: "owner_message",
        reason: "direct_message",
        messageId: sent.id,
        conversationId: dm.id,
        threadId: null,
      },
    ],
  ]);
  expect(
    (await home.agentWork.loadSources([sent.id])).result.messages.map((message) => message.body),
  ).toEqual(["Wake the home desktop"]);
  await alice.deleteMessage(sent.id);
  expect((await home.agentWork.loadSources([sent.id])).result).toEqual({
    messages: [],
    inaccessible: [sent.id],
  });
});

test("device place checks allow only places the owner can see", async () => {
  const { agent, alice, dm } = await agentWorkFixture(f);
  const root = await alice.sendMessage(dm.id, "Thread root");
  const device = await createRepositories(f.db).forDeviceSession(agent.identity);
  expect(await device.agentWork.canUsePlace({ conversationId: dm.id, threadId: null })).toBe(true);
  expect(await device.agentWork.canUsePlace({ conversationId: dm.id, threadId: root.id })).toBe(
    true,
  );
  expect(
    await device.agentWork.canUsePlace({ conversationId: crypto.randomUUID(), threadId: null }),
  ).toBe(false);
  expect(
    await device.agentWork.canUsePlace({ conversationId: dm.id, threadId: crypto.randomUUID() }),
  ).toBe(false);
});

test("device sessions reject unverified users, nonmembers and another owner's installation", async () => {
  const installationId = crypto.randomUUID();
  await registerDevice(f.db, "alice", { installationId, name: "Desktop", platform: "test" });
  const repositories = createRepositories(f.db);
  const identity = { userId: "alice", organizationId: f.orgA, installationId };
  expect(await rejection(repositories.forDeviceSession(identity))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f.verifyEmails();
  expect(
    await rejection(repositories.forDeviceSession({ ...identity, organizationId: f.orgB })),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(repositories.forDeviceSession({ ...identity, userId: "bob" })),
  ).toBeInstanceOf(AccessDeniedError);
});
