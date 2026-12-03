import { createLinkMetadataService } from "./service";
import { expect, test } from "bun:test";

test("deduplicates public title requests and keeps cached data scoped to the workspace", async () => {
  let requests = 0;
  const service = createLinkMetadataService({
    read: async () => {
      requests++;
      return "Release notes";
    },
  });
  const scope = { userId: "owner", organizationId: "workspace" };
  const input = { href: "https://example.com/page" };
  const results = await Promise.all([
    service.metadata(scope, input),
    service.metadata(scope, input),
  ]);
  expect(results).toEqual([
    { success: true, data: { title: "Release notes" } },
    { success: true, data: { title: "Release notes" } },
  ]);
  await service.metadata(scope, input);
  expect(requests).toBe(1);
  await service.metadata({ ...scope, organizationId: "other" }, input);
  expect(requests).toBe(2);
});

test("negative results expire, and network failures keep the fallback usable", async () => {
  let time = 0,
    requests = 0;
  const service = createLinkMetadataService({
    now: () => time,
    read: async () => {
      requests++;
      throw new Error("offline");
    },
  });
  const scope = { userId: "owner", organizationId: "workspace" };
  const input = { href: "https://example.com/page" };
  expect(await service.metadata(scope, input)).toEqual({ success: true, data: { title: null } });
  await service.metadata(scope, input);
  expect(requests).toBe(1);
  time = 6 * 60_000;
  await service.metadata(scope, input);
  expect(requests).toBe(2);
});

test("limits uncached title requests per user and resets the quota after a minute", async () => {
  let time = 0,
    reads = 0;
  const service = createLinkMetadataService({
    now: () => time,
    read: async () => {
      reads++;
      return "Public page";
    },
  });
  const scope = { userId: "owner", organizationId: "workspace" };
  for (let index = 0; index < 120; index++)
    await service.metadata(scope, { href: `https://example.com/${index}` });
  expect(await service.metadata(scope, { href: "https://example.com/limited" })).toMatchObject({
    success: false,
    error: { code: "RATE_LIMITED" },
  });
  expect(reads).toBe(120);
  time = 60_000;
  expect(await service.metadata(scope, { href: "https://example.com/allowed" })).toEqual({
    success: true,
    data: { title: "Public page" },
  });
});
