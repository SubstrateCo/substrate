import type { ContextEntityType } from "@substrate/contracts/context/input";

import {
  assistantLink,
  calendarLink,
  contactLink,
  interactionLink,
  interfaceLink,
  messageLink,
  recordLink,
  tableLink,
  taskLink,
  workLink,
} from "./record-links";
import { expect, test } from "bun:test";

test("temporary records open the exact record over the current app and preserve its state", () => {
  const kinds: ContextEntityType[] = [
    "task",
    "company",
    "contact",
    "deal",
    "contact_interaction",
    "calendar_event",
    "table_row",
  ];
  for (const entityType of kinds) {
    const link = recordLink("team", { entityType, entityId: "record", location: "parent" });
    expect(link.to).toBe(".");
    // oxlint-disable-next-line deslop/no-runtime-typeof -- Narrow the router's search union so the test can verify our state-preserving reducer.
    if (typeof link.search !== "function") throw new Error("Expected an overlay search reducer");
    expect(
      link.search({
        workspaceId: "team",
        projectId: "project",
        taskId: "underlying-task",
        contactId: "old-contact",
        interactionId: "old-interaction",
      }),
    ).toMatchObject({
      workspaceId: "team",
      projectId: "project",
      taskId: "underlying-task",
      record: "record",
      contactId: undefined,
      interactionId: undefined,
    });
  }
});

test("containers still open their own app", () => {
  expect(recordLink("team", { entityType: "project", entityId: "project" })).toEqual(
    workLink("team", "project"),
  );
  expect(recordLink("team", { entityType: "table", entityId: "table" })).toEqual(
    tableLink("team", "table"),
  );
  expect(recordLink("team", { entityType: "interface", entityId: "ui" })).toEqual(
    interfaceLink("team", "ui"),
  );
});

test("app deep links preserve their original workspace and exact targets", () => {
  expect(workLink("team", "project", "task")).toEqual({
    to: "/tasks",
    search: { workspaceId: "team", projectId: "project", taskId: "task" },
  });
  expect(taskLink("team", "task").search).toEqual({ workspaceId: "team", taskId: "task" });
  expect(contactLink("team", "maya").search).toMatchObject({
    workspaceId: "team",
    recordId: "maya",
  });
  expect(interactionLink("team", "call").search).toEqual({ workspaceId: "team", recordId: "call" });
  expect(calendarLink("team", "meeting", "2026-09-28").search).toEqual({
    workspaceId: "team",
    eventId: "meeting",
    date: "2026-09-28",
  });
  expect(tableLink("team", "table", "row").search).toEqual({
    workspaceId: "team",
    tableId: "table",
    rowId: "row",
  });
  expect(messageLink("team", "conversation", "reply")).toEqual({
    to: "/messages",
    search: { workspaceId: "team", conversationId: "conversation", messageId: "reply" },
  });
});

test("a conversation opened from a CRM record keeps that source", () => {
  expect(
    messageLink("team", "conversation", undefined, { type: "deal", entityId: "renewal" }).search,
  ).toMatchObject({ conversationId: "conversation", sourceType: "deal", sourceId: "renewal" });
});

test("external assistant navigation stays in its workspace and replaces the previous view", () => {
  expect(assistantLink("team", "assistant")).toEqual({
    to: "/agents",
    search: { workspaceId: "team", assistantId: "assistant" },
  });
  expect(assistantLink("team", "assistant", { settings: "appearance" }).search).toEqual({
    workspaceId: "team",
    assistantId: "assistant",
    settings: "appearance",
  });
  expect(
    assistantLink("team", "assistant", { view: "messages", messageId: "reply" }).search,
  ).toEqual({
    workspaceId: "team",
    assistantId: "assistant",
    view: "messages",
    messageId: "reply",
  });
  expect(
    assistantLink("team", "assistant", { view: "subscriptions", subscriptionId: "event" }).search,
  ).toEqual({
    workspaceId: "team",
    assistantId: "assistant",
    view: "subscriptions",
    subscriptionId: "event",
  });
});
