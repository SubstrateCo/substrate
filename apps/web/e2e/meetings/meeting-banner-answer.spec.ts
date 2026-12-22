import { isolateContext, test, visit } from "../test-support/fixtures";
import { meetingChannel, openMeetingWindow } from "./test-support";
import { expect } from "@playwright/test";

test("one banner answer survives a meeting preview that is still loading", async ({
  actors,
  client,
}) => {
  test.setTimeout(60_000);
  const channel = await meetingChannel(actors.sender, [actors.member]);
  const caller = await client(actors.sender);
  const recipient = await client(actors.member);
  for (const user of [caller, recipient]) isolateContext(user.page);
  await visit(recipient, channel.id);
  await visit(caller, channel.id);

  const loading = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let recipientJoins = 0;
  recipient.page.context().on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/v1/meetings/join" && request.method() === "POST")
      recipientJoins++;
  });
  await recipient.page.context().route("**/api/v1/meetings/snapshot?*", async (route) => {
    if (route.request().frame().page() === recipient.page) {
      await route.continue();
      return;
    }
    loading.resolve();
    await release.promise;
    await route.continue();
  });

  try {
    const host = await openMeetingWindow(
      caller.page,
      caller.page.getByRole("button", { name: "Start video call", exact: true }),
    );
    const opened = recipient.page.waitForEvent("popup");
    await host.getByRole("button", { name: "Join meeting", exact: true }).click();
    const preview = await opened;
    await loading.promise;
    const incoming = recipient.page.getByRole("region", {
      name: "Incoming meeting call",
      exact: true,
    });
    await incoming.getByRole("button", { name: "Answer", exact: true }).click();
    expect(recipientJoins, "Answer must wait for the meeting snapshot").toBe(0);

    release.resolve();
    await expect(
      preview.getByRole("button", { name: "Participants, 2", exact: true }),
    ).toBeVisible();
    await expect(incoming).toHaveCount(0);
    expect(recipientJoins, "One banner click must produce exactly one join").toBe(1);
  } finally {
    release.resolve();
  }
});

for (const waitForPoll of [false, true]) {
  test(`answer reopens an automatic preview closed before it finishes starting (${waitForPoll ? "after" : "before"} closed-window poll)`, async ({
    actors,
    client,
  }) => {
    test.setTimeout(60_000);
    const channel = await meetingChannel(actors.sender, [actors.member]);
    const caller = await client(actors.sender);
    const recipient = await client(actors.member);
    for (const user of [caller, recipient]) isolateContext(user.page);
    await visit(recipient, channel.id);
    await visit(caller, channel.id);
    // Hold the one-second closed-window poll so the click lands before its next tick.
    const clockStart = new Date();
    await recipient.page.clock.install({ time: clockStart });
    const release = Promise.withResolvers<void>();
    const loading = Promise.withResolvers<void>();
    let holdPreview = true;
    await recipient.page.context().route("**/assets/*.js", async (route) => {
      if (holdPreview && route.request().frame().page() !== recipient.page) {
        loading.resolve();
        await release.promise;
      }
      await route.continue();
    });
    try {
      const host = await openMeetingWindow(
        caller.page,
        caller.page.getByRole("button", { name: "Start video call", exact: true }),
      );
      const opened = recipient.page.waitForEvent("popup");
      await host.getByRole("button", { name: "Join meeting", exact: true }).click();
      const preview = await opened;
      await loading.promise;
      await recipient.page.clock.pauseAt(new Date(clockStart.getTime() + 10_000));
      await expect(
        recipient.page.getByRole("button", { name: "Return to call", exact: true }),
      ).toBeVisible();
      await preview.close();
      holdPreview = false;
      release.resolve();
      if (waitForPoll) await recipient.page.clock.runFor(1_000);

      const incoming = recipient.page.getByRole("region", {
        name: "Incoming meeting call",
        exact: true,
      });
      const reopened = recipient.page.waitForEvent("popup", { timeout: 5_000 });
      await incoming.getByRole("button", { name: "Answer", exact: true }).click();
      const answered = await reopened;
      await answered.clock.resume();
      await expect(
        answered.getByRole("button", { name: "Participants, 2", exact: true }),
      ).toBeVisible();
      await expect(incoming).toHaveCount(0);
    } finally {
      release.resolve();
    }
  });
}

test("a new incoming call can be answered with the previous ended meeting window still open", async ({
  actors,
  client,
}) => {
  test.setTimeout(60_000);
  const channel = await meetingChannel(actors.sender, [actors.member]);
  const caller = await client(actors.sender);
  const recipient = await client(actors.member);
  for (const user of [caller, recipient]) isolateContext(user.page);
  await visit(recipient, channel.id);
  await visit(caller, channel.id);
  const host = await openMeetingWindow(
    caller.page,
    caller.page.getByRole("button", { name: "Start video call", exact: true }),
  );
  const opened = recipient.page.waitForEvent("popup");
  await host.getByRole("button", { name: "Join meeting", exact: true }).click();
  const preview = await opened;
  const incoming = recipient.page.getByRole("region", {
    name: "Incoming meeting call",
    exact: true,
  });
  await incoming.getByRole("button", { name: "Answer", exact: true }).click();
  await expect(preview.getByRole("button", { name: "Participants, 2", exact: true })).toBeVisible();
  await expect(incoming).toHaveCount(0);

  await host.getByRole("button", { name: "End meeting for everyone", exact: true }).click();
  await host.getByRole("dialog").getByRole("button", { name: "End meeting", exact: true }).click();
  await expect(preview.getByRole("button", { name: "Close window", exact: true })).toBeVisible();
  await host.getByRole("button", { name: "Close window", exact: true }).click();
  const nextHost = await openMeetingWindow(
    caller.page,
    caller.page.getByRole("button", { name: "Start video call", exact: true }),
  );
  await nextHost.getByRole("button", { name: "Join meeting", exact: true }).click();
  await expect(incoming.getByRole("button", { name: "Answer", exact: true })).toBeEnabled();
  const joined = recipient.page.context().waitForEvent("response", {
    predicate: (response) =>
      new URL(response.url()).pathname === "/api/v1/meetings/join" &&
      response.request().method() === "POST",
    timeout: 5_000,
  });
  await incoming.getByRole("button", { name: "Answer", exact: true }).click();
  expect((await joined).ok(), "The second banner answer must join the new call").toBe(true);
  await expect(incoming).toHaveCount(0);
  await expect(
    nextHost.getByRole("button", { name: "Participants, 2", exact: true }),
  ).toBeVisible();
});
