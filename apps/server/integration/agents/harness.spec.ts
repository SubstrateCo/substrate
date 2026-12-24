import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("an Antigravity agent keeps its harness and model when settings reload", async ({
  actors,
}) => {
  const request = actors.owner.request;
  const headers = { origin: appOrigin };
  const settings = { harness: "antigravity", model: "gemini-pro" };
  const saved = await request.post("/api/v1/agents/actors/save", {
    headers,
    data: { ...settings, name: `Helper ${crypto.randomUUID()}`, instructions: "", enabled: true },
  });
  expect(saved.ok()).toBe(true);
  const { id } = (await saved.json()).data;
  const listed = await request.post("/api/v1/agents/list", { headers, data: {} });
  expect((await listed.json()).data.agents).toContainEqual(
    expect.objectContaining({ id, ...settings }),
  );
});
