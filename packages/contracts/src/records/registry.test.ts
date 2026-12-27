import { contextEntityTypes, contextSearchKinds } from "../context/input.ts";
import {
  referenceEntityKinds,
  referenceKindOf,
  referenceTokenPattern,
} from "../messaging/references.ts";
import {
  attachmentTypes,
  containerSharing,
  discussionTypes,
  sidebarRecordTypes,
  variantObjectKeys,
} from "./registry.ts";
import { expect, test } from "bun:test";

test("interfaces register personal sidebar grouping", () => {
  expect(sidebarRecordTypes).toContain("interface");
});

test("records with a discussion or attachments are linkable, so every client can open them", () => {
  const linkable: readonly string[] = contextEntityTypes;
  expect(
    [...discussionTypes, ...attachmentTypes].filter((type) => !linkable.includes(type)),
  ).toEqual([]);
});

test("calendar events and files are records that people link and mention", () => {
  for (const type of ["calendar_event", "file", "file_folder"] as const) {
    expect(contextEntityTypes).toContain(type);
    expect(referenceEntityKinds).toContain(type);
  }
});

test("the mention token names every linkable record type and the non-record kinds", () => {
  const id = "12345678-1234-1234-1234-123456789abc";
  const kinds = [
    ...`@[company:${id}] @[person:${id}] @[thread:${id}]`.matchAll(referenceTokenPattern),
  ].map((match) => referenceKindOf(match[1]!));
  expect(kinds).toEqual(["company", "person", "thread"]);
  expect([...`@[unsupported:${id}]`.matchAll(referenceTokenPattern)]).toEqual([]);
});

test("nested and root folders use explicit grants without following their own parent type", () => {
  expect(containerSharing("file_folder")).toBe("grants");
  expect(containerSharing("file")).toBe("grants");
});

test("every linkable record type can be found by search, which the link dialog uses", () => {
  const kinds: readonly string[] = contextSearchKinds;
  expect(contextEntityTypes.filter((type) => !kinds.includes(type))).toEqual([]);
});

test("tasks and table rows opt into variants", () => {
  expect(variantObjectKeys).toEqual(["task", "table_row"]);
});

test("tables and their rows join context, mentions, and inherited table access", () => {
  for (const type of ["table", "table_row"] as const) {
    expect(contextEntityTypes).toContain(type);
    expect(referenceEntityKinds).toContain(type);
    expect(containerSharing(type)).toBe("grants");
  }
  expect(discussionTypes).toContain("table_row");
  expect(attachmentTypes).toContain("table_row");
  expect(discussionTypes).not.toContain("table");
});
