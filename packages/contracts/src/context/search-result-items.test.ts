import { requiredAppsForEntityType, type AppId } from "../apps/index.ts";
import type { EntityType } from "../records/registry.ts";
import type { ContextSearchKind } from "./input.ts";
import { markJoined, searchResultItems } from "./search-items.ts";
import { expect, test } from "bun:test";

const hits = [
  { id: "task", kind: "task", location: "project" },
  { id: "project", kind: "project" },
  { id: "acme", kind: "company" },
  { id: "renewal", kind: "deal" },
  { id: "maya", kind: "contact" },
  { id: "reply", kind: "message", conversationId: "launch" },
  { id: "general", kind: "channel", conversationId: "general" },
  { id: "orphan", kind: "message" },
  { id: "leads", kind: "table" },
  { id: "lead", kind: "table_row", location: "leads" },
  { id: "review", kind: "calendar_event", location: "work" },
  { id: "board", kind: "interface" },
] satisfies { id: string; kind: ContextSearchKind; location?: string; conversationId?: string }[];
const enabled = (...apps: AppId[]) => ({
  entityEnabled: (type: EntityType) =>
    requiredAppsForEntityType(type).every((app) => apps.includes(app)),
});
const links = {
  record: ({
    entityType,
    entityId,
    location,
  }: {
    entityType: string;
    entityId: string;
    location?: string | null;
  }) => `${entityType}:${entityId}${location ? `@${location}` : ""}`,
  message: (conversationId: string, messageId?: string) =>
    `conversation:${conversationId}${messageId ? `#${messageId}` : ""}`,
};

test("results hide records whose app is off and messages without a conversation", () => {
  const ids = (...apps: AppId[]) =>
    searchResultItems(hits, enabled(...apps), links).map((item) => item.id);
  // Companies and contacts are core, so they stay with every app off.
  expect(ids()).toEqual(["acme", "maya", "reply", "general"]);
  expect(ids("tasks")).toEqual(["task", "project", "acme", "maya", "reply", "general"]);
  expect(ids("tables")).toEqual(["acme", "maya", "reply", "general", "leads", "lead"]);
});

test("a message links to itself in its conversation and a channel to the conversation", () => {
  const items = searchResultItems(hits, enabled(), links);
  expect(items.find((item) => item.id === "reply")?.link).toBe("conversation:launch#reply");
  expect(items.find((item) => item.id === "general")?.link).toBe("conversation:general");
});

test("a child record keeps its container in the link", () => {
  const items = searchResultItems(hits, enabled("tasks"), links);
  expect(items.find((item) => item.id === "task")?.link).toBe("task:task@project");
});

test("joining a channel from search marks only that channel's results joined", () => {
  const pages = [
    [
      { id: "c1", conversationId: "c1", membership: "none" },
      { id: "m1", conversationId: "c1" },
    ],
    [{ id: "c2", conversationId: "c2", membership: "none" }],
  ];
  expect(markJoined(pages, "c1")).toEqual([
    [
      { id: "c1", conversationId: "c1", membership: "joined" },
      { id: "m1", conversationId: "c1" },
    ],
    [{ id: "c2", conversationId: "c2", membership: "none" }],
  ]);
});
