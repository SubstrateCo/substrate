import { directoryFilters, interactionSearch } from "./interaction-search";
import { expect, test } from "bun:test";

test("only filters visible in the selected directory affect the request", () => {
  const params = interactionSearch.parse({ repeat: true, countOperator: "equal to", count: 1 });
  expect(directoryFilters("companies", params)).toEqual({ repeat: true });
  expect(directoryFilters("people", params)).toEqual({
    countOperator: "equal to",
    count: 1,
    countUntil: undefined,
  });
});

test("obsolete interaction filters and sort preserve valid search and record selection", () => {
  const recordId = "69fe782b-1afa-43a9-8b6e-910d20cb37cf";
  const result = interactionSearch.parse({
    recordId,
    search: "Ada",
    kind: "retired",
    origin: "manual",
    directorySort: "removed",
    countOperator: "between",
    count: 0,
    countUntil: 5,
  });
  expect(result).toMatchObject({
    recordId,
    search: "Ada",
    origin: "manual",
    countOperator: "between",
    count: 0,
    countUntil: 5,
  });
  expect(result.kind).toBeUndefined();
  expect(result.directorySort).toBeUndefined();
});

test("an unusable count range is discarded as a unit", () => {
  for (const count of [
    { countOperator: "between", count: 5 },
    { countOperator: "between", count: 5, countUntil: 2 },
    { countOperator: "retired", count: 2 },
    { countOperator: "equal to", count: -1 },
  ]) {
    const result = interactionSearch.parse({ directorySort: "name", ...count });
    expect(result.directorySort).toBe("name");
    expect(result.countOperator).toBeUndefined();
    expect(result.count).toBeUndefined();
    expect(result.countUntil).toBeUndefined();
  }
});
