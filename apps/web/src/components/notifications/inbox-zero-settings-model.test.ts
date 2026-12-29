import type { InboxSource } from "@substrate/contracts/inbox-zero";

import { addInboxSource, inboxSourceErrors, moveInboxSource } from "./inbox-zero-settings-model";
import { expect, test } from "bun:test";

const tasks: InboxSource = {
  id: "first",
  kind: "tasks",
  name: "My tasks",
  projectId: null,
  enabled: true,
};
const channel: InboxSource = {
  id: "second",
  kind: "channel",
  name: "Support",
  conversationId: "support",
  enabled: false,
};

test("a new project gets its own tasks before the all-projects source matches them", () => {
  const project = { ...tasks, projectId: "launch", id: "third" };
  expect(addInboxSource([channel, tasks], project)).toEqual([channel, project, tasks]);
  expect(addInboxSource([tasks], channel)).toEqual([tasks, channel]);
});

test("reordering changes only source order and handles list boundaries", () => {
  const sources = [tasks, channel];
  expect(moveInboxSource(sources, channel.id, -1)).toEqual([channel, tasks]);
  expect(moveInboxSource(sources, tasks.id, 1)).toEqual([channel, tasks]);
  expect(moveInboxSource(sources, tasks.id, -1)).toEqual([tasks, channel]);
  expect(moveInboxSource(sources, channel.id, 1)).toEqual([tasks, channel]);
  expect(sources).toEqual([tasks, channel]);
});

test("duplicate scopes include disabled sources but permit edits to the same source", () => {
  expect(inboxSourceErrors({ ...channel, id: "new" }, [channel]).scope).toBeDefined();
  expect(inboxSourceErrors({ ...tasks, id: "new" }, [tasks]).scope).toBeDefined();
  expect(inboxSourceErrors(channel, [channel]).scope).toBeUndefined();
  expect(
    inboxSourceErrors({ ...tasks, projectId: "project", id: "new" }, [tasks]).scope,
  ).toBeUndefined();
});
