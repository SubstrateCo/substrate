import { provisionVerifiedAccount } from "../test-support/auth";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { Mailpit } from "../test-support/mailpit";
import { provisionWorkspaceSession } from "../test-support/organizations";
import { expect } from "@playwright/test";
import { z } from "zod";

test("a staged send rejects an account mismatch without creating a message", async ({
  request,
}) => {
  const suffix = crypto.randomUUID();
  await provisionVerifiedAccount({ request }, new Mailpit(request), {
    name: "Share recipient",
    email: `staged-${suffix}@example.test`,
    password: `Staged-${suffix}!`,
  });
  const organization = await provisionWorkspaceSession(
    request,
    "Share workspace",
    `share-${suffix}`,
  );
  const created = await request.post("/api/v1/messaging/conversations", {
    headers: { origin: appOrigin },
    data: {
      organizationId: organization.id,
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
    organizationId: organization.id,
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
    params: { organizationId: organization.id, conversationId: channel.id },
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
