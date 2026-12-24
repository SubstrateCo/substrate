import type { FieldAvailability } from "@substrate/contracts/objects/availability";

import { rejected, result, tasks } from "../test-support/api";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

const path = "/api/v1/objects/field-availability";

test("field availability requires the active workspace and a view grant for project scope", async ({
  actors: { owner: sharedOwner, member: sharedMember, outsider },
  workspace,
  request: anonymous,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  const projectEntityId = await tasks.create(owner, { action: "createProject", name: "Private" });
  const params = { organizationId: owner.organizationId, objectKey: "task", projectEntityId };
  expect((await anonymous.get(path, { params })).status()).toBe(401);
  await rejected(await outsider.request.get(path, { params }), ["Private", projectEntityId]);
  await rejected(await member.request.get(path, { params }), ["Private", projectEntityId]);
  const data = await result<FieldAvailability>(await owner.request.get(path, { params }));
  expect(data.objectKey).toBe("task");
  expect(data.schemaVersion).toBe(0);
  expect(data.fields).toContainEqual({ id: "title", operations: ["read", "write"] });
  for (const field of data.fields) expect(Object.keys(field).sort()).toEqual(["id", "operations"]);
  for (const invalid of [
    { ...params, objectKey: "company" },
    { ...params, projectEntityId: "invalid" },
    { ...params, action: "retire" },
    { organizationId: owner.organizationId, objectKey: "calendar" },
  ]) {
    expect((await owner.request.get(path, { params: invalid })).status()).toBe(400);
  }
});
