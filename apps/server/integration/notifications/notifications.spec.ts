import { concurrently, result, tasks } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test, type Actor } from "../test-support/fixtures";
import { connectOrganizations, sharePartnerChannel } from "../test-support/sharing";
import { expect } from "@playwright/test";

const origin = appOrigin;

type SetupInput =
  | Omit<z.input<typeof conversationInput>, "organizationId">
  | Omit<z.input<typeof messageInput>, "organizationId">
  | Omit<z.input<typeof leaveInput>, "organizationId">
  | Omit<z.input<typeof sharingAcceptInput>, "organizationId">
  | z.input<typeof notificationGroupReadInput>;

test("grouped notifications enforce recipient, workspace, current access, authentication, and mutation origin", async ({
  actors: { owner, recipient: sharedRecipient },
  workspace,
  request,
}) => {
  const [recipient] = await workspace(sharedRecipient);
  const post = async (actor: Actor, path: string, data: SetupInput) => {
    const response = await actor.request.post(`/api/v1/${path}`, {
      headers: { origin },
      data: { organizationId: actor.organizationId, ...data },
    });
    expect(response.ok()).toBe(true);
    return (await response.json()).data;
  };
  const channel = await post(owner, "messaging/conversations", {
    kind: "channel",
    name: "Private launch",
    private: true,
  });
  await connectOrganizations(owner, recipient);
  await sharePartnerChannel(owner, recipient, channel.id);
  const root = await post(recipient, "messaging/messages", {
    conversationId: channel.id,
    body: "Root",
  });
  await post(owner, "messaging/messages", {
    conversationId: channel.id,
    threadId: root.id,
    body: "First reply",
  });
  await post(owner, "messaging/messages", {
    conversationId: channel.id,
    threadId: root.id,
    body: "Second reply",
  });
  const query = { organizationId: recipient.organizationId };
  const [page] = await Promise.all([
    recipient.request.get("/api/v1/context/notifications/groups", { params: query }),
    (async () => {
      const replies = await recipient.request.get("/api/v1/context/notifications/groups", {
        params: { ...query, kinds: "reply", filter: "unread" },
      });
      expect(replies.ok()).toBe(true);
      expect((await replies.json()).data.items).toHaveLength(1);
    })(),
  ]);
  expect(page.ok()).toBe(true);
  const group = (await page.json()).data.items[0];
  expect(group).toMatchObject({ count: 2, unreadCount: 2, groupKey: `thread:${root.id}` });
  const read = { ...query, groupKey: group.groupKey, through: group.newestCursor };
  // Desktop alerts read other memberships without changing the active workspace.
  await workspace(recipient);
  const background = await recipient.request.get("/api/v1/context/notifications/alerts", {
    params: { ...query, filter: "unread" },
  });
  expect(background.ok()).toBe(true);
  expect((await background.json()).data.items).toMatchObject([
    { groupKey: group.groupKey, unreadCount: 2 },
  ]);
  const foreignAlerts = await owner.request.get("/api/v1/context/notifications/alerts", {
    params: query,
  });
  expect(foreignAlerts.status()).toBe(404);
  const inactiveWrite = await recipient.request.post("/api/v1/context/notifications/read-group", {
    headers: { origin },
    data: read,
  });
  expect(inactiveWrite.status()).toBe(403);
  const restoredWorkspace = await recipient.request.post("/api/auth/organization/set-active", {
    headers: { origin },
    data: query,
  });
  expect(restoredWorkspace.ok()).toBe(true);
  await concurrently(
    async () =>
      expect(
        (await request.get("/api/v1/context/notifications/groups", { params: query })).status(),
      ).toBe(401),
    async () =>
      expect(
        (
          await recipient.request.get("/api/v1/context/notifications/groups", {
            params: { organizationId: owner.organizationId },
          })
        ).status(),
      ).toBe(403),
    async () => {
      const foreign = await owner.request.get("/api/v1/context/notifications/events", {
        params: { organizationId: owner.organizationId, groupKey: group.groupKey },
      });
      expect((await foreign.json()).data.items).toEqual([]);
    },
    async () =>
      expect(
        (
          await owner.request.post("/api/v1/context/notifications/read-group", {
            headers: { origin },
            data: { ...read, organizationId: owner.organizationId },
          })
        ).status(),
      ).toBe(404),
    async () =>
      expect(
        (
          await recipient.request.post("/api/v1/context/notifications/read-group", {
            headers: { origin: "https://untrusted.example" },
            data: read,
          })
        ).status(),
      ).toBe(403),
  );
  // Read after the rejected writes, so a write that slipped through would show here.
  const status = await recipient.request.get("/api/v1/context/notifications/unread", {
    params: query,
  });
  expect((await status.json()).data).toEqual({ unread: true });
  await post(recipient, "context/notifications/read-group", read);
  const after = await recipient.request.get("/api/v1/context/notifications/unread", {
    params: query,
  });
  expect((await after.json()).data).toEqual({ unread: false });
  await post(recipient, "context/notifications/read-group", { ...read, read: false });
  const restored = await recipient.request.get("/api/v1/context/notifications/groups", {
    params: { ...query, filter: "unread" },
  });
  expect((await restored.json()).data.items).toMatchObject([
    { groupKey: group.groupKey, unreadCount: 2 },
  ]);
  await post(owner, "messaging/messages", {
    conversationId: channel.id,
    threadId: root.id,
    body: "Arrived after the displayed group",
  });
  await post(recipient, "context/notifications/read-group", read);
  const concurrent = await recipient.request.get("/api/v1/context/notifications/groups", {
    params: { ...query, filter: "unread" },
  });
  expect((await concurrent.json()).data.items).toMatchObject([
    { groupKey: group.groupKey, unreadCount: 1 },
  ]);
  expect(
    (
      await owner.request.post("/api/v1/context/notifications/read-group", {
        headers: { origin },
        data: { ...read, organizationId: owner.organizationId, read: false },
      })
    ).status(),
  ).toBe(404);
  await post(recipient, "messaging/conversations/leave", { conversationId: channel.id });
  await concurrently(
    ...["groups", "events"].map((path) => async () => {
      const response = await recipient.request.get(`/api/v1/context/notifications/${path}`, {
        params: { ...query, groupKey: group.groupKey },
      });
      expect(response.ok()).toBe(true);
      expect((await response.json()).data.items).toEqual([]);
    }),
    async () =>
      expect(
        (
          await recipient.request.post("/api/v1/context/notifications/read-group", {
            headers: { origin },
            data: read,
          })
        ).status(),
      ).toBe(404),
  );
});
test("opening a record reads only the caller's alerts about it, from trusted origins", async ({
  actors,
  workspace,
  request,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const projectEntityId = await tasks.create(owner, { action: "createProject", name: "Launch" });
  const project = await result<{ actors: { entityId: string; name: string }[] }>(
    await tasks.project(owner, projectEntityId),
  );
  const memberId = project.actors.find((actor) => actor.name === member.name)!.entityId;
  await result(
    await tasks.write(owner, {
      action: "share",
      projectEntityId,
      actorEntityId: memberId,
      level: "edit",
    }),
  );
  const taskEntityId = await tasks.create(owner, {
    action: "createTask",
    projectEntityId,
    title: "Review release",
    assigneeActorEntityId: memberId,
  });
  const query = { organizationId: member.organizationId };
  const events = async (entityId: string) =>
    result<{
      items: { id: string; entityId: string | null; kind: string; readAt: string | null }[];
      nextCursor: string | null;
    }>(
      await member.request.get("/api/v1/context/notifications/events", {
        params: { ...query, groupKey: `entity:${entityId}` },
      }),
    );
  const unread = async () =>
    (
      await result<{ unread: boolean }>(
        await member.request.get("/api/v1/context/notifications/unread", { params: query }),
      )
    ).unread;
  const taskAlerts = await events(taskEntityId);
  expect(taskAlerts.nextCursor).toBeNull();
  expect(taskAlerts.items).toMatchObject([
    { entityId: taskEntityId, kind: "assignment", readAt: null },
  ]);
  const projectAlerts = await events(projectEntityId);
  expect(projectAlerts.nextCursor).toBeNull();
  expect(projectAlerts.items).toMatchObject([
    { entityId: projectEntityId, kind: "access_granted", readAt: null },
  ]);
  expect(await unread()).toBe(true);
  const data = { ...query, entityId: taskEntityId };
  await concurrently(
    async () =>
      expect(
        (
          await request.post("/api/v1/context/notifications/read-entity", {
            headers: { origin },
            data,
          })
        ).status(),
      ).toBe(401),
    async () =>
      expect(
        (
          await member.request.post("/api/v1/context/notifications/read-entity", {
            headers: { origin: "https://untrusted.example" },
            data,
          })
        ).status(),
      ).toBe(403),
  );
  // Another person opening the record leaves the assignee's alert unread.
  await result(
    await owner.request.post("/api/v1/context/notifications/read-entity", {
      headers: { origin },
      data: { organizationId: owner.organizationId, entityId: taskEntityId },
    }),
  );
  expect(await events(taskEntityId)).toEqual(taskAlerts);
  expect(await events(projectEntityId)).toEqual(projectAlerts);
  expect(await unread()).toBe(true);
  await result(
    await member.request.post("/api/v1/context/notifications/read-entity", {
      headers: { origin },
      data,
    }),
  );
  const readTaskAlerts = await events(taskEntityId);
  expect(readTaskAlerts.items.map((item) => item.id)).toEqual(
    taskAlerts.items.map((item) => item.id),
  );
  expect(readTaskAlerts.items.every((item) => item.readAt !== null)).toBe(true);
  expect(await events(projectEntityId)).toEqual(projectAlerts);
  expect(await unread()).toBe(true);
  await result(
    await member.request.post("/api/v1/context/notifications/read-entity", {
      headers: { origin },
      data: { ...query, entityId: projectEntityId },
    }),
  );
  expect(await unread()).toBe(false);
});
test("following a record is the caller's own choice, needs view access, and comes from trusted origins", async ({
  actors,
  workspace,
  request,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const projectEntityId = await tasks.create(owner, { action: "createProject", name: "Launch" });
  const hiddenProject = await tasks.create(owner, { action: "createProject", name: "Private" });
  const project = await result<{ actors: { entityId: string; name: string }[] }>(
    await tasks.project(owner, projectEntityId),
  );
  const memberId = project.actors.find((actor) => actor.name === member.name)!.entityId;
  await result(
    await tasks.write(owner, {
      action: "share",
      projectEntityId,
      actorEntityId: memberId,
      level: "view",
    }),
  );
  const taskEntityId = await tasks.create(owner, {
    action: "createTask",
    projectEntityId,
    title: "Review release",
  });
  const hiddenTask = await tasks.create(owner, {
    action: "createTask",
    projectEntityId: hiddenProject,
    title: "Secret",
  });
  const query = { organizationId: member.organizationId, entityId: taskEntityId };
  const state = async (actor: Actor) =>
    result<{ following: boolean; explicit: boolean }>(
      await actor.request.get("/api/v1/context/following", {
        params: { organizationId: actor.organizationId, entityId: taskEntityId },
      }),
    );
  expect(await state(member)).toEqual({ following: false, explicit: false });
  expect(await state(owner)).toEqual({ following: true, explicit: false });
  const follow = (actor: Actor, data: z.input<typeof contextFollow>, headers = { origin }) =>
    actor.request.post("/api/v1/context/follow", { headers, data });
  await concurrently(
    async () =>
      expect((await request.get("/api/v1/context/following", { params: query })).status()).toBe(
        401,
      ),
    async () =>
      expect(
        (
          await follow(
            member,
            { ...query, following: true },
            { origin: "https://untrusted.example" },
          )
        ).status(),
      ).toBe(403),
    async () =>
      expect(
        (await follow(member, { ...query, entityId: hiddenTask, following: true })).status(),
      ).toBe(404),
    async () =>
      expect(
        (
          await actors.outsider.request.get("/api/v1/context/following", { params: query })
        ).status(),
      ).toBe(403),
  );
  expect(await result(await follow(member, { ...query, following: true }))).toEqual({
    following: true,
    explicit: true,
  });
  expect(await state(member)).toEqual({ following: true, explicit: true });
  expect(await state(owner)).toEqual({ following: true, explicit: false });
});
import type { contextFollow } from "@substrate/contracts/context/input";
import type { notificationGroupReadInput } from "@substrate/contracts/context/notification-groups";
import type {
  conversationInput,
  messageInput,
  leaveInput,
} from "@substrate/contracts/messaging/input";
import type { sharingAcceptInput } from "@substrate/contracts/messaging/sharing";

import type { z } from "zod";
