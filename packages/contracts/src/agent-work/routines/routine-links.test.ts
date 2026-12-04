import { parseRoutineApprovalPath, routineApprovalPath } from "./routine-links";
import { expect, test } from "bun:test";

const target = {
  workspaceId: "workspace",
  agentId: "01a22502-766c-779a-84cb-41f1ad1de86a",
  settings: "routines" as const,
  routineId: "01a22502-766c-779a-84cb-41f1ad1de86b",
  routineRevision: 3,
};

test("routine approval links select the workspace, agent, routine and exact revision", () => {
  expect(parseRoutineApprovalPath(routineApprovalPath(target))).toEqual(target);
});

test("external, missing and malformed approval destinations are not in-app actions", () => {
  for (const href of [
    undefined,
    "https://evil.test" + routineApprovalPath(target),
    "//evil.test" + routineApprovalPath(target),
    "/agents?settings=routines",
    routineApprovalPath(target).replace("routineRevision=3", "routineRevision=0"),
    routineApprovalPath(target).replace(target.routineId, "missing"),
  ]) {
    expect(parseRoutineApprovalPath(href)).toBeNull();
  }
});
