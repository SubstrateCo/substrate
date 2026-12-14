import { provisionVerifiedAccount } from "../test-support/auth";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { Mailpit } from "../test-support/mailpit";
import { provisionWorkspaceSession } from "../test-support/organizations";
import { expect } from "@playwright/test";
import { z } from "zod";

test("recent channels span the signed-in account's workspaces without switching its active workspace", async ({
  request,
}) => {
  const suffix = crypto.randomUUID();
  await provisionVerifiedAccount({ request }, new Mailpit(request), {
    name: "Recent channel recipient",
    email: `recent-${suffix}@example.test`,
    password: `Recent-${suffix}!`,
  });
  const destinations = [];
  for (const name of ["First", "Second"]) {
    const workspace = await provisionWorkspaceSession(
      request,
      name,
      `${name.toLowerCase()}-${suffix}`,
    );
    const created = await request.post("/api/v1/messaging/conversations", {
      headers: { origin: appOrigin },
      data: {
        organizationId: workspace.id,
        kind: "channel",
        name: `${name} channel`,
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
    const sent = await request.post("/api/v1/messaging/messages", {
      headers: { origin: appOrigin },
      data: { organizationId: workspace.id, conversationId: channel.id, body: "Recently sent" },
    });
    expect(sent.ok()).toBe(true);
    destinations.unshift({
      organizationId: workspace.id,
      organizationName: name,
      conversationId: channel.id,
      name: `${name} channel`,
    });
  }
  const response = await request.get("/api/v1/messaging/recent-channels");
  expect(response.ok()).toBe(true);
  expect(await response.json()).toMatchObject({ success: true, data: destinations });
  const session = await (await request.get("/api/auth/get-session")).json();
  expect(session.session.activeOrganizationId).toBe(destinations[0]!.organizationId);
  await request.clearCookies();
  expect((await request.get("/api/v1/messaging/recent-channels")).status()).toBe(401);
});
