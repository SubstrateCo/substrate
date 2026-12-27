import { contextRecordLabels, contextSearch } from "./input.ts";
import { expect, test } from "bun:test";

const search = { organizationId: "org", query: "" };

test("record labels require a nonempty batch of at most 50 record IDs", () => {
  const ids = Array.from({ length: 50 }, () => crypto.randomUUID());
  expect(contextRecordLabels.parse({ organizationId: "org", ids }).ids).toEqual(ids);
  for (const invalid of [[], [...ids, crypto.randomUUID()], ["not-a-uuid"]])
    expect(contextRecordLabels.safeParse({ organizationId: "org", ids: invalid }).success).toBe(
      false,
    );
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
