import { signalNextStep } from "@substrate/contracts/external-assistants";
import { externalReceivingTools } from "@substrate/database/external-assistants";

import { createExternalAssistantRepository } from "../../../../packages/database/src/features/external-assistants/identity/repository";
import { externalAssistant } from "../../../../packages/database/src/features/external-assistants/inbox/test-support";
import { setupDatabase } from "../../../../packages/database/src/testing/database/database";
import { createApp } from "../app";
import { appFixture } from "../test-support";
import { createSignalReader, createSignalRoutes } from "./route";
import { expect, test } from "bun:test";
import { Hono } from "hono";
import { z } from "zod";

const f = setupDatabase();

const app = () =>
  new Hono().route("/agent-signals", createSignalRoutes(createSignalReader({ db: f.db })));

async function signalPath() {
  const assistant = await externalAssistant(f);
  const issued = await externalReceivingTools(assistant.identity, {
    signalBaseUrl: "https://api.example.test",
  }).configure(f.db, { signalUrl: true });
  return { assistant, path: new URL(issued.signalUrl!).pathname };
}

const check = (path: string, etag?: string) =>
  app().request(path, { headers: etag ? { "If-None-Match": etag } : {} });

test("200 with a value and its ETag, then 304 with the same ETag", async () => {
  const { path } = await signalPath();
  const fresh = await check(path);
  expect(fresh.status).toBe(200);
  expect(fresh.headers.get("Cache-Control")).toBe("no-store");
  const etag = fresh.headers.get("ETag")!;
  // Only the value: nothing about the work.
  const body = z.strictObject({ v: z.string() }).parse(await fresh.json());
  expect(etag).toBe(`"${body.v}"`);
  const same = await check(path, etag);
  expect(same.status).toBe(304);
  expect(same.headers.get("ETag")).toBe(etag);
  expect(same.headers.get("Cache-Control")).toBe("no-store");
  expect(await same.text()).toBe("");
});

test("410 with the reason and the next step once the URL ended", async () => {
  const { assistant, path } = await signalPath();
  await createExternalAssistantRepository(f.db, "alice", f.orgA).remove(assistant.id);
  const ended = await check(path);
  expect(ended.status).toBe(410);
  expect(ended.headers.get("Cache-Control")).toBe("no-store");
  expect(ended.headers.get("ETag")).toBeNull();
  expect(await ended.json()).toEqual({
    error: "assistant_removed",
    next_step: signalNextStep("assistant_removed"),
  });
});

test("the app serves signals outside /api, without CORS", async () => {
  const response = await createApp(appFixture()).request("/agent-signals/not-a-token", {
    headers: { Origin: "http://localhost:3000" },
  });
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: "not_found" });
  expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
});

test("404 for an unknown or malformed token", async () => {
  for (const path of [`/agent-signals/${"A".repeat(43)}`, "/agent-signals/not-a-token"]) {
    const unknown = await check(path);
    expect(unknown.status).toBe(404);
    expect(unknown.headers.get("Cache-Control")).toBe("no-store");
    expect(await unknown.json()).toEqual({ error: "not_found" });
  }
});
