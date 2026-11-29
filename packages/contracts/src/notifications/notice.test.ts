import { alertText, noticeURL, type NoticeRow } from "./notice.ts";
import { expect, test } from "bun:test";

const row: NoticeRow = {
  kind: "message",
  messageId: "m",
  conversationId: "c",
  entityId: null,
  projectEntityId: null,
  title: "New message",
  actorName: "Maya",
  excerpt: "Ready to ship",
  sourceName: "Launch",
};

test("clicked alerts open the message, the task, or the feed in their workspace", () => {
  const base = "substrate://app/";
  const organizationId = "org";
  expect(
    noticeURL({ kind: "message", organizationId, conversationId: "c", messageId: "m" }, base),
  ).toBe("substrate://app/messages?workspaceId=org&conversationId=c&messageId=m");
  expect(
    noticeURL({ kind: "task", organizationId, projectEntityId: "p", taskEntityId: "t" }, base),
  ).toBe("substrate://app/tasks?workspaceId=org&projectId=p&taskId=t");
  expect(noticeURL({ kind: "feed", organizationId }, base)).toBe(
    "substrate://app/notifications?workspaceId=org",
  );
});

test("hidden previews never show names or message text", () => {
  expect(alertText(row, 1, "hidden")).toEqual({
    title: "New message",
    body: "Open Substrate to see it.",
  });
  expect(alertText(row, 3, "sender")).toEqual({ title: "3 new in Launch", body: "From Maya" });
  expect(alertText(row, 1, "full")).toEqual({
    title: "New message in Launch",
    body: "Maya: Ready to ship",
  });
});
