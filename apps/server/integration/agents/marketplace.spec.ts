import { registerDevice } from "../test-support/agent-work";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("marketplace retries persist one paused instance and reject cross-owner setup receipts", async ({
  actors,
  workspace: createWorkspace,
  request: anonymous,
}) => {
  const [scopedOwner, scopedMember] = await createWorkspace(actors.owner, actors.member);
  const owner = scopedOwner.request;
  const installationId = crypto.randomUUID();
  await registerDevice(owner, installationId);
  const headers = { origin: appOrigin, "x-substrate-installation": installationId };
  const data = {
    organizationId: scopedOwner.organizationId,
    requestId: crypto.randomUUID(),
    templateId: "meeting-recap",
    version: "1.0.0",
    name: "My recap",
    harness: "claude",
    model: "claude-model",
  };
  expect((await anonymous.get("/api/v1/agents/marketplace")).status()).toBe(401);
  expect(
    (
      await owner.post("/api/v1/agents/marketplace/install", {
        headers: { ...headers, origin: "https://untrusted.example" },
        data,
      })
    ).status(),
  ).toBe(403);
  const first = await owner.post("/api/v1/agents/marketplace/install", { headers, data });
  expect(first.ok()).toBe(true);
  const agent = (await first.json()).data;
  expect(agent.enabled).toBe(false);
  const retry = await owner.post("/api/v1/agents/marketplace/install", { headers, data });
  expect((await retry.json()).data.id).toBe(agent.id);
  expect(
    (
      await owner.post("/api/v1/agents/actors/save", {
        headers,
        data: {
          ...agent,
          marketplace: undefined,
          avatar: undefined,
          organizationId: undefined,
          enabled: true,
        },
      })
    ).ok(),
  ).toBe(false);
  const receipt = { id: agent.id, version: "1.0.0", contentHash: agent.marketplace.contentHash };
  expect(
    (
      await scopedMember.request.post("/api/v1/agents/marketplace/prepare", {
        headers: { origin: appOrigin },
        data: receipt,
      })
    ).ok(),
  ).toBe(false);
  expect(
    (
      await owner.post("/api/v1/agents/marketplace/prepare", {
        headers: { origin: appOrigin },
        data: receipt,
      })
    ).ok(),
  ).toBe(false);
  const listing = await (await owner.post("/api/v1/agents/list", { headers, data: {} })).json();
  expect(listing.data.agents.filter((entry: { id: string }) => entry.id === agent.id)).toHaveLength(
    1,
  );
  expect(
    listing.data.agents.find((entry: { id: string }) => entry.id === agent.id).marketplace.prepared,
  ).toBe(false);
  expect(
    (await owner.post("/api/v1/agents/marketplace/prepare", { headers, data: receipt })).ok(),
  ).toBe(true);
});
