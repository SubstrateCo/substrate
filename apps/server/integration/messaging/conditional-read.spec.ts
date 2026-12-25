import { workspaceCacheHeader } from "@substrate/contracts/workspace-cache";

import { result } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("a saved timeline validates only until a new message commits", async ({
  account: { request, organizationId },
}) => {
  const headers = { origin: appOrigin };
  const channel = await result<{ id: string }>(
    await request.post("/api/v1/messaging/conversations", {
      headers,
      data: { organizationId, kind: "channel", private: true, name: "Timeline" },
    }),
  );
  const path = "/api/v1/messaging/messages";
  const params = { organizationId, conversationId: channel.id };
  const send = async (body: string) =>
    result<{ id: string }>(await request.post(path, { headers, data: { ...params, body } }));
  const read = (etag = "") =>
    request.get(path, { params, headers: { [workspaceCacheHeader]: "1", "If-None-Match": etag } });
  await send("First");
  const first = await read();
  expect(first.status()).toBe(200);
  const tag = first.headers().etag;
  expect(tag).toBeTruthy();
  const warm = await read(tag);
  expect(warm.status()).toBe(304);
  expect((await warm.body()).length).toBe(0);
  const sent = await send("Next");
  const changed = await read(tag);
  expect(changed.status()).toBe(200);
  expect(changed.headers().etag).not.toBe(tag);
  const rows = await result<{ id: string }[]>(changed);
  expect(rows.map((row) => row.id)).toContain(sent.id);
});
