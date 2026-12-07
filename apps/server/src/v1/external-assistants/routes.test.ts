import { externalAssistantLimits } from "@substrate/contracts/external-assistants";
import { publicFailure } from "@substrate/contracts/result";

import { createApp } from "../../app";
import { appFixture } from "../../test-support";
import { expect, test } from "bun:test";

/** What a client may send, valid or not: the route must reject the invalid ones. */
type CreateBody = { provider: string; name: string; organizationId?: string };

function appWithCreate() {
  const deps = appFixture();
  const calls: { organizationId: string; input: unknown }[] = [];
  deps.services.externalAssistants.create = async (scope, input) => {
    calls.push({ organizationId: scope.organizationId, input });
    return publicFailure("NOT_FOUND", "Not found.");
  };
  const app = createApp(deps);
  const create = (body: CreateBody) =>
    app.request("/api/v1/external-assistants/create", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
      body: JSON.stringify(body),
    });
  return { create, calls };
}

test("creating rejects an unknown provider, an over-long name and a named organization", async () => {
  const { create, calls } = appWithCreate();
  const name = "Muse";
  for (const body of [
    { provider: "bard", name },
    { provider: "muse", name: "x".repeat(externalAssistantLimits.nameLength + 1) },
    { provider: "muse", name, organizationId: "other-org" },
  ])
    expect((await create(body)).status).toBe(400);
  expect(calls).toEqual([]);

  await create({ provider: "muse", name });
  expect(calls).toEqual([{ organizationId: "org", input: { provider: "muse", name } }]);
});

test("an issued key is never cacheable", async () => {
  const deps = appFixture();
  deps.services.externalAssistants.issueKey = async () => ({
    success: true,
    data: { key: "sbx_secret", keyPrefix: "secret" },
  });
  const response = await createApp(deps).request("/api/v1/external-assistants/key", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify({ id: crypto.randomUUID() }),
  });
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});
