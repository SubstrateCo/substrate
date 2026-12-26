import { matchesRowsFilter, rowsFilterFromSearch, rowsSearchFromFilter } from "./list-filters";
import { describe, expect, test } from "bun:test";

describe("table list filters", () => {
  test("no rows filter means every table", () => {
    expect(rowsFilterFromSearch(undefined)).toEqual({});
    expect(rowsSearchFromFilter({})).toBeUndefined();
    expect(matchesRowsFilter(0, {})).toBe(true);
  });

  test("a rows clause round-trips through the URL", () => {
    for (const search of ["gt:10", "lt:5", "eq:0", "between:1,100"]) {
      const filter = rowsFilterFromSearch(search);
      expect(rowsSearchFromFilter(filter)).toBe(search);
    }
  });

  test("an unreadable rows value is ignored", () => {
    expect(rowsFilterFromSearch("unknown:10")).toEqual({});
    expect(rowsFilterFromSearch("gt:")).toEqual({});
    expect(matchesRowsFilter(7, rowsFilterFromSearch(""))).toBe(true);
    expect(matchesRowsFilter(7, rowsFilterFromSearch("between:1"))).toBe(true);
  });

  test("each operator compares the row count", () => {
    expect(matchesRowsFilter(10, rowsFilterFromSearch("gt:10"))).toBe(false);
    expect(matchesRowsFilter(11, rowsFilterFromSearch("gt:10"))).toBe(true);
    expect(matchesRowsFilter(4, rowsFilterFromSearch("lt:5"))).toBe(true);
    expect(matchesRowsFilter(0, rowsFilterFromSearch("eq:0"))).toBe(true);
    expect(matchesRowsFilter(50, rowsFilterFromSearch("between:1,100"))).toBe(true);
    expect(matchesRowsFilter(101, rowsFilterFromSearch("between:1,100"))).toBe(false);
  });
});
