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
  expect(alertText(row, "hidden")).toEqual({
    title: "New message",
    body: "",
  });
  expect(alertText(row, "sender")).toEqual({ title: "Maya sent you a message", body: "" });
  expect(alertText(row, "full")).toEqual({
    title: "Maya · Launch",
    body: "Ready to ship",
  });
});

test("source kind distinguishes direct messages, channel mentions and record comments", () => {
  const dm = { ...row, sourceKind: "dm" as const, sourceName: "Maya" };
  expect(alertText(dm, "full").title).toBe("Maya");
  expect(alertText(dm, "hidden").title).toBe("New direct message");
  expect(alertText({ ...row, sourceKind: "channel", kind: "mention" }, "full").title).toBe(
    "Maya mentioned you in #Launch",
  );
  const comment = { ...row, sourceKind: "discussion" as const, kind: "reply" as const };
  expect(alertText(comment, "full").title).toBe("Maya commented on Launch");
  expect(alertText(comment, "sender")).toEqual({ title: "Maya commented", body: "" });
});

test("company alerts open the core companies section", () => {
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

test("table row alerts retain the table location when opening the row", () => {
  expect(
    noticeURL(
      {
        kind: "record",
        organizationId: "org",
        entityType: "table_row",
        entityId: "row",
        location: "table",
      },
      "substrate://app/",
    ),
  ).toBe("substrate://app/tables?workspaceId=org&tableId=table&rowId=row");
});

test("an assignment alert carries a generic record target and registry label", () => {
  const assignment: NoticeRow = {
    ...row,
    kind: "assignment",
    entityId: "task",
    entityType: "task",
    location: "p",
    conversationId: null,
    messageId: null,
    title: "Renewal",
  };
  expect(noticeTarget(assignment, "org")).toEqual({
    kind: "record",
    organizationId: "org",
    entityType: "task",
    entityId: "task",
    location: "p",
  });
  expect(alertText(assignment, "full")).toEqual({
    title: "Maya assigned you a task",
    body: "Renewal",
  });
  expect(alertText(assignment, "sender")).toEqual({ title: "Maya assigned you a task", body: "" });
  expect(alertText(assignment, "hidden")).toEqual({ title: "Task assigned to you", body: "" });
  expect(noticeURL(noticeTarget(assignment, "org")!, "substrate://app/")).toBe(
    "substrate://app/tasks?workspaceId=org&projectId=p&taskId=task",
  );
});
