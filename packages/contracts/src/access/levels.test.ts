import { interfaceShareRequest } from "../interfaces/definition.ts";
import { shareTable } from "../tables/input.ts";
import { tasksWrite } from "../tasks/input.ts";
import { atLeast, shareLevels } from "./levels.ts";
import { expect, test } from "bun:test";

test("a level grants itself and every weaker level, and no level grants nothing", () => {
  expect(atLeast("comment", "view")).toBe(true);
  expect(atLeast("comment", "comment")).toBe(true);
  expect(atLeast("comment", "edit")).toBe(false);
  expect(atLeast(null, "view")).toBe(false);
});

test("only projects and tables offer comment grants", () => {
  const actorEntityId = crypto.randomUUID();
  const requestId = crypto.randomUUID();
  const id = crypto.randomUUID();
  const organizationId = "workspace";
  const level = "comment";
  expect(
    tasksWrite.safeParse({
      organizationId,
      action: "share",
      projectEntityId: id,
      actorEntityId,
      level,
    }).success,
  ).toBe(true);
  expect(shareTable.safeParse({ requestId, tableId: id, actorEntityId, level }).success).toBe(true);
  const input = { organizationId, requestId, interfaceId: id, actorEntityId };
  expect(interfaceShareRequest.safeParse({ ...input, level: "edit" }).success).toBe(true);
  expect(interfaceShareRequest.safeParse({ ...input, level }).success).toBe(false);
  for (const type of ["file", "file_folder", "interface"] as const)
    expect(shareLevels(type)).toEqual(["view", "edit", "owner"]);
  expect(shareLevels("task")).toEqual([]);
});
