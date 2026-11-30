import { contextEntityTypes, contextSearchKinds, contextTargetTypes } from "../context/input.ts";
import {
  referenceEntityKinds,
  referenceKindOf,
  referenceTokenPattern,
} from "../messaging/references.ts";
import { attachmentTypes, discussionTypes } from "./registry.ts";
import { expect, test } from "bun:test";

test("records with a discussion or attachments are linkable, so every client can open them", () => {
  const linkable: readonly string[] = contextEntityTypes;
  expect(
    [...discussionTypes, ...attachmentTypes].filter((type) => !linkable.includes(type)),
  ).toEqual([]);
});

test("calendar events and interfaces are records that people link and mention", () => {
  for (const type of ["calendar_event", "interface"] as const) {
    expect(contextTargetTypes).toContain(type);
    expect(contextEntityTypes).toContain(type);
    expect(referenceEntityKinds).toContain(type);
  }
});

test("the mention token names every linkable record type and the non-record kinds", () => {
  const id = "12345678-1234-1234-1234-123456789abc";
  const kinds = [
    ...`@[deal:${id}] @[person:${id}] @[thread:${id}]`.matchAll(referenceTokenPattern),
  ].map((match) => referenceKindOf(match[1]!));
  expect(kinds).toEqual(["deal", "person", "thread"]);
  expect([...`@[file:${id}]`.matchAll(referenceTokenPattern)]).toEqual([]);
});

test("every linkable record type can be found by search, which the link dialog uses", () => {
  const kinds: readonly string[] = contextSearchKinds;
  expect(contextEntityTypes.filter((type) => !kinds.includes(type))).toEqual([]);
});
