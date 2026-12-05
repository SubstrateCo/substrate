import type { conversationInput, messageInput } from "@substrate/contracts/messaging/input";
import type { ServiceResult } from "@substrate/contracts/result";

import { appOrigin } from "../test-support/environment";
import { test, type Actor } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import type { z } from "zod";

type CreateInput =
  | Omit<z.input<typeof conversationInput>, "organizationId">
  | Omit<z.input<typeof messageInput>, "organizationId">;

async function create(actor: Actor, endpoint: string, input: CreateInput) {
  const response = await actor.request.post(`/api/v1/messaging/${endpoint}`, {
    headers: { origin: appOrigin },
    data: { organizationId: actor.organizationId, ...input },
  });
  expect(response.ok()).toBe(true);
  const result: ServiceResult<{ id: string }> = await response.json();
  if (!result.success) throw new Error(result.error.message);
  return result.data;
}

test("link discovery checks conversation and workspace access before returning metadata", async ({
  actors: { owner, member, outsider },
}) => {
  const channel = await create(owner, "conversations", {
    kind: "channel",
    name: "Private link sources",
    private: true,
  });
  const message = await create(owner, "messages", {
    conversationId: channel.id,
    body: "https://github.com/acme/private/issues/9",
  });
  const read = (
    actor: Actor,
    conversationId = channel.id,
    extra: { beforeMessageId?: string } = {},
  ) =>
    actor.request.get("/api/v1/messaging/links", {
      params: { organizationId: actor.organizationId, conversationId, ...extra },
    });
  for (const actor of [member, outsider]) {
    const response = await read(actor);
    expect(response.status()).toBe(404);
    expect(await response.text()).not.toContain("acme");
  }
  const response = await read(owner);
  expect(response.ok()).toBe(true);
  const result: ServiceResult<{ items: { messageId: string; links: { provider: string }[] }[] }> =
    await response.json();
  if (!result.success) throw new Error(result.error.message);
  expect(result.data.items).toMatchObject([
    { messageId: message.id, links: [{ provider: "github" }] },
  ]);
  expect((await read(owner, "invalid")).status()).toBe(400);
  expect((await read(owner, channel.id, { beforeMessageId: "invalid" })).status()).toBe(400);
  const other = await create(owner, "conversations", {
    kind: "channel",
    name: "Other link sources",
  });
  expect((await read(owner, other.id, { beforeMessageId: message.id })).status()).toBe(404);
});

test("link discovery reads past messages without links instead of returning an empty page", async ({
  actors: { owner },
}) => {
  const channel = await create(owner, "conversations", { kind: "channel", name: "Quiet links" });
  const message = await create(owner, "messages", {
    conversationId: channel.id,
    body: "https://github.com/acme/app/issues/1",
  });
  await Promise.all(
    Array.from({ length: 51 }, (_, index) =>
      create(owner, "messages", { conversationId: channel.id, body: `No link ${index}` }),
    ),
  );
  const response = await owner.request.get("/api/v1/messaging/links", {
    params: { organizationId: owner.organizationId, conversationId: channel.id },
  });
  const result: ServiceResult<{ items: { messageId: string }[]; nextCursor: string | null }> =
    await response.json();
  if (!result.success) throw new Error(result.error.message);
  expect(result.data).toMatchObject({ items: [{ messageId: message.id }], nextCursor: null });
});
