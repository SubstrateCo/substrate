import { QueryClient } from "@tanstack/react-query";

import { keepPageWhileTurning } from "./page-turn";
import { expect, test } from "bun:test";

test("a page turn keeps the current page, and a new filter does not", () => {
  const client = new QueryClient();
  const cache = client.getQueryCache();
  const page = ["org", "contacts", "companies", "", false, ""];
  client.setQueryData(page, ["company"]);
  const previous = cache.find<string[]>({ queryKey: page, exact: true });
  const turn = keepPageWhileTurning<string[]>(["org", "contacts", "companies", "", false, "d1"]);
  expect(turn(["company"], previous)).toEqual(["company"]);
  const archived = keepPageWhileTurning<string[]>(["org", "contacts", "companies", "", true, ""]);
  expect(archived(["company"], previous)).toBeUndefined();
});
