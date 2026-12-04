import { presenceClientMessage, type PresenceClientMessage } from "@substrate/contracts/presence";

import { conversation, isolateContext, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("browser presence sends coarse transitions, not input events or client heartbeats", async ({
  actors,
  client,
}, testInfo) => {
  const channel = await conversation(actors.sender);
  const viewer = await client(actors.sender);
  isolateContext(viewer.page);
  await viewer.page.clock.install();
  const sent: PresenceClientMessage[] = [];
  viewer.page.on("websocket", (socket) => {
    if (new URL(socket.url()).pathname !== "/api/v1/realtime") return;
    socket.on("framesent", ({ payload }) => {
      sent.push(presenceClientMessage.parse(JSON.parse(payload.toString())));
    });
  });
  await visit(viewer, channel.id);
  const activities = () => sent.filter((frame) => frame.type === "presence.activity");
  await expect.poll(() => activities().length).toBe(1);
  expect(activities()).toEqual([{ type: "presence.activity", activity: "active" }]);

  const editor = viewer.page.getByRole("textbox", { name: /^Message / });
  await editor.click();
  const watchesBeforeInput = sent.filter((frame) => frame.type === "presence.watch").length;
  await editor.pressSequentially("Reading and drafting should not stream presence activity.");
  await viewer.page.clock.fastForward("00:30");
  expect(activities()).toEqual([{ type: "presence.activity", activity: "active" }]);
  expect(sent.filter((frame) => frame.type === "presence.watch")).toHaveLength(watchesBeforeInput);

  await viewer.page.clock.fastForward("10:01");
  await expect.poll(() => activities().map((frame) => frame.activity)).toEqual(["active", "away"]);
  await editor.press("Space");
  await expect
    .poll(() => activities().map((frame) => frame.activity))
    .toEqual(["active", "away", "active"]);
  for (const frame of activities()) expect(Object.keys(frame).sort()).toEqual(["activity", "type"]);
  await testInfo.attach("presence-traffic", {
    contentType: "application/json",
    body: JSON.stringify({
      activityFrames: activities().length,
      activityPayloadBytes: activities().reduce(
        (bytes, frame) => bytes + Buffer.byteLength(JSON.stringify(frame)),
        0,
      ),
      watchFrames: sent.filter((frame) => frame.type === "presence.watch").length,
    }),
  });
});
