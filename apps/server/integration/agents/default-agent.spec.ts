import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("setting a default replaces the prior default and rejects non-boolean values", async ({
  actors,
}) => {
  const request = actors.owner.request;
  const save = (name: string, isDefault?: boolean | string, id?: string) =>
    request.post(id ? "/api/v1/agents/actors/update" : "/api/v1/agents/actors/save", {
      headers: { origin: appOrigin },
      data: { id, name, isDefault, instructions: "Help", harness: "opencode", enabled: true },
    });
  const name = `Default ${crypto.randomUUID()}`;
  const created = await save(name, true);
  expect(created.ok()).toBe(true);
  const first = (await created.json()).data;
  expect(first.isDefault).toBe(true);
  const secondName = `Second ${crypto.randomUUID()}`;
  const second = await save(secondName, true);
  expect(second.ok()).toBe(true);
  expect((await second.json()).data.isDefault).toBe(true);
  // An ordinary settings save must not restore a stale default.
  const refreshed = await save(name, undefined, first.id);
  expect(refreshed.ok()).toBe(true);
  expect((await refreshed.json()).data.isDefault).toBe(false);
  expect((await save(name, "true", first.id)).status()).toBe(400);
});
