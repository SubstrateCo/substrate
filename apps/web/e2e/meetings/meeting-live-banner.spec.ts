import { meetingDiagnosticPrefix, type MeetingDiagnostic } from "@substrate/contracts/meetings";

import { isolateContext, test, visit } from "../test-support/fixtures";
import { meetingChannel, openMeetingWindow } from "./test-support";
import { expect } from "@playwright/test";

test("live-call diagnostics distinguish a failed banner join from a successful retry", async ({
  actors,
  client,
}) => {
  test.setTimeout(60_000);
  const channel = await meetingChannel(actors.sender, [actors.member]);
  const caller = await client(actors.sender);
  const recipient = await client(actors.member);
  for (const user of [caller, recipient]) isolateContext(user.page);
  const events: MeetingDiagnostic[] = [];
  const observe = (page: typeof recipient.page) =>
    page.on("console", (message) => {
      const text = message.text();
      if (text.startsWith(meetingDiagnosticPrefix))
        events.push(JSON.parse(text.slice(meetingDiagnosticPrefix.length)));
    });
  observe(recipient.page);
  recipient.page.context().on("page", observe);
  await visit(recipient, channel.id);
  await visit(caller, channel.id);
  const host = await openMeetingWindow(
    caller.page,
    caller.page.getByRole("button", { name: "Start video call", exact: true }),
  );
  const opened = recipient.page.waitForEvent("popup");
  await host.getByRole("button", { name: "Join meeting", exact: true }).click();
  const preview = await opened;
  await expect(preview.getByRole("button", { name: "Join meeting", exact: true })).toBeEnabled();
  // Fail only the recipient's first admission request, not the live call or its snapshot.
  await preview.route("**/api/v1/meetings/join", (route) => route.abort("connectionfailed"), {
    times: 1,
  });
  await recipient.page.bringToFront();
  const incoming = recipient.page.getByRole("region", {
    name: "Incoming meeting call",
    exact: true,
  });
  await incoming.getByRole("button", { name: "Answer", exact: true }).click();
  await expect
    .poll(() => events.find((event) => event.event === "join-failed"))
    .toMatchObject({ failure: "network" });
  const failure = events.find((event) => event.event === "join-failed")!;
  expect(events.flatMap((event) => (event.callId === failure.callId ? [event.event] : []))).toEqual(
    expect.arrayContaining([
      "banner-pointer-down",
      "banner-answer-click",
      "answer-ready",
      "answer-sent",
      "answer-received",
      "join-started",
    ]),
  );
  await recipient.page.bringToFront();
  await incoming.getByRole("button", { name: "Answer", exact: true }).click();
  await expect(preview.getByRole("button", { name: "Participants, 2", exact: true })).toBeVisible();
  await expect(incoming).toHaveCount(0);
  expect(events.find((event) => event.event === "join-succeeded")).toMatchObject({
    callId: failure.callId,
  });
  await test.info().attach("meeting-handoff", {
    body: JSON.stringify(events),
    contentType: "application/json",
  });
});
