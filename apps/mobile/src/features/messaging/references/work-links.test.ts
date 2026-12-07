import { workLinkTargets } from "./work-links";
import { queryKeys } from "@/queries/keys";
import { expect, test } from "bun:test";

const scope = { userId: "u", organizationId: "o" };

test("a work link change refreshes message context, the linked record and search, not the workspace", () => {
  const targets = workLinkTargets(scope, ["task-1"]);
  expect(targets).not.toContainEqual(queryKeys.workspace(scope));
  expect(targets).toContainEqual([...queryKeys.domain(scope, "messaging"), "context"]);
  expect(targets).toContainEqual(queryKeys.detail(scope, "tasks", "task-1"));
  expect(targets).toContainEqual([...queryKeys.domain(scope, "discussions"), "task-1"]);
  expect(targets).toContainEqual(queryKeys.domain(scope, "search"));
  // Other records' views stay: every per-record target names the linked record.
  const details = targets.filter((key) => key.includes("detail"));
  expect(details.every((key) => key.at(-1) === "task-1")).toBe(true);
});
