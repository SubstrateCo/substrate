import type { InboxConfig, InboxPage } from "@substrate/contracts/inbox-zero";

import { rejected, result, tasks } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test, type Actor } from "../test-support/fixtures";
import { expect } from "@playwright/test";

const read = (actor: Actor, params: { limit?: number; cursor?: string } = {}) =>
  actor.request.get("/api/v1/inbox-zero", {
    params: { organizationId: actor.organizationId, ...params },
  });
const configure = (actor: Actor, config: InboxConfig, origin = appOrigin) =>
  actor.request.put("/api/v1/inbox-zero", {
    headers: { origin },
    data: { organizationId: actor.organizationId, ...config },
  });

test("inbox settings cannot cross users, workspaces, origins or stale revisions", async ({
  actors: { owner: sharedOwner, member: sharedMember, outsider },
  workspace,
  request: anonymous,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  const initial = await result<InboxPage>(await read(owner));
  const memberInitial = await result<InboxPage>(await read(member));
  const saved = await result<InboxConfig>(
    await configure(owner, { ...initial.config, defaultView: true, sources: [] }),
  );
  expect(saved.revision).toBe(initial.config.revision + 1);
  expect((await result<InboxPage>(await read(member))).config).toEqual(memberInitial.config);
  expect((await configure(owner, initial.config)).status()).toBe(409);
  expect(
    (
      await configure(owner, { ...saved, defaultView: false }, "https://untrusted.example.test")
    ).status(),
  ).toBe(403);
  expect(
    (
      await anonymous.put("/api/v1/inbox-zero", {
        headers: { origin: appOrigin },
        data: { organizationId: owner.organizationId, ...saved },
      })
    ).status(),
  ).toBe(401);
  await rejected(
    await outsider.request.get("/api/v1/inbox-zero", {
      params: { organizationId: owner.organizationId },
    }),
  );
  await rejected(
    await outsider.request.put("/api/v1/inbox-zero", {
      headers: { origin: appOrigin },
      data: { organizationId: owner.organizationId, ...saved },
    }),
  );
  expect(
    (
      await owner.request.put("/api/v1/inbox-zero", {
        headers: { origin: appOrigin },
        data: {
          organizationId: owner.organizationId,
          ...saved,
          actorEntityId: crypto.randomUUID(),
        },
      })
    ).status(),
  ).toBe(400);
  expect((await result<InboxPage>(await read(owner))).config).toEqual(saved);
});

test("HTTP paging keeps inbox counts stable and excludes another member's private tasks", async ({
  actors: { owner: sharedOwner, member: sharedMember },
  workspace,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  const projectId = await tasks.create(owner, { action: "createProject", name: "Private inbox" });
  const actor = (
    await result<{ currentActorEntityId: string }>(await tasks.project(owner, projectId))
  ).currentActorEntityId;
  const ids = [];
  for (const title of ["Inbox first", "Inbox second"])
    ids.push(
      await tasks.create(owner, {
        action: "createTask",
        projectEntityId: projectId,
        title,
        assigneeActorEntityId: actor,
      }),
    );
  const initial = await result<InboxPage>(await read(owner));
  const sourceId = crypto.randomUUID();
  await result<InboxConfig>(
    await configure(owner, {
      ...initial.config,
      sources: [{ id: sourceId, name: "Private tasks", kind: "tasks", enabled: true, projectId }],
    }),
  );
  const first = await result<InboxPage>(await read(owner, { limit: 1 }));
  expect(first.total).toBe(2);
  expect(first.counts[sourceId]).toBe(2);
  expect(first.items).toHaveLength(1);
  expect(first.nextCursor).not.toBeNull();
  const second = await result<InboxPage>(
    await read(owner, { limit: 1, cursor: first.nextCursor! }),
  );
  expect(second.total).toBe(2);
  expect(second.counts).toEqual(first.counts);
  expect(
    [...first.items, ...second.items]
      .flatMap((item) => (item.kind === "task" ? [item.entityId] : []))
      .toSorted(),
  ).toEqual(ids.toSorted());
  expect(second.nextCursor).toBeNull();
  const privateValues = ["Private inbox", "Private tasks", "Inbox first", "Inbox second"];
  const memberPage = await result<InboxPage>(await read(member));
  expect(memberPage.total).toBe(0);
  for (const value of privateValues) expect(JSON.stringify(memberPage).includes(value)).toBe(false);
  await rejected(
    await configure(member, {
      ...memberPage.config,
      sources: [
        { id: crypto.randomUUID(), name: "Guess", kind: "tasks", enabled: true, projectId },
      ],
    }),
    privateValues,
  );
  expect((await read(owner, { cursor: "not-a-valid-cursor" })).status()).toBe(400);
});

test("channel inbox sources require access and list only unsettled roots", async ({
  actors: { owner: sharedOwner, member: sharedMember },
  workspace,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  const { id: conversationId } = await result<{ id: string }>(
    await owner.request.post("/api/v1/messaging/conversations", {
      headers: { origin: appOrigin },
      data: {
        organizationId: owner.organizationId,
        kind: "channel",
        name: "Private inbox channel",
        private: true,
      },
    }),
  );
  const { id: messageId } = await result<{ id: string }>(
    await owner.request.post("/api/v1/messaging/messages", {
      headers: { origin: appOrigin },
      data: { organizationId: owner.organizationId, conversationId, body: "Open root" },
    }),
  );
  await result(
    await owner.request.post("/api/v1/messaging/messages", {
      headers: { origin: appOrigin },
      data: {
        organizationId: owner.organizationId,
        conversationId,
        threadId: messageId,
        body: "Reply is not a separate inbox item",
      },
    }),
  );
  const source = {
    id: crypto.randomUUID(),
    name: "Private channel",
    kind: "channel" as const,
    enabled: true,
    conversationId,
  };
  const ownerPage = await result<InboxPage>(await read(owner));
  await result<InboxConfig>(await configure(owner, { ...ownerPage.config, sources: [source] }));
  const memberPage = await result<InboxPage>(await read(member));
  await rejected(await configure(member, { ...memberPage.config, sources: [source] }), [
    "Private inbox channel",
    "Open root",
  ]);
  const open = await result<InboxPage>(await read(owner));
  expect(open.total).toBe(1);
  expect(open.items).toMatchObject([{ kind: "thread", conversationId, messageId }]);
  await result(
    await owner.request.post("/api/v1/messaging/messages/settle", {
      headers: { origin: appOrigin },
      data: { organizationId: owner.organizationId, messageId, settled: true },
    }),
  );
  const settled = await result<InboxPage>(await read(owner));
  expect(settled.items).toEqual([]);
  expect(settled.total).toBe(0);
  expect(settled.counts[source.id]).toBe(0);
});
