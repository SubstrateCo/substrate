import type { MeetingJoinResult } from "@substrate/contracts/meetings";
import type { ServiceResult } from "@substrate/contracts/result";

import { provisionVerifiedAccount } from "../../../server/integration/test-support/auth";
import { Mailpit } from "../../../server/integration/test-support/mailpit";
import { inviteMember, test, visit, type Actor } from "../test-support/fixtures";
import {
  captureMeetingScreen,
  expectMeetingControlsInView,
  meetingChannel,
  reviewThemes,
  setMeetingTheme,
} from "./test-support";
import { expect, type APIRequestContext, type PlaywrightWorkerArgs } from "@playwright/test";

const names = [
  "Riley Chen",
  "Samira Patel",
  "Alexandra Montgomery-Wellington",
  "Jordan Kim",
  "Taylor Brooks",
  "Casey Morgan",
  "Avery Martinez",
  "Quinn Campbell",
  "Charlie Thompson",
  "Jamie Lee",
  "Robin Anderson",
];
const normal = { label: "normal", width: 1440, height: 900 };
const short = { label: "short", width: 1280, height: 640 };
const narrow = { label: "narrow", width: 900, height: 700 };
const gridLayouts = new Map([
  [2, [normal]],
  [3, [normal]],
  [6, [narrow]],
  [9, [short]],
  [12, [normal, short, narrow]],
]);

async function gridMember(
  playwright: PlaywrightWorkerArgs["playwright"],
  owner: Actor,
  name: string,
) {
  const request = await playwright.request.newContext({
    baseURL: process.env.PLAYWRIGHT_API_URL,
    extraHTTPHeaders: { origin: process.env.PLAYWRIGHT_BASE_URL! },
  });
  try {
    const id = crypto.randomUUID();
    const account = { name, email: `meeting-grid-${id}@example.test`, password: `Grid-${id}!` };
    await provisionVerifiedAccount({ request }, new Mailpit(request), account);
    const invitation = await inviteMember(owner, account.email);
    const accepted = await request.post("/api/auth/organization/accept-invitation", {
      data: { invitationId: invitation.id },
    });
    expect(accepted.ok(), await accepted.text()).toBe(true);
    const activated = await request.post("/api/auth/organization/set-active", {
      data: { organizationId: owner.organizationId },
    });
    expect(activated.ok(), await activated.text()).toBe(true);
    return {
      ...account,
      request,
      organizationId: owner.organizationId,
      organizationName: owner.organizationName,
      state: await request.storageState(),
    } satisfies Actor;
  } catch (error) {
    await request.dispose();
    throw error;
  }
}

type GridEndpoint = {
  request: APIRequestContext;
  organizationId: string;
  conversationId: string;
  callId: string;
  participantId: string;
};

for (const theme of reviewThemes("light")) {
  test(`real camera-off participant grids fit representative desktop sizes (${theme})`, async ({
    account,
    client,
    playwright,
  }) => {
    test.setTimeout(240_000);
    const members: Actor[] = [];
    const endpoints: GridEndpoint[] = [];
    let heartbeatFailure: Error | undefined;
    let heartbeat = Promise.resolve();
    let busy = false;
    const timer = setInterval(() => {
      if (busy) return;
      busy = true;
      heartbeat = Promise.all(
        endpoints.map(async ({ request, ...target }) => {
          const response = await request.post("/api/v1/meetings/heartbeat", {
            data: {
              ...target,
              receiveAudio: false,
              receiveVideo: false,
              receiveScreen: false,
              demands: [],
            },
          });
          expect(response.ok(), await response.text()).toBe(true);
        }),
      )
        .then(() => {})
        .catch((error: Error) => {
          heartbeatFailure = error;
        })
        .finally(() => {
          busy = false;
        });
    }, 5_000);
    try {
      // These are real participants with camera/microphone off, not media peers or proof of RTP.
      const provisioned = await Promise.allSettled(
        names.map((name) => gridMember(playwright, account, name)),
      );
      for (const result of provisioned)
        if (result.status === "fulfilled") members.push(result.value);
      const failed = provisioned.find((result) => result.status === "rejected");
      if (failed) throw failed.reason;
      const channel = await meetingChannel(account, members, "Product review");
      const host = await client(account);
      await setMeetingTheme(host.page, theme);
      await visit(host, channel.id);
      await host.page.getByRole("button", { name: "Start call", exact: true }).click();
      await host.page
        .getByRole("button", { name: "Join meeting", exact: true })
        .filter({ hasText: /^Join meeting$/ })
        .click();
      const room = host.page.getByRole("region", {
        name: "Meeting in Product review",
        exact: true,
      });
      await expect(room.getByText("You’re the first one here", { exact: true })).toBeVisible();
      await room.getByRole("button", { name: "Meeting chat", exact: true }).click();
      // Everyone joins at once; the smaller grids are reached by leaving, so one call covers all.
      const joined = await Promise.all(
        members.map(async (member) => {
          const response = await member.request.post("/api/v1/meetings/join", {
            data: { organizationId: member.organizationId, conversationId: channel.id },
          });
          expect(response.ok(), "The real fixture participant joins the meeting").toBe(true);
          const result: ServiceResult<MeetingJoinResult> = await response.json();
          if (!result.success) throw new Error(result.error.message);
          if (!result.data.snapshot.call) throw new Error("The grid meeting ended during setup.");
          return {
            request: member.request,
            organizationId: member.organizationId,
            conversationId: channel.id,
            callId: result.data.snapshot.call.id,
            participantId: result.data.participantId,
          } satisfies GridEndpoint;
        }),
      );
      endpoints.push(...joined);
      const grid = room.locator('[aria-label="Meeting participants"]');
      for (const count of [...gridLayouts.keys()].sort((a, b) => b - a)) {
        // Leave until the call has `count` people, including the host.
        while (endpoints.length + 1 > count) {
          // A heartbeat already in flight may still name this participant; let it finish first.
          await heartbeat;
          const { request, ...target } = endpoints.pop()!;
          const left = await request.post("/api/v1/meetings/leave", { data: target });
          expect(left.ok(), await left.text()).toBe(true);
        }
        await expect(
          room.getByRole("button", { name: `Participants, ${count}`, exact: true }),
        ).toBeVisible({ timeout: 10_000 });
        await expect(room.getByRole("button", { name: /^Focus / })).toHaveCount(count);
        for (const size of gridLayouts.get(count)!) {
          await host.page.setViewportSize(size);
          for (const tile of await room.getByRole("button", { name: /^Focus / }).all())
            await expect(tile).toBeInViewport({ ratio: 1 });
          await expectMeetingControlsInView(room);
          await captureMeetingScreen(host.page, theme, `grid-${count}-${size.label}-camera-off`);
        }
        if (count !== 12) continue;
        expect(
          heartbeatFailure,
          "All real fixture participants stay admitted during captures",
        ).toBeUndefined();
        await host.page.setViewportSize({ width: 1440, height: 900 });
        const people = room.getByRole("button", { name: "Participants, 12", exact: true });
        await people.click();
        await expect
          .poll(
            () =>
              grid.evaluate((element) => {
                const stage = element.parentElement!.getBoundingClientRect();
                return [...element.querySelectorAll("[data-meeting-participant]")].flatMap(
                  (tile) => {
                    const bounds = tile.getBoundingClientRect();
                    const outside =
                      bounds.width <= 0 ||
                      bounds.height <= 0 ||
                      bounds.left < stage.left - 1 ||
                      bounds.right > stage.right + 1 ||
                      bounds.top < stage.top - 1 ||
                      bounds.bottom > stage.bottom + 1;
                    return outside ? [tile.getAttribute("data-meeting-participant")] : [];
                  },
                );
              }),
            { message: "Every participant tile fits the stage after the people panel opens" },
          )
          .toEqual([]);
        await captureMeetingScreen(host.page, theme, "twelve-person-participants");
        // The smaller grids are measured without a side panel, as when they were first reached.
        await people.click();
        await expect(people).toHaveAttribute("aria-pressed", "false");
      }
      expect(
        heartbeatFailure,
        "The remaining real fixture participants stay admitted during captures",
      ).toBeUndefined();
      await host.page.setViewportSize({ width: 1440, height: 900 });
      await room.getByRole("button", { name: "Participants, 2", exact: true }).click();
      await room.getByRole("button", { name: "End meeting for everyone", exact: true }).click();
      await host.page
        .getByRole("dialog")
        .getByRole("button", { name: "End meeting", exact: true })
        .click();
      await expect(host.page.getByText("This meeting has ended", { exact: true })).toBeVisible();
    } finally {
      clearInterval(timer);
      await heartbeat;
      await Promise.all(members.map((member) => member.request.dispose()));
    }
  });
}
