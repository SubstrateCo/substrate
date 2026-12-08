import { fileFilterValue, fileKindFromFilterValue } from "./file-filters";
import { describe, expect, test } from "bun:test";

describe("file filters", () => {
  test("no type filter shows files and folders", () => {
    expect(fileFilterValue(undefined)).toEqual({});
    expect(fileKindFromFilterValue({})).toBeUndefined();
  });

  test("a chosen type round-trips through the filter value", () => {
    for (const kind of ["file", "folder"] as const)
      expect(fileKindFromFilterValue(fileFilterValue(kind))).toBe(kind);
  });

  test("an unknown type is ignored", () => {
    expect(
      fileKindFromFilterValue({ type: { operator: "is", values: ["other"] } }),
    ).toBeUndefined();
  });
});
