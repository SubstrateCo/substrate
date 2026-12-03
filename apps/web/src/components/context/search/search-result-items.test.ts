import { requiredAppsForEntityType, type AppId } from "@substrate/contracts/apps";
import type { ContextSearchKind } from "@substrate/contracts/context/input";
import type { EntityType } from "@substrate/contracts/records";

import { searchResultItems } from "./search-result-items";
import {
  interfaceLink,
  messageLink,
  tableLink,
  workLink,
  type RecordLink,
} from "@/lib/navigation/record-links";
import { expect, test } from "bun:test";

const hits = [
  { id: "task", kind: "task", location: "project" },
  { id: "project", kind: "project" },
  { id: "acme", kind: "company" },
  { id: "renewal", kind: "deal" },
  { id: "maya", kind: "contact" },
  { id: "reply", kind: "message", conversationId: "launch" },
  { id: "leads", kind: "table" },
  { id: "lead", kind: "table_row", location: "leads" },
  { id: "review", kind: "calendar_event", location: "work" },
  { id: "board", kind: "interface" },
] satisfies { id: string; kind: ContextSearchKind; location?: string; conversationId?: string }[];
const enabled = (...apps: AppId[]) => ({
  entityEnabled: (type: EntityType) =>
    requiredAppsForEntityType(type).every((app) => apps.includes(app)),
});

test("results hide records whose app is off", () => {
  const kinds = (...apps: AppId[]) =>
    searchResultItems(hits, "team", enabled(...apps)).map((item) => item.id);
  // Companies and contacts are core, so they stay with every app off.
  expect(kinds()).toEqual(["acme", "maya", "reply"]);
  expect(kinds("tasks")).toEqual(["task", "project", "acme", "maya", "reply"]);
  expect(kinds("crm")).toEqual(["acme", "renewal", "maya", "reply"]);
  expect(kinds("tables")).toEqual(["acme", "maya", "reply", "leads", "lead"]);
  expect(kinds("calendar", "interfaces")).toEqual(["acme", "maya", "reply", "review", "board"]);
});

function destination(link: RecordLink) {
  // oxlint-disable-next-line deslop/no-runtime-typeof -- Resolve our router search reducer before asserting its actual destination.
  const search = typeof link.search === "function" ? link.search({}) : link.search;
  return { to: link.to, search };
}
const overlay = (record: string): ReturnType<typeof destination> => ({
  to: ".",
  search: { workspaceId: "team", record, contactId: undefined, interactionId: undefined },
});

test("work records open in the overlay while containers and messages open in their app", () => {
  const all = enabled("tasks", "crm", "tables", "calendar", "interfaces");
  expect(searchResultItems(hits, "team", all).map((i) => destination(i.link))).toEqual([
    overlay("task"),
    workLink("team", "project"),
    overlay("acme"),
    overlay("renewal"),
    overlay("maya"),
    messageLink("team", "launch", "reply"),
    tableLink("team", "leads"),
    overlay("lead"),
    overlay("review"),
    interfaceLink("team", "board"),
  ]);
});

test("a person and their interactions open the exact record also when CRM is off", () => {
  const people = [
    { id: "maya", kind: "contact" },
    { id: "call", kind: "contact_interaction", location: "maya" },
    { id: "note", kind: "contact_interaction" },
  ] satisfies { id: string; kind: ContextSearchKind; location?: string }[];
  expect(searchResultItems(people, "team", enabled()).map((i) => destination(i.link))).toEqual([
    overlay("maya"),
    overlay("call"),
    overlay("note"),
  ]);
});
