import { isolateContext, test, visit } from "../test-support/fixtures";
import { meetingChannel, openMeetingWindow, realMediaBrowserArgs } from "./test-support";
import { expect } from "@playwright/test";

test.use({
  channel: "chromium",
  launchOptions: { args: realMediaBrowserArgs },
});

test("an incoming notice opens a preview without joining, and Join publishes audio without camera video", async ({
  actors,
  client,
}) => {
  const channel = await meetingChannel(actors.sender, [actors.member], "Join defaults");
  const caller = await client(actors.sender);
  const recipient = await client(actors.member);
  for (const user of [caller, recipient]) {
    isolateContext(user.page);
    await user.page.context().grantPermissions(["camera", "microphone"]);
    await visit(user, channel.id);
  }
  const callerMeeting = await openMeetingWindow(
    caller.page,
    caller.page.getByRole("button", { name: "Start video call", exact: true }),
  );
  const incoming = recipient.page.waitForEvent("popup");
  await callerMeeting.getByRole("button", { name: "Join meeting", exact: true }).click();
  const meeting = await incoming;
  const join = meeting.getByRole("button", { name: "Join meeting", exact: true });
  await expect(join).toBeEnabled();
  // These are the published source flags, not only the initial control labels.
  const sources = meeting.waitForRequest((request) => {
    if (
      !new URL(request.url()).pathname.endsWith("/meetings/heartbeat") ||
      request.method() !== "POST"
    )
      return false;
    const body = request.postDataJSON();
    return body.sources?.microphone === true && body.sources?.camera === false;
  });
  await join.click();
  await sources;
  await expect(
    meeting.getByRole("region", { name: "Meeting in Join defaults", exact: true }),
  ).toBeVisible();
  await meeting.getByRole("button", { name: "Leave", exact: true }).click();
  await callerMeeting.getByRole("button", { name: "Leave", exact: true }).click();
});

test("workspace management cannot bypass an open meeting's organization switch guard", async ({
  actors,
  client,
}) => {
  test.setTimeout(30_000);
  const actor = actors.sender;
  const response = await actor.request.post("/api/auth/organization/create", {
    data: {
      name: "Other meeting workspace",
      slug: `meeting-switch-${crypto.randomUUID()}`,
      keepCurrentActiveOrganization: true,
    },
  });
  expect(response.ok()).toBe(true);
  const channel = await meetingChannel(actor, [], "Workspace switch guard");
  const user = await client(actor);
  isolateContext(user.page);
  await user.page.context().grantPermissions(["microphone"]);
  let switches = 0;
  user.page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/auth/organization/set-active") switches++;
  });
  try {
    await visit(user, channel.id);
    const meeting = await openMeetingWindow(
      user.page,
      user.page.getByRole("button", { name: "Start video call", exact: true }),
    );
    await meeting.getByRole("button", { name: "Join meeting", exact: true }).click();
    await expect(
      meeting.getByRole("region", { name: "Meeting in Workspace switch guard", exact: true }),
    ).toBeVisible();
    await user.page.getByRole("button", { name: /^Switch workspace, current:/ }).click();
    await expect(
      user.page.getByRole("menuitem", { name: "Other meeting workspace", exact: true }),
    ).toBeDisabled();
    await user.page.getByRole("menuitem", { name: "Manage workspaces", exact: true }).click();
    const target = user.page.getByRole("button", { name: "Other meeting workspace", exact: true });
    await expect(target).toBeDisabled();
    await expect(
      user.page.getByText("Leave or close your meeting before switching workspaces.", {
        exact: true,
      }),
    ).toBeVisible();
    expect(switches, "No organization switch request is sent while the meeting is open").toBe(0);
    await Promise.all([
      meeting.waitForEvent("close"),
      meeting.getByRole("button", { name: "Leave", exact: true }).click(),
    ]);
    const switched = user.page.waitForResponse(
      (result) =>
        new URL(result.url()).pathname === "/api/auth/organization/set-active" && result.ok(),
    );
    await expect(target).toBeEnabled();
    await target.click();
    await switched;
    await expect(
      user.page.getByRole("button", {
        name: "Switch workspace, current: Other meeting workspace",
        exact: true,
      }),
    ).toBeVisible();
    expect(switches).toBe(1);
  } finally {
    await actor.request.post("/api/auth/organization/set-active", {
      data: { organizationId: actor.organizationId },
    });
  }
});
