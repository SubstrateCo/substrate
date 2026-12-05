import { registerDevice } from "../test-support/agent-work";
import { concurrently } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

const origin = appOrigin;

test("only the agent's owner lists, creates, changes, reviews and deletes its subscriptions", async ({
  actors,
  workspace: createWorkspace,
  request: anonymous,
}) => {
  const [scopedOwner, scopedMember] = await createWorkspace(actors.owner, actors.member);
  const owner = scopedOwner.request;
  const member = scopedMember.request;
  const organizationId = scopedOwner.organizationId;
  const installationId = crypto.randomUUID();
  await registerDevice(owner, installationId);
  const saved = await owner.post("/api/v1/agents/actors/save", {
    headers: { "x-substrate-installation": installationId, origin },
    data: { name: "Research", instructions: "Help", harness: "claude", enabled: true },
  });
  expect(saved.ok()).toBe(true);
  const userAgentId: string = (await saved.json()).data.id;

  const listPath = `/api/v1/agent-work/subscriptions?organizationId=${organizationId}&userAgentId=${userAgentId}`;
  const create = (request: typeof owner) =>
    request.post("/api/v1/agent-work/subscriptions", {
      headers: { origin },
      data: {
        organizationId,
        userAgentId,
        scope: "type",
        recordTypes: ["task"],
        instructions: "Tell me when a task is blocked.",
      },
    });
  await concurrently(
    async () => expect((await create(anonymous)).status()).toBe(401),
    async () => expect((await create(member)).status()).toBe(404),
  );
  const created = await create(owner);
  expect(created.ok()).toBe(true);
  const subscription = (await created.json()).data;
  expect(subscription).toMatchObject({
    userAgentId,
    scope: "type",
    entityTypes: ["task"],
    level: "report",
    status: "active",
    createdBy: "owner",
  });
  const subscriptionPath = `/api/v1/agent-work/subscriptions/${subscription.id}`;

  await concurrently(
    async () => expect((await anonymous.get(listPath)).status()).toBe(401),
    async () => expect((await member.get(listPath)).status()).toBe(404),
    async () => {
      const listed = await owner.get(listPath);
      expect(listed.ok()).toBe(true);
      expect((await listed.json()).data.map((row: { id: string }) => row.id)).toEqual([
        subscription.id,
      ]);
    },
  );

  const update = (request: typeof owner) =>
    request.patch(subscriptionPath, {
      headers: { origin },
      data: { organizationId, changes: { level: "act", paused: true } },
    });
  await concurrently(
    async () => expect((await update(anonymous)).status()).toBe(401),
    async () => expect((await update(member)).status()).toBe(404),
  );
  const updated = await update(owner);
  expect(updated.ok()).toBe(true);
  expect((await updated.json()).data).toMatchObject({
    level: "act",
    status: "paused",
    pauseReason: "owner",
  });

  const review = (request: typeof owner) =>
    request.post("/api/v1/agent-work/subscriptions/review", {
      headers: { origin },
      data: { organizationId, userAgentId },
    });
  await concurrently(
    async () => expect((await review(anonymous)).status()).toBe(401),
    async () => expect((await review(member)).status()).toBe(404),
  );
  expect((await review(owner)).ok()).toBe(true);

  const remove = (request: typeof owner) =>
    request.delete(`${subscriptionPath}?organizationId=${organizationId}`, {
      headers: { origin },
    });
  await concurrently(
    async () => expect((await remove(anonymous)).status()).toBe(401),
    async () => expect((await remove(member)).status()).toBe(404),
  );
  expect((await remove(owner)).ok()).toBe(true);
  expect((await (await owner.get(listPath)).json()).data).toEqual([]);
});
