import { positiveInteger, runLabel } from "./options.ts";
import { expect, test } from "bun:test";

test("run labels cannot escape their report or cleanup directory", () => {
  expect(runLabel("terra-pr-check.1")).toBe("terra-pr-check.1");
  for (const label of [
    "",
    ".",
    "..",
    "../other",
    "/absolute",
    "nested/run",
    "nested\\run",
    "a".repeat(81),
  ])
    expect(() => runLabel(label)).toThrow();
});

test("repeat and worker counts cannot silently schedule no work", () => {
  expect(positiveInteger("3", "repeat")).toBe(3);
  for (const value of ["0", "-1", "NaN", "Infinity", "1.5", "", "9007199254740992"])
    expect(() => positiveInteger(value, "repeat")).toThrow();
});
