import type { NativePushData } from "@substrate/contracts/notifications/push";

import { appOrigin } from "../test-support/environment";
import { test, type Actor } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";

const origin = appOrigin;
/** The integration servers send native pushes here (`EXPO_PUSH_API_URL` in the config). */
const fakeExpoPort = 3290;

const deviceToken = () => `ExponentPushToken[${randomUUID().replaceAll("-", "")}]`;
const register = (actor: Actor, token: string, path = "/api/mobile", headers = { origin }) =>
  actor.request.put(`${path}/notifications/push/device`, {
    headers,
    data: { provider: "expo", token, platform: "ios" },
  });
const unregister = (actor: Actor, token: string) =>
  actor.request.delete("/api/mobile/notifications/push/device", {
    headers: { origin },
    data: { provider: "expo", token },
  });

async function body(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

test("the native app registers its push token only for a signed-in account from a trusted origin", async ({
  actors: { member },
  request,
}) => {
  const token = deviceToken();
  try {
    const registered = await register(member, token);
    expect(registered.status()).toBe(200);
    expect(await registered.json()).toEqual({ success: true, data: null });
    // The desktop and web clients reach the same route under /api/v1.
    expect((await register(member, token, "/api/v1")).status()).toBe(200);

    const anonymous = await request.put("/api/mobile/notifications/push/device", {
      headers: { origin },
      data: { provider: "expo", token: deviceToken(), platform: "ios" },
    });
    expect(anonymous.status()).toBe(401);
    expect(
      (
        await register(member, deviceToken(), "/api/mobile", {
          origin: "https://untrusted.example",
        })
      ).status(),
    ).toBe(403);
    expect((await register(member, "https://169.254.169.254/latest")).status()).toBe(400);
  } finally {
    expect((await unregister(member, token)).status()).toBe(200);
  }
});

test("a direct message reaches the recipient's phone through the Expo Push Service", async ({
  actors,
  workspace,
}) => {
  const received: { to: string; title: string; data: NativePushData; badge?: number }[] = [];
  const server = createServer(async (request, response) => {
    const payload = await body(request);
    response.setHeader("content-type", "application/json");
    if (request.url === "/push/send") {
      const messages = Array.isArray(payload) ? payload : [payload];
      received.push(...messages);
      response.end(
        JSON.stringify({ data: messages.map(() => ({ status: "ok", id: randomUUID() })) }),
      );
    } else response.end(JSON.stringify({ data: {} }));
  });
  await new Promise<void>((resolve) => server.listen(fakeExpoPort, resolve));
  const [owner, member] = await workspace(actors.owner, actors.member);
  const token = deviceToken();
  try {
    expect((await register(member, token)).status()).toBe(200);
    const conversation = await owner.request.post("/api/v1/messaging/conversations", {
      headers: { origin },
      data: { organizationId: owner.organizationId, kind: "dm", emails: [member.email] },
    });
    expect(conversation.ok()).toBe(true);
    const { id: conversationId } = (await conversation.json()).data;
    const sent = await owner.request.post("/api/v1/messaging/messages", {
      headers: { origin },
      data: { organizationId: owner.organizationId, conversationId, body: "Ready to ship" },
    });
    expect(sent.ok()).toBe(true);

    await expect.poll(() => received.filter((message) => message.to === token)).toHaveLength(1);
    const [push] = received.filter((message) => message.to === token);
    expect(push).toMatchObject({
      data: { tag: `conversation:${conversationId}` },
      priority: "normal",
    });
    expect(push!.data.url).toContain(`conversationId=${conversationId}`);
    const attention = await member.request.get("/api/mobile/attention");
    expect(push!.badge).toBe((await attention.json()).data.count);
  } finally {
    await unregister(member, token);
    await new Promise((resolve) => server.close(resolve));
  }
});
