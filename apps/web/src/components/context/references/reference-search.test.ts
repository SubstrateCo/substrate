import { referencePrefetchKind } from "./reference-search";
import { expect, test } from "bun:test";

test("ordinary typing and shortcuts do not warm multi-domain reference search", () => {
  const event = { altKey: false, ctrlKey: false, metaKey: false };
  for (const key of ["a", " ", "Enter", "Tab", "Backspace", "ArrowUp"])
    expect(referencePrefetchKind({ ...event, key })).toBeUndefined();
  expect(referencePrefetchKind({ ...event, key: "@", ctrlKey: true })).toBeUndefined();
  expect(referencePrefetchKind({ ...event, key: "#", metaKey: true })).toBeUndefined();
  expect(referencePrefetchKind({ ...event, key: "@" })).toBe("all");
  expect(referencePrefetchKind({ ...event, key: "#" })).toBe("channel");
});
