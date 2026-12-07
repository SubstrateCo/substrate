import { notificationRoute, pushStatus, type PushEnvironment } from "./push-state";
import { expect, test } from "bun:test";

const ready: PushEnvironment = {
  serverSends: true,
  projectId: "project",
  canReceive: true,
  permission: "granted",
  owned: true,
};

test("push is unsupported, with a reason, until the server, the build and the device can deliver it", () => {
  expect(pushStatus({ ...ready, serverSends: false }).state).toBe("unsupported");
  expect(pushStatus({ ...ready, projectId: null })).toEqual({
    state: "unsupported",
    reason: "Push notifications aren't set up for this app build.",
  });
  expect(pushStatus({ ...ready, canReceive: false }).state).toBe("unsupported");
});

test("a denied permission blocks push, and push is on only when granted and turned on here", () => {
  expect(pushStatus({ ...ready, permission: "denied" }).state).toBe("blocked");
  expect(pushStatus(ready).state).toBe("on");
  expect(pushStatus({ ...ready, owned: false }).state).toBe("off");
  expect(pushStatus({ ...ready, permission: "undetermined" }).state).toBe("off");
});

test("a tapped notification opens its web link's mobile route, and the Inbox when mobile cannot", () => {
  const url = "/messages?workspaceId=org-1&conversationId=c1&messageId=m1";
  expect(notificationRoute({ url, tag: "t", badge: 2 })).toBe(
    "/messages/c1?workspaceId=org-1&messageId=m1",
  );
  expect(notificationRoute({ url: "https://elsewhere.test/messages", tag: "t", badge: 0 })).toBe(
    "/inbox",
  );
  expect(notificationRoute({ tag: "no link" })).toBeNull();
});
