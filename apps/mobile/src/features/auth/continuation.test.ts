import { authDestination } from "./navigation";
import { expect, test } from "bun:test";

test("login retains an organization-aware message destination", () => {
  expect(authDestination("/messages/channel-1?workspaceId=org-1&messageId=reply-1")).toBe(
    "/messages/channel-1?workspaceId=org-1&messageId=reply-1",
  );
  expect(authDestination("/tasks/record/task/t?workspaceId=org-1&projectId=p")).toBe(
    "/tasks/record/task/t?workspaceId=org-1&projectId=p",
  );
});

test("login resumes app starts and settings without a workspace", () => {
  expect(authDestination("/crm?section=deals")).toBe("/crm?section=deals");
  expect(authDestination("/settings/user/notifications")).toBe("/settings/user/notifications");
});

test("login cannot resume an unscoped private record or an external redirect", () => {
  expect(authDestination("/messages/channel-1")).toBeUndefined();
  expect(authDestination("/contacts/record/company/c")).toBeUndefined();
  expect(authDestination("/agents?agentId=a")).toBeUndefined();
  expect(authDestination("/tasks/record/desktop/x?workspaceId=org-1")).toBeUndefined();
  expect(authDestination("/crm?workspaceId=org-1&section=desktop")).toBeUndefined();
  expect(authDestination("//other.example/messages?workspaceId=org-1")).toBeUndefined();
});
