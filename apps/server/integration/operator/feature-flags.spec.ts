import type { FlagChange } from "@substrate/contracts/feature-flags";

import { appOrigin } from "../test-support/environment";
import { test } from "./fixtures";
import { expect, type APIRequestContext } from "@playwright/test";

test("only operators change flags and workspace readers receive only their own effective values", async ({
  operator,
  actors: { owner, member },
  workspace,
}) => {
  const [{ organizationId }] = await workspace(owner, member);
  const key = `test.${crypto.randomUUID()}`;
  const path = `/api/v1/operator/feature-flags/${key}`;
  const headers = { origin: appOrigin };
  const write = async (change: FlagChange) => {
    const response = await operator.request.post(path, {
      headers,
      data: { expectedUserId: operator.id, reason: "Pilot", change },
    });
    expect(response.status(), await response.text()).toBe(200);
  };
  const snapshot = async (request: APIRequestContext) => {
    const response = await request.get("/api/v1/organizations/feature-flags", {
      params: { organizationId },
    });
    expect(response.status(), await response.text()).toBe(200);
    return (await response.json()).data.flags[key];
  };
  const session = await member.request.get("/api/auth/get-session");
  const userId: string = (await session.json()).user.id;
  const ownerSession = await owner.request.get("/api/auth/get-session");
  expect(ownerSession.ok()).toBe(true);
  const ownerId: string = (await ownerSession.json()).user.id;
  expect((await owner.request.get(path)).status()).toBe(403);
  const create = {
    action: "create",
    name: "Pilot",
    description: "",
    defaultEnabled: false,
  } as const;
  expect(
    (
      await owner.request.post(path, {
        headers,
        data: { expectedUserId: ownerId, reason: "Pilot", change: create },
      })
    ).status(),
  ).toBe(403);
  await write(create);
  try {
    expect(await snapshot(owner.request)).toBe(false);
    const invalid = await operator.request.post(path, {
      headers,
      data: {
        expectedUserId: operator.id,
        reason: "Rename",
        change: { ...create, action: "update", key: "different.key" },
      },
    });
    expect(invalid.status()).toBe(400);
    await write({ ...create, action: "update", defaultEnabled: true });
    expect(await snapshot(member.request)).toBe(true);
    await write({ action: "override", organizationId, userId: null, enabled: false });
    expect(await snapshot(member.request)).toBe(false);
    await write({ action: "override", organizationId, userId: null, enabled: true });
    await write({ action: "override", organizationId, userId, enabled: false });
    expect(await snapshot(owner.request)).toBe(true);
    expect(await snapshot(member.request)).toBe(false);
    await write({ action: "override", organizationId, userId, enabled: null });
    expect(await snapshot(member.request)).toBe(true);
  } finally {
    await write({ action: "archive" });
    await write({ action: "delete" });
  }
  expect(await snapshot(owner.request)).toBeUndefined();
});
