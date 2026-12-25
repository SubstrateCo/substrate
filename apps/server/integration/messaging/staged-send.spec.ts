import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import { z } from "zod";

test("a staged send rejects an account mismatch without creating a message", async ({
  account: { request, organizationId },
}) => {
  const created = await request.post("/api/v1/messaging/conversations", {
    headers: { origin: appOrigin },
    data: {
      organizationId,
      kind: "channel",
      name: "Incoming shares",
      private: true,
    },
  });
  expect(created.ok()).toBe(true);
  const channel = z
    .object({
      success: z.literal(true),
      data: z.object({ id: z.uuid() }),
    })
    .parse(await created.json()).data;
  const input = {
    organizationId,
    conversationId: channel.id,
    body: "Private incoming share",
    requestId: crypto.randomUUID(),
  };
  const rejected = await request.post("/api/v1/messaging/messages", {
    headers: { origin: appOrigin },
    data: { ...input, expectedUserId: "previous-account" },
  });
  expect(rejected.status()).toBe(403);
  expect(await rejected.json()).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });
  const messages = await request.get("/api/v1/messaging/messages", {
    params: { organizationId, conversationId: channel.id },
  });
  expect(messages.ok()).toBe(true);
  expect(await messages.json()).toMatchObject({ success: true, data: [] });
  const session = z
    .object({ user: z.object({ id: z.string() }) })
    .parse(await (await request.get("/api/auth/get-session")).json());
  const accepted = await request.post("/api/v1/messaging/messages", {
    headers: { origin: appOrigin },
    data: { ...input, expectedUserId: session.user.id },
  });
  expect(accepted.ok()).toBe(true);
});
