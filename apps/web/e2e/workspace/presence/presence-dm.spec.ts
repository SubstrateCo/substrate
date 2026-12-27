import { realtimeClientMessage } from "@substrate/contracts/realtime";

import { inviteMember, post, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("more messages from the same DM participant do not watch or read presence again", async ({
  account,
  actors,
  client,
  freshSession,
}) => {
  // Keep the viewer's sidebar free of other DMs that could change the watch count.
  const joined = await freshSession(actors.member);
  const invitation = await inviteMember(account, joined.email);
  const accepted = await joined.request.post("/api/auth/organization/accept-invitation", {
    data: { invitationId: invitation.id },
  });
  expect(accepted.ok()).toBe(true);
  const activated = await joined.request.post("/api/auth/organization/set-active", {
    data: { organizationId: account.organizationId },
  });
  expect(activated.ok()).toBe(true);
  const member = { ...joined, organizationId: account.organizationId };
  const dm = await post<{ id: string }>(account, "messaging/conversations", {
    kind: "dm",
    emails: [member.email],
  });
  const viewer = await client(account);
  const { page } = viewer;
  let watches = 0;
  let presenceReads = 0;
  page.on("websocket", (socket) => {
    if (new URL(socket.url()).pathname !== "/api/v1/realtime") return;
    socket.on("framesent", ({ payload }) => {
      const frame = realtimeClientMessage.parse(JSON.parse(payload.toString()));
      if (frame.type === "presence.watch") watches++;
    });
  });
  page.on("request", (request) => {
    if (
      request.method() === "GET" &&
      new URL(request.url()).pathname.startsWith("/api/v1/presence/")
    )
      presenceReads++;
  });
  await visit(viewer, dm.id);
  const header = page.getByRole("heading").filter({ hasText: member.name });
  await expect(header.getByRole("img", { name: /Active|Away|Offline/ })).toBeVisible();
  expect(watches).toBeGreaterThan(0);
  const watchesBefore = watches;
  const readsBefore = presenceReads;
  const prefix = "More from the same DM participant";
  for (let index = 0; index < 12; index++)
    await post(member, "messaging/messages", {
      conversationId: dm.id,
      body: `${prefix} ${index}`,
    });
  const messages = page.getByRole("log", { name: "Messages", exact: true });
  await expect(messages.getByText(prefix)).toHaveCount(12);
  expect(watches).toBe(watchesBefore);
  expect(presenceReads).toBe(readsBefore);
});
