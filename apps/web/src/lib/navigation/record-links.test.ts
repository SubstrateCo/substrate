import {
  calendarLink,
  contactLink,
  interactionLink,
  linkedWorkLink,
  messageLink,
  workLink,
} from "./record-links";
import { expect, test } from "bun:test";
test("linked work opens a task in its project and a project by itself", () => {
  const project = { projectEntityId: "project", entityId: "project" };
  expect(linkedWorkLink("team", { ...project, entityType: "task", entityId: "task" })).toEqual(
    workLink("team", "project", "task"),
  );
  expect(linkedWorkLink("team", { ...project, entityType: "project" })).toEqual(
    workLink("team", "project"),
  );
});
test("links preserve workspace and exact task or message targets", () => {
  expect(workLink("team", "project", "task")).toEqual({
    to: "/tasks",
    search: { workspaceId: "team", projectId: "project", taskId: "task" },
  });
  expect(messageLink("team", "conversation", "reply")).toEqual({
    to: "/messages",
    search: { workspaceId: "team", conversationId: "conversation", messageId: "reply" },
  });
});
test("a conversation opened from a CRM record keeps that record", () => {
  expect(
    messageLink("team", "conversation", undefined, { type: "deal", entityId: "renewal" }).search,
  ).toMatchObject({ conversationId: "conversation", sourceType: "deal", sourceId: "renewal" });
});
test("a linked person, or an interaction with its person, opens the contact", () => {
  const none = { projectEntityId: null };
  expect(linkedWorkLink("team", { ...none, entityType: "contact", entityId: "maya" })).toEqual(
    contactLink("team", "maya"),
  );
  const call = { ...none, entityType: "contact_interaction" as const, entityId: "call" };
  expect(linkedWorkLink("team", { ...call, contactEntityId: "maya" })).toEqual(
    contactLink("team", "maya"),
  );
  expect(linkedWorkLink("team", call)).toEqual(interactionLink("team", "call"));
});
test("a linked meeting opens in the calendar, on its day when known", () => {
  const meeting = { projectEntityId: null, entityType: "calendar_event" as const, entityId: "m" };
  expect(linkedWorkLink("team", { ...meeting, date: "2026-09-28" })).toEqual(
    calendarLink("team", "m", "2026-09-28"),
  );
  expect(linkedWorkLink("team", meeting)).toEqual({
    to: "/calendar",
    search: { workspaceId: "team", eventId: "m", date: undefined },
  });
});
