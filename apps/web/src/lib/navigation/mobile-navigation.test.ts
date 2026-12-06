import { mobileNavigationTypes } from "./mobile-navigation";
import { expect, test } from "bun:test";

const location = (
  pathname: string,
  search: Parameters<typeof mobileNavigationTypes>[1]["search"] & {
    tab?: string;
    taskId?: string;
  } = {},
) => ({
  pathname,
  search: { workspaceId: "team", ...search },
});
const list = location("/messages");
const channel = location("/messages", { conversationId: "channel" });
const thread = location("/messages", { conversationId: "channel", messageId: "root" });

test("conversations and threads slide forward and reverse on return", () => {
  expect(mobileNavigationTypes(list, channel)).toEqual(["mobile-forward"]);
  expect(mobileNavigationTypes(channel, thread)).toEqual(["mobile-forward"]);
  expect(mobileNavigationTypes(thread, channel)).toEqual(["mobile-back"]);
  expect(mobileNavigationTypes(channel, list)).toEqual(["mobile-back"]);
});

test("projects slide on selection and return, but not on tab or task changes", () => {
  const projects = location("/tasks/");
  const project = location("/tasks/", { projectId: "project" });
  expect(mobileNavigationTypes(projects, project)).toEqual(["mobile-forward"]);
  expect(mobileNavigationTypes(project, projects)).toEqual(["mobile-back"]);
  expect(
    mobileNavigationTypes(project, location("/tasks/", { projectId: "project", tab: "board" })),
  ).toBe(false);
  expect(
    mobileNavigationTypes(project, location("/tasks/", { projectId: "project", taskId: "task" })),
  ).toBe(false);
});

test("initial loads, workspace switches, other apps and transcripts do not slide", () => {
  expect(mobileNavigationTypes(undefined, channel)).toBe(false);
  expect(mobileNavigationTypes(channel, location("/messages", { workspaceId: "other" }))).toBe(
    false,
  );
  expect(mobileNavigationTypes(channel, location("/tasks/"))).toBe(false);
  expect(
    mobileNavigationTypes(
      channel,
      location("/messages", { conversationId: "channel", turnId: "turn" }),
    ),
  ).toBe(false);
  expect(mobileNavigationTypes(channel, channel)).toBe(false);
});
