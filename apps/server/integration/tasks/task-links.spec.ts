import { concurrently, rejected, result, tasks } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test, type Actor } from "../test-support/fixtures";
import { expect } from "@playwright/test";

type End = { entityId: string; title: string } | null;
type Detail = {
  actors: { entityId: string; name: string }[];
  links: { id: string; kind: string; source: End; target: End; blocking: boolean }[];
};

const { write, create: created, project } = tasks;

async function setup(owner: Actor, member: Actor) {
  const [open, closed] = await Promise.all([
    created(owner, { action: "createProject", name: "Open work" }),
    created(owner, { action: "createProject", name: "Closed work" }),
  ]);
  const [visible, secret, detail] = await Promise.all([
    created(owner, {
      action: "createTask",
      projectEntityId: open,
      title: "Visible task",
    }),
    created(owner, {
      action: "createTask",
      projectEntityId: closed,
      title: "Undisclosed acquisition",
    }),
    (async () => result<Detail>(await project(owner, open)))(),
  ]);
  const memberActor = detail.actors.find((actor) => actor.name === member.name)!.entityId;
  await result(
    await write(owner, {
      action: "share",
      projectEntityId: open,
      actorEntityId: memberActor,
      level: "edit",
    }),
  );
  return { open, closed, visible, secret, memberActor };
}

test("task links enforce access, origin, and workspace, and require access to both tasks", async ({
  actors: { owner: sharedOwner, member: sharedMember, outsider },
  workspace,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  const { open, closed, visible, secret, memberActor } = await setup(owner, member);
  const link = {
    action: "addTaskLink" as const,
    projectEntityId: open,
    taskEntityId: visible,
    relation: "blocked_by" as const,
    otherTaskEntityId: secret,
  };
  await concurrently(
    async () =>
      expect((await write(owner, link, "https://untrusted.example.test")).status()).toBe(403),
    async () => rejected(await write(member, link), ["Undisclosed acquisition"]),
    async () =>
      rejected(
        await write(outsider, { ...link, relation: "related_to", otherTaskEntityId: visible }),
      ),
  );
  await result(await write(owner, link));
  expect((await write(owner, link)).status()).toBe(400);

  const seen = await project(member, open);
  expect(await seen.text()).not.toContain("Undisclosed acquisition");
  expect(await seen.text()).not.toContain(secret);
  expect((await result<Detail>(seen)).links).toEqual([]);
  const [saved] = (await result<Detail>(await project(owner, open))).links;
  expect(saved).toMatchObject({
    kind: "blocks",
    source: { entityId: secret, title: "Undisclosed acquisition" },
    target: { entityId: visible, title: "Visible task" },
    blocking: true,
  });

  const remove = { action: "removeTaskLink" as const, linkId: saved!.id };
  await rejected(await write(member, { ...remove, projectEntityId: closed, taskEntityId: secret }));
  await rejected(await write(member, { ...remove, projectEntityId: open, taskEntityId: visible }));
  await result(
    await write(owner, {
      action: "share",
      projectEntityId: closed,
      actorEntityId: memberActor,
      level: "view",
    }),
  );
  expect((await result<Detail>(await project(member, open))).links).toEqual([saved]);
  await result(await write(member, { ...remove, projectEntityId: open, taskEntityId: visible }));
  expect((await result<Detail>(await project(owner, open))).links).toEqual([]);
});

test("task discussions use shared messages, references and task access", async ({
  actors: { owner: sharedOwner, member: sharedMember, outsider },
  workspace,
  request: anonymous,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  const { open, visible, secret, memberActor } = await setup(owner, member);
  const second = await created(owner, {
    action: "createTask",
    projectEntityId: open,
    title: "Second task",
  });
  const resolve = (actor: Actor, entityId = second) =>
    actor.request.post("/api/v1/context/discussion", {
      headers: { origin: appOrigin },
      data: { organizationId: actor.organizationId, entityId },
    });
  const { conversationId } = await result<{ conversationId: string }>(await resolve(member));
  await concurrently(
    async () =>
      expect(await result(await resolve(owner))).toEqual({
        kind: "conversation",
        conversationId,
        threadId: null,
        unavailable: false,
      }),
    async () => rejected(await resolve(member, secret), ["Undisclosed acquisition"]),
    // A project is a container: its tasks have discussions, it has none.
    async () => rejected(await resolve(owner, open)),
    async () => rejected(await resolve(outsider)),
    async () =>
      expect(
        (
          await anonymous.post("/api/v1/context/discussion", {
            headers: { origin: appOrigin },
            data: { organizationId: owner.organizationId, entityId: second },
          })
        ).status(),
      ).toBe(401),
  );

  const send = (actor: Actor, body: string, target = conversationId) =>
    actor.request.post("/api/v1/messaging/messages", {
      headers: { origin: appOrigin },
      data: { organizationId: actor.organizationId, conversationId: target, body },
    });
  const messages = (actor: Actor) =>
    actor.request.get("/api/v1/messaging/messages", {
      params: { organizationId: actor.organizationId, conversationId },
    });
  await rejected(await send(member, `See @[task:${secret}]`), ["Undisclosed acquisition"]);
  const sent = await result<{ id: string }>(
    await send(owner, `@[person:${memberActor}] see @[task:${visible}] and @[task:${secret}]`),
  );
  await concurrently(
    async () =>
      expect(await result<{ id: string }[]>(await messages(member))).toMatchObject([
        { id: sent.id },
      ]),
    async () => {
      const page = await member.request.post("/api/v1/context/message-page", {
        headers: { origin: appOrigin },
        data: { organizationId: member.organizationId, messageIds: [sent.id] },
      });
      expect(await page.text()).not.toContain("Undisclosed acquisition");
      const [context] = await result<{ links: { entityId: string }[] }[]>(page);
      expect(context!.links).toEqual(
        expect.arrayContaining([expect.objectContaining({ entityId: visible })]),
      );
      expect(context!.links.some((link) => link.entityId === secret)).toBe(false);
    },
    async () => {
      const related = await member.request.get("/api/v1/context/related", {
        params: { organizationId: member.organizationId, entityId: visible },
      });
      expect(
        (await result<{ messages: { items: { messageId: string }[] } }>(related)).messages.items,
      ).toEqual(expect.arrayContaining([expect.objectContaining({ messageId: sent.id })]));
    },
    async () => {
      const feed = await member.request.get("/api/v1/context/notifications/groups", {
        params: { organizationId: member.organizationId },
      });
      const { items } = await result<{ items: { kind: string; actorName: string | null }[] }>(feed);
      expect(items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: "mention", actorName: owner.name }),
        ]),
      );
    },
  );

  const derived = await result<{ entityId: string }>(
    await owner.request.post("/api/v1/context/source-tasks", {
      headers: { origin: appOrigin },
      data: {
        organizationId: owner.organizationId,
        requestId: crypto.randomUUID(),
        messageId: sent.id,
        projectEntityId: open,
        title: "Follow up from the discussion",
      },
    }),
  );
  const sourceContext = await result<{ links: { entityId: string; purpose: string }[] }[]>(
    await owner.request.post("/api/v1/context/message-page", {
      headers: { origin: appOrigin },
      data: { organizationId: owner.organizationId, messageIds: [sent.id] },
    }),
  );
  expect(sourceContext[0]!.links).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ entityId: derived.entityId, purpose: "source" }),
    ]),
  );

  await result(
    await write(owner, {
      action: "share",
      projectEntityId: open,
      actorEntityId: memberActor,
      level: "view",
    }),
  );
  await concurrently(
    async () =>
      expect(await result(await resolve(member))).toEqual({
        kind: "conversation",
        conversationId,
        threadId: null,
        unavailable: false,
      }),
    async () => {
      expect(await result<{ id: string }[]>(await messages(member))).toMatchObject([
        { id: sent.id },
      ]);
      await rejected(await send(member, "Read-only viewer"));
    },
    async () => {
      const conversations = await result<{ id: string; canPost: boolean; subject: unknown }[]>(
        await member.request.get("/api/v1/messaging/conversations", {
          params: { organizationId: member.organizationId, conversationId },
        }),
      );
      expect(
        conversations.find((conversation) => conversation.id === conversationId),
      ).toMatchObject({
        canPost: false,
        subject: { entityType: "task", entityId: second, location: open, title: "Second task" },
      });
    },
  );
  await result(
    await write(owner, {
      action: "share",
      projectEntityId: open,
      actorEntityId: memberActor,
      level: "comment",
    }),
  );
  await result(await send(member, "Comment access can reply"));
  await concurrently(
    async () =>
      rejected(
        await owner.request.post("/api/v1/messaging/members", {
          headers: { origin: appOrigin },
          data: { organizationId: owner.organizationId, conversationId, emails: [outsider.email] },
        }),
      ),
    ...["join", "leave", "delete"].map(
      (action) => async () =>
        rejected(
          await owner.request.post(`/api/v1/messaging/conversations/${action}`, {
            headers: { origin: appOrigin },
            data: { organizationId: owner.organizationId, conversationId },
          }),
        ),
    ),
  );
  await result(
    await write(owner, { action: "revoke", projectEntityId: open, actorEntityId: memberActor }),
  );
  await concurrently(
    async () => rejected(await messages(member)),
    async () => rejected(await resolve(member)),
    async () => rejected(await send(member, "Revoked")),
  );
});
