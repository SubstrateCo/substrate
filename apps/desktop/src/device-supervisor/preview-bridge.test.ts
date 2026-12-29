import { createPreviewBridge } from "./preview-bridge.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import type { z } from "zod";

const input = {
  root: { type: "Text", props: { text: "Preview" }, children: [] },
  viewport: "desktop",
  theme: "light",
};
const frame = { jpeg: "aW1hZ2U=", width: 1120, height: 760, contentHeight: 40, issues: [] };

test("native capture requires its per-launch bearer, exact Host and a validated payload", async () => {
  const captures: unknown[] = [];
  const bridge = await createPreviewBridge(async (options) => {
    captures.push(options);
    return frame;
  });
  const call = (headers: Record<string, string> = {}, body: z.core.util.JSONType = input) =>
    fetch(bridge.url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${bridge.token}`,
        "content-type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
    });
  try {
    expect((await call({ authorization: "Bearer wrong" })).status).toBe(401);
    expect((await call({ host: "attacker.example" })).status).toBe(403);
    expect((await call({ origin: "https://attacker.example" })).status).toBe(403);
    expect((await call({}, { ...input, code: "untrusted" })).status).toBe(400);
    expect((await call({}, { ...input, viewport: "arbitrary" })).status).toBe(400);
    expect(captures).toEqual([]);
    const response = await call();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(frame);
    expect(captures).toEqual([input]);
  } finally {
    await bridge.close();
  }
  await rejects(call());
  await bridge.close();
});

test("shutdown closes pending capture connections and a new launch cannot reuse its token", async () => {
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<typeof frame>();
  const bridge = await createPreviewBridge(async () => {
    started.resolve();
    return finish.promise;
  });
  const pending = fetch(bridge.url, {
    method: "POST",
    headers: { authorization: `Bearer ${bridge.token}`, "content-type": "application/json" },
    body: JSON.stringify(input),
  }).catch(() => null);
  await started.promise;
  await bridge.close();
  expect(await pending).toBeNull();
  finish.resolve(frame);
  const next = await createPreviewBridge(async () => frame);
  try {
    expect(next.token).not.toBe(bridge.token);
    expect(
      (
        await fetch(next.url, {
          method: "POST",
          headers: { authorization: `Bearer ${bridge.token}` },
        })
      ).status,
    ).toBe(401);
  } finally {
    await next.close();
  }
});
