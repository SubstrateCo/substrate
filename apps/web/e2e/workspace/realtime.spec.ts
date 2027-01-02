import { compatibilityPolicy } from "@substrate/contracts/compatibility";

import {
  conversation,
  expectChange,
  isolateContext,
  post,
  send,
  test,
  visit,
} from "../test-support/fixtures";
import { parallelSteps } from "./viewports";
import { expect, type WebSocketRoute } from "@playwright/test";

// Each step has its own channel and pages, so the steps run side by side.
test("realtime recovers messages after lost hints and disconnects", async ({ actors, client }) => {
  await parallelSteps([
    [
      "a window whose socket stayed live recovers a message with a lost hint once its last full read is an hour old",
      async () => {
        const channel = await conversation(actors.sender, [actors.member.email]);
        const recipient = await client(actors.member);
        // The fake clock applies to the whole browser context, so later tests must not reuse it.
        isolateContext(recipient.page);
        await recipient.page.clock.install();
        let toPage: WebSocketRoute | undefined;
        await recipient.page.routeWebSocket("**/api/v1/realtime?*", (socket) => {
          toPage = socket;
          const server = socket.connectToServer();
          server.onMessage((message) => {
            const event = JSON.parse(message.toString());
            if (event.type !== "change") socket.send(message);
          });
        });
        await visit(recipient, channel.id);
        const readyBefore = recipient.events.filter((event) => event.type === "ready").length;
        const body = `Committed without a delivered hint ${channel.id}`;
        await post(actors.sender, "messaging/messages", { conversationId: channel.id, body });
        await expect(recipient.page.getByText(body, { exact: true })).toHaveCount(0);
        const message = recipient.page.getByText(body, { exact: true });
        // Away for `minutes` with the socket live: the page's clock moves in 20 s steps, each
        // followed by a heartbeat, as the server sends them. A client ends a socket that hears
        // nothing for 50 s; even a heartbeat that lands one step late keeps the gap at 40 s.
        const away = async (minutes: number) => {
          await recipient.page.evaluate(() => window.dispatchEvent(new Event("blur")));
          for (let seconds = 0; seconds < minutes * 60; seconds += 20) {
            await recipient.page.clock.fastForward(20_000);
            toPage!.send(
              JSON.stringify({ version: 1, type: "heartbeat", compatibility: compatibilityPolicy }),
            );
          }
          await recipient.page.evaluate(() => window.dispatchEvent(new Event("focus")));
        };
        // Within an hour of the last full read, a return while the socket stayed live reads
        // nothing: every hint arrived (DECISIONS.md D19), so the lost one is not repaired yet.
        const reads: string[] = [];
        recipient.page.on("request", (request) => {
          const url = new URL(request.url());
          if (request.method() === "GET" && url.pathname === "/api/v1/messaging/messages")
            reads.push(url.search);
        });
        await away(30);
        await recipient.page.clock.runFor(1_000);
        expect(reads, "Returning before the hour must not start a message read").toEqual([]);
        await expect(message).toHaveCount(0);
        // Past an hour since the last full read, the return reads everything and repairs it.
        await away(31);
        await expect(message).toBeVisible();
        expect(reads.length).toBeGreaterThan(0);
        // The socket stayed up the whole time: no reconnect, so no new ready.
        expect(recipient.events.filter((event) => event.type === "ready")).toHaveLength(
          readyBefore,
        );
      },
    ],
    [
      "reconnect resyncs messages missed while the socket was disconnected",
      async () => {
        const channel = await conversation(actors.sender, [actors.member.email]);
        const [sender, recipient] = await Promise.all([
          client(actors.sender),
          client(actors.member),
        ]);
        const initial = `Loaded before disconnect ${channel.id}`;
        await post(actors.sender, "messaging/messages", {
          conversationId: channel.id,
          body: initial,
        });
        let upstream: WebSocketRoute | undefined;
        let downstream: WebSocketRoute | undefined;
        let resume!: () => void;
        const resumed = new Promise<void>((resolve) => {
          resume = resolve;
        });
        let connections = 0;
        let paused = false;
        await recipient.page.routeWebSocket("**/api/v1/realtime?*", async (socket) => {
          connections++;
          if (paused) await resumed;
          downstream = socket;
          upstream = socket.connectToServer();
        });
        await Promise.all([visit(sender, channel.id), visit(recipient, channel.id)]);
        await expect(recipient.page.getByText(initial, { exact: true })).toBeVisible();
        await expect(sender.page.getByText(initial, { exact: true })).toBeVisible();
        const readyBefore = recipient.events.filter((event) => event.type === "ready").length;
        const connectionsBefore = connections;
        paused = true;
        await Promise.all([
          downstream!.close({ code: 1012, reason: "E2E connection interruption" }),
          upstream!.close({ code: 1012, reason: "E2E connection interruption" }),
        ]);
        await expect(
          recipient.page.getByText(/Live updates disconnected|Reconnecting to live updates/),
        ).toBeVisible();
        const missed = `Missed while disconnected ${channel.id}`;
        await post(actors.sender, "messaging/messages", {
          conversationId: channel.id,
          body: missed,
        });
        await expect.poll(() => connections).toBeGreaterThan(connectionsBefore);
        await expect(recipient.page.getByText(missed, { exact: true })).toHaveCount(0);
        paused = false;
        resume();
        await expect
          .poll(() => recipient.events.filter((event) => event.type === "ready").length)
          .toBeGreaterThan(readyBefore);
        await expect(recipient.page.getByText(missed, { exact: true })).toBeVisible();
        const since = recipient.events.length;
        const live = `Live after reconnect ${channel.id}`;
        await send(sender.page, live);
        await expect(recipient.page.getByText(live, { exact: true })).toBeVisible();
        await expectChange(recipient, since, "messaging", channel.id);
      },
    ],
  ]);
});

test("mobile connection changes keep the header, draft and navigation still", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender, [actors.member.email]);
  const recipient = await client(actors.member);
  isolateContext(recipient.page);
  const page = recipient.page;
  await page.setViewportSize({ width: 390, height: 844 });
  await visit(recipient, channel.id);
  const editor = page.getByRole("textbox", { name: /^Message / });
  await editor.fill("Keep this draft while reconnecting");
  const header = page.locator('[data-slot="page-header"]:visible');
  const navigation = page.getByRole("navigation", { name: "Apps", exact: true });
  const positions = async () =>
    Promise.all([header.boundingBox(), editor.boundingBox(), navigation.boundingBox()]);
  const connected = await positions();
  await page.clock.install();
  await page.context().setOffline(true);
  const status = page.getByRole("button", { name: "Offline · Updates paused", exact: true });
  await page.clock.runFor(1_900);
  await expect(status).toHaveCount(0);
  await page.clock.runFor(200);
  await expect(status).toBeVisible();
  expect(await positions()).toEqual(connected);
  await expect(editor).toHaveText("Keep this draft while reconnecting");
  await status.click();
  await expect(
    page.getByText("Live updates will resume automatically when the connection returns."),
  ).toBeVisible();
  await page.context().setOffline(false);
  await page.clock.resume();
  await expect(status).toHaveCount(0);
  expect(await positions()).toEqual(connected);
  await expect(editor).toHaveText("Keep this draft while reconnecting");
});
