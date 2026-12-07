import { defaultTaskFilters } from "@substrate/contracts/tasks/task-list";

import { taskFilterValue, withTaskFilterValue } from "./task-filters";
import { expect, test } from "bun:test";

test("filter-bar changes set scope and assignee and keep search and sort", () => {
  const filters = { ...defaultTaskFilters, query: "launch", sort: "title" as const };
  const blocked = withTaskFilterValue(filters, {
    scope: { operator: "is", values: ["blocked"] },
    assignee: { operator: "is", values: ["unassigned"] },
  });
  expect(blocked).toEqual({
    query: "launch",
    sort: "title",
    scope: "blocked",
    assignee: "unassigned",
  });
  expect(taskFilterValue(blocked)).toEqual({
    scope: { operator: "is", values: ["blocked"] },
    assignee: { operator: "is", values: ["unassigned"] },
  });
  expect(withTaskFilterValue(blocked, {})).toEqual(filters);
});
