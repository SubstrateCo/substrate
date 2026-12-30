import { contextSearch } from "./input.ts";
import { expect, test } from "bun:test";

const search = { organizationId: "org", query: "" };

test("workspace search can omit the query only with a label filter", () => {
  const input = { organizationId: "org", after: crypto.randomUUID() };
  expect(contextSearch.safeParse(input).success).toBe(false);
  expect(contextSearch.safeParse({ ...input, labelIds: [crypto.randomUUID()] }).success).toBe(true);
});

test("picker ordering requires a conversation and cannot use browse cursors", () => {
  const input = { ...search, kind: "thread", picker: { threadId: crypto.randomUUID() } };
  expect(contextSearch.safeParse(input).success).toBe(false);
  const scoped = { ...input, conversationId: crypto.randomUUID() };
  expect(contextSearch.safeParse(scoped).success).toBe(true);
  expect(contextSearch.safeParse({ ...scoped, after: crypto.randomUUID() }).success).toBe(false);
});

test("access root filters apply only to editable folder searches", () => {
  const scoped = { ...search, accessRootId: crypto.randomUUID(), editable: true };
  expect(contextSearch.safeParse(scoped).success).toBe(false);
  expect(contextSearch.safeParse({ ...scoped, kinds: ["file_folder", "task"] }).success).toBe(
    false,
  );
  expect(contextSearch.safeParse({ ...scoped, kind: "file_folder", editable: false }).success).toBe(
    false,
  );
  expect(contextSearch.safeParse({ ...scoped, kind: "file_folder" }).success).toBe(true);
});

test("a combined search names each kind once", () => {
  expect(contextSearch.safeParse({ ...search, kinds: ["person", "task"] }).success).toBe(true);
  expect(contextSearch.safeParse({ ...search, kinds: ["task", "task"] }).success).toBe(false);
});

test("a combined search has no single kind or cursor", () => {
  expect(contextSearch.safeParse({ ...search, kinds: ["task"], kind: "task" }).success).toBe(false);
  expect(
    contextSearch.safeParse({ ...search, kinds: ["task"], after: crypto.randomUUID() }).success,
  ).toBe(false);
  expect(
    contextSearch.safeParse({ ...search, kind: "task", after: crypto.randomUUID() }).success,
  ).toBe(true);
});
