import { mobileRouteFromUrl } from "./record-links";
import { describe, expect, test } from "bun:test";

const web = "https://app.example";

describe("incoming record links", () => {
  test("a task link pushes the task in its project onto the Tasks stack", () => {
    expect(mobileRouteFromUrl("/tasks?workspaceId=org-1&projectId=project-1&taskId=task-1")).toBe(
      "/tasks/record/task/task-1?workspaceId=org-1&projectId=project-1",
    );
    expect(mobileRouteFromUrl("/tasks?workspaceId=org-1&projectId=project-1")).toBe(
      "/tasks/record/project/project-1?workspaceId=org-1",
    );
  });

  test("Google's return to the app opens Calendar settings with the outcome, nothing else", () => {
    expect(mobileRouteFromUrl("substrate-mobile://calendar?section=settings&link=connected")).toBe(
      "/calendar/settings?link=connected",
    );
    expect(mobileRouteFromUrl("substrate-mobile://calendar?section=settings&link=failed")).toBe(
      "/calendar/settings?link=failed",
    );
    // A web page or another outcome is not the return, and still needs its workspace.
    expect(mobileRouteFromUrl(`${web}/calendar?section=settings&link=connected`, web)).toBeNull();
    expect(mobileRouteFromUrl("substrate-mobile://calendar?section=settings&link=x")).toBeNull();
  });

  test("a message link opens its conversation at the message", () => {
    expect(
      mobileRouteFromUrl("substrate-mobile://messages?workspaceId=o&conversationId=c&messageId=m"),
    ).toBe("/messages/c?workspaceId=o&messageId=m");
    expect(mobileRouteFromUrl("/messages?workspaceId=o")).toBe("/messages?workspaceId=o");
  });

  test("a Contacts company link opens a company, not a person", () => {
    expect(
      mobileRouteFromUrl(`${web}/contacts?workspaceId=o&section=companies&recordId=c`, web),
    ).toBe("/contacts/record/company/c?workspaceId=o");
    expect(mobileRouteFromUrl("/contacts?workspaceId=o&section=people&recordId=p")).toBe(
      "/contacts/record/contact/p?workspaceId=o",
    );
    expect(mobileRouteFromUrl("/contacts?workspaceId=o&section=companies")).toBe(
      "/contacts?workspaceId=o&section=companies",
    );
  });

  test("an old CRM company link opens the company in Contacts", () => {
    expect(mobileRouteFromUrl("/crm?workspaceId=o&section=companies&recordId=c")).toBe(
      "/contacts/record/company/c?workspaceId=o",
    );
    expect(mobileRouteFromUrl("/crm?workspaceId=o&section=deals&recordId=d")).toBe(
      "/crm/record/deal/d?workspaceId=o",
    );
    expect(mobileRouteFromUrl("/crm?workspaceId=o&section=settings")).toBe(
      "/crm?workspaceId=o&section=settings",
    );
  });

  test("a web record overlay opens the record over the app that the link names", () => {
    expect(mobileRouteFromUrl("/files?workspaceId=o&record=file-1")).toBe(
      "/files/record/any/file-1?workspaceId=o",
    );
    expect(mobileRouteFromUrl("/messages?workspaceId=o&contactId=p")).toBe(
      "/messages/record/contact/p?workspaceId=o",
    );
    expect(mobileRouteFromUrl("/calendar?workspaceId=o&interactionId=i")).toBe(
      "/calendar/record/interaction/i?workspaceId=o",
    );
  });

  test("interaction sections and profiles open their mobile views", () => {
    expect(mobileRouteFromUrl("/interactions?workspaceId=o&section=dashboard")).toBe(
      "/interactions?workspaceId=o&section=dashboard",
    );
    expect(mobileRouteFromUrl("/interactions?workspaceId=o&section=timeline")).toBe(
      "/interactions?workspaceId=o&section=timeline",
    );
    expect(mobileRouteFromUrl("/interactions?workspaceId=o&section=person&profileId=p")).toBe(
      "/interactions/profile/person/p?workspaceId=o",
    );
    expect(mobileRouteFromUrl("/interactions?workspaceId=o&section=company&profileId=c")).toBe(
      "/interactions/profile/company/c?workspaceId=o",
    );
  });

  test("apps without a record screen open with their ids", () => {
    expect(mobileRouteFromUrl("/notifications?workspaceId=o")).toBe("/inbox?workspaceId=o");
    expect(mobileRouteFromUrl("/agents?workspaceId=o&agentId=a&section=needs-you")).toBe(
      "/agents?workspaceId=o&agentId=a&section=needs-you",
    );
    expect(mobileRouteFromUrl("/calendar?workspaceId=o&eventId=e")).toBe(
      "/calendar?workspaceId=o&eventId=e",
    );
    expect(mobileRouteFromUrl("/tables?workspaceId=o&tableId=t&rowId=r")).toBe(
      "/tables?workspaceId=o&tableId=t&rowId=r",
    );
    expect(mobileRouteFromUrl("/interfaces?workspaceId=o&interfaceId=i")).toBe(
      "/interfaces?workspaceId=o&interfaceId=i",
    );
    expect(mobileRouteFromUrl("/files?workspaceId=o&folderId=f")).toBe(
      "/files?workspaceId=o&folderId=f",
    );
  });

  test("settings and sharing invitations open without a workspace link", () => {
    expect(mobileRouteFromUrl(`${web}/settings/organization/apps`, web)).toBe(
      "/settings/organization/apps",
    );
    expect(mobileRouteFromUrl("/settings")).toBe("/settings/user");
    expect(mobileRouteFromUrl("/settings/user/notifications")).toBe("/settings/user/notifications");
    expect(mobileRouteFromUrl("/settings/organization/unknown")).toBeNull();
    expect(mobileRouteFromUrl("/accept-sharing/invite-1")).toBe("/accept-sharing/invite-1");
  });

  test("rejects untrusted origins, missing scope, and unknown pages", () => {
    expect(mobileRouteFromUrl("https://other.example/tasks?workspaceId=o")).toBeNull();
    expect(mobileRouteFromUrl("https://other.example/tasks?workspaceId=o", web)).toBeNull();
    expect(mobileRouteFromUrl("/contacts?recordId=c")).toBeNull();
    expect(mobileRouteFromUrl("/meeting?workspaceId=o")).toBeNull();
    expect(mobileRouteFromUrl("//other.example/tasks?workspaceId=o")).toBeNull();
    expect(mobileRouteFromUrl("/tasks?workspaceId=o&taskId=a%2Fb")).toBe("/tasks?workspaceId=o");
  });
});
