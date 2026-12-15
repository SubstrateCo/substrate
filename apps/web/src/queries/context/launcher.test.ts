import { launcherItems } from "./launcher";
import { expect, test } from "bun:test";

const conversations = [
  {
    id: "joined",
    name: "Team",
    kind: "channel" as const,
    private: true,
    joined: true,
    subject: null,
  },
  {
    id: "unjoined",
    name: "Other",
    kind: "channel" as const,
    private: false,
    joined: false,
    subject: null,
  },
];
const projects = [{ entityId: "project", name: "Release" }];

test("the launcher suggests joined conversations and loaded projects, not message content", () => {
  expect(launcherItems(conversations, projects, "all")).toEqual([
    {
      id: "joined",
      kind: "conversation",
      title: "Team",
      conversationId: "joined",
      conversationKind: "channel",
      private: true,
    },
    { id: "project", kind: "project", title: "Release" },
  ]);
});

test("suggestions respect the selected scope and do not replace channel discovery", () => {
  expect(launcherItems(conversations, projects, "message").map((item) => item.id)).toEqual([
    "joined",
  ]);
  expect(launcherItems(conversations, projects, "project").map((item) => item.id)).toEqual([
    "project",
  ]);
  expect(launcherItems(conversations, projects, "task").map((item) => item.id)).toEqual([
    "project",
  ]);
  expect(launcherItems(conversations, projects, "channel")).toEqual([]);
  expect(launcherItems([], [], "all")).toEqual([]);
});

test("the launcher bounds each suggestion group rather than rendering entire cached lists", () => {
  const many = Array.from({ length: 100 }, (_, index) => ({
    entityId: `project-${index}`,
    name: `Project ${index}`,
  }));
  expect(launcherItems([], many, "all")).toHaveLength(10);
});
