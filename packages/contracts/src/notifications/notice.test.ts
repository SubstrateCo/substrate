import { alertText, noticeTarget, noticeURL, type NoticeRow } from "./notice.ts";
import { expect, test } from "bun:test";

const row: NoticeRow = {
  kind: "message",
  messageId: "m",
  conversationId: "c",
  entityId: null,
  entityType: null,
  location: null,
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
  ).toBe("substrate://app/messages?workspaceId=org&conversationId=c&messageId=m&messageView=auto");
  expect(
    noticeURL(
      { kind: "record", organizationId, entityType: "task", location: "p", entityId: "t" },
      base,
    ),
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

test("company alerts open the core companies section without CRM", () => {
  expect(
    noticeURL(
      {
        kind: "record",
        organizationId: "org",
        entityType: "company",
        entityId: "c",
        location: null,
      },
      "substrate://app/",
    ),
  ).toBe("substrate://app/contacts?workspaceId=org&section=companies&recordId=c");
});

test("an assignment alert carries a generic record target and registry label", () => {
  const assignment: NoticeRow = {
    ...row,
    kind: "assignment",
    entityId: "deal",
    entityType: "deal",
    location: null,
    conversationId: null,
    messageId: null,
    title: "Renewal",
  };
  expect(noticeTarget(assignment, "org")).toEqual({
    kind: "record",
    organizationId: "org",
    entityType: "deal",
    entityId: "deal",
    location: null,
  });
  expect(alertText(assignment, 1, "full").title).toBe("Deal assigned: Renewal");
  expect(alertText(assignment, 1, "hidden").title).toBe("Record assigned to you");
  expect(noticeURL(noticeTarget(assignment, "org")!, "substrate://app/")).toBe(
    "substrate://app/crm?workspaceId=org&section=deals&recordId=deal",
  );
});
