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

test("Agents slides between list and detail without replaying the transition inside a pane", () => {
  const agents = location("/agents");
  const agent = location("/agents", { agentId: "one" });
  const review = location("/agents", { section: "needs-you" });
  expect(mobileNavigationTypes(agents, agent)).toEqual(["mobile-forward"]);
  expect(mobileNavigationTypes(review, agents)).toEqual(["mobile-back"]);
  expect(mobileNavigationTypes(agent, location("/agents", { agentId: "one", tab: "work" }))).toBe(
    false,
  );
  expect(mobileNavigationTypes(review, location("/agents", { attentionId: "item" }))).toBe(false);
});

test("assistant details slide forward and back without replaying inside the detail pane", () => {
  const agents = location("/agents");
  const assistant = location("/agents", { assistantId: "assistant" });
  expect(mobileNavigationTypes(agents, assistant)).toEqual(["mobile-forward"]);
  expect(mobileNavigationTypes(assistant, agents)).toEqual(["mobile-back"]);
  expect(
    mobileNavigationTypes(assistant, {
      ...assistant,
      search: { ...assistant.search, messageId: "message" },
    }),
  ).toBe(false);
  expect(mobileNavigationTypes(location("/agents", { agentId: "agent" }), assistant)).toBe(false);
  expect(mobileNavigationTypes(assistant, location("/agents", { section: "needs-you" }))).toBe(
    false,
  );
  expect(
    mobileNavigationTypes(assistant, {
      ...assistant,
      search: { ...assistant.search, workspaceId: "other" },
    }),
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
