import { allowRateLimiter } from "../../shared/rate-limit/test-support";
import type { RateLimiter } from "../../shared/rate-limit/types";
import { effectClock } from "../../shared/test-support";
import * as pageRequest from "./page-request";
import { createLinkMetadataService } from "./service";
import { expect, spyOn, test } from "bun:test";
import { Clock } from "effect";

function quotaLimiter(): RateLimiter {
  let remaining = 120;
  return {
    consume: async () => ({ allowed: remaining-- > 0, retryAfterSeconds: 60 }),
  };
}

test("deduplicates public title requests and keeps cached data scoped to the workspace", async () => {
  let requests = 0;
  const service = createLinkMetadataService({
    rateLimiter: allowRateLimiter,
    read: async () => {
      requests++;
      return { title: "Release notes" };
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

test.each([
  { title: "Release notes", delay: 0, expectedReads: 1 },
  { title: null, delay: 0, expectedReads: 1 },
  { title: "Release notes", delay: 60 * 60_000, expectedReads: 2 },
  { title: null, delay: 5 * 60_000, expectedReads: 2 },
])(
  "staggered quota admissions reuse only fresh metadata: %j",
  async ({ title, delay, expectedReads }) => {
    const admissions = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    let consumed = 0;
    let reads = 0;
    await using clock = await effectClock();
    const service = createLinkMetadataService({
      rateLimiter: {
        consume: async () => {
          await admissions[consumed++]!.promise;
          return { allowed: true, retryAfterSeconds: 0 };
        },
      },
      clock: clock.runSync(Clock.Clock),
      read: async () => {
        reads++;
        return { title };
      },
    });
    const scope = { userId: "owner", organizationId: "workspace" };
    const input = { href: "https://example.com/page" };
    const first = service.metadata(scope, input);
    const second = service.metadata(scope, input);
    admissions[0]!.resolve();
    expect(await first).toEqual({ success: true, data: { title } });
    await clock.advance(delay);
    admissions[1]!.resolve();
    expect(await second).toEqual({ success: true, data: { title } });
    expect(consumed).toBe(2);
    expect(reads).toBe(expectedReads);
  },
);

test("a batch and cached read retain description, thumbnail, and author profile metadata", async () => {
  let reads = 0;
  const metadata = {
    title: "Post by Ada",
    description: "Small details matter.",
    siteName: "X",
    author: "Ada",
    authorUrl: "https://x.com/ada",
    image: "https://example.com/cover.jpg",
  };
  const service = createLinkMetadataService({
    rateLimiter: allowRateLimiter,
    read: async () => {
      reads++;
      return metadata;
    },
  });
  const scope = { userId: "owner", organizationId: "workspace" };
  const href = "https://x.com/ada/status/1";
  expect(await service.titles(scope, { hrefs: [href] })).toEqual({
    success: true,
    data: { titles: [{ href, ...metadata }] },
  });
  expect(await service.metadata(scope, { href })).toEqual({ success: true, data: metadata });
  expect(reads).toBe(1);
});

test("with title fetching on, the default reader refuses private and loopback addresses without a request", async () => {
  const request = spyOn(pageRequest, "requestPage").mockImplementation(async () => ({
    status: 200,
    html: "<title>Private page</title>",
  }));
  try {
    const service = createLinkMetadataService({ fetchTitles: true, rateLimiter: allowRateLimiter });
    const scope = { userId: "owner", organizationId: "workspace" };
    for (const href of ["http://127.0.0.1/secret", "http://10.0.0.1/admin", "http://[::1]/"])
      expect(await service.metadata(scope, { href })).toEqual({
        success: true,
        data: { title: null },
      });
    expect(request).not.toHaveBeenCalled();
  } finally {
    request.mockRestore();
  }
});

test("with title fetching off, every link has no title and no page is looked up or fetched", async () => {
  let reads = 0;
  const service = createLinkMetadataService({
    rateLimiter: allowRateLimiter,
    fetchTitles: false,
    read: async () => {
      reads++;
      return { title: "Release notes" };
    },
  });
  const scope = { userId: "owner", organizationId: "workspace" };
  for (const href of ["https://example.com/page", "https://example.com/page", "http://example.org"])
    expect(await service.metadata(scope, { href })).toEqual({
      success: true,
      data: { title: null },
    });
  expect(reads).toBe(0);
});

test("a limiter outage leaves plain links usable and performs zero upstream fetches", async () => {
  let reads = 0;
  const service = createLinkMetadataService({
    rateLimiter: {
      consume: async () => {
        throw new Error("Valkey unavailable");
      },
    },
    read: async () => {
      reads++;
      return { title: "Title" };
    },
  });
  expect(
    await service.metadata(
      { userId: "owner", organizationId: "workspace" },
      {
        href: "https://example.com/page",
      },
    ),
  ).toEqual({ success: true, data: { title: null } });
  expect(reads).toBe(0);
});

test("negative results expire, and network failures keep the fallback usable", async () => {
  await using clock = await effectClock();
  let requests = 0;
  const service = createLinkMetadataService({
    rateLimiter: allowRateLimiter,
    clock: clock.runSync(Clock.Clock),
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
  await clock.advance(6 * 60_000);
  await service.metadata(scope, input);
  expect(requests).toBe(2);
});

test("section links share in-flight and cached titles, but query strings stay distinct", async () => {
  const hrefs: string[] = [];
  const service = createLinkMetadataService({
    rateLimiter: allowRateLimiter,
    read: async (href) => {
      hrefs.push(href);
      return { title: "Guide" };
    },
  });
  const scope = { userId: "owner", organizationId: "workspace" };
  const results = await Promise.all(
    ["intro", "setup"].map((section) =>
      service.metadata(scope, { href: `https://example.com/guide#${section}` }),
    ),
  );
  expect(results).toEqual([
    { success: true, data: { title: "Guide" } },
    { success: true, data: { title: "Guide" } },
  ]);
  await service.metadata(scope, { href: "https://example.com/guide#other" });
  expect(hrefs).toEqual(["https://example.com/guide"]);
  await service.metadata(scope, { href: "https://example.com/guide?version=2#intro" });
  expect(hrefs).toEqual(["https://example.com/guide", "https://example.com/guide?version=2"]);
});

test("each metadata service expires entries on its own clock", async () => {
  await using firstClock = await effectClock();
  await using secondClock = await effectClock();
  let reads = 0;
  const options = {
    rateLimiter: allowRateLimiter,
    read: async () => ({ title: `Title ${++reads}` }),
  };
  const first = createLinkMetadataService({ ...options, clock: firstClock.runSync(Clock.Clock) });
  const second = createLinkMetadataService({ ...options, clock: secondClock.runSync(Clock.Clock) });
  const scope = { userId: "owner", organizationId: "workspace" };
  const input = { href: "https://example.com/page" };
  await first.metadata(scope, input);
  await second.metadata(scope, input);
  await firstClock.advance(60 * 60_000);
  expect(await first.metadata(scope, input)).toEqual({ success: true, data: { title: "Title 3" } });
  expect(await second.metadata(scope, input)).toEqual({
    success: true,
    data: { title: "Title 2" },
  });
});

test("a synchronous reader failure is cached as a missing title", async () => {
  let reads = 0;
  const service = createLinkMetadataService({
    rateLimiter: allowRateLimiter,
    read: () => {
      reads++;
      throw new Error("offline");
    },
  });
  const scope = { userId: "owner", organizationId: "workspace" };
  const input = { href: "https://example.com/page" };
  await service.metadata(scope, input);
  expect(await service.metadata(scope, input)).toEqual({ success: true, data: { title: null } });
  expect(reads).toBe(1);
});

test("cache churn preserves a pending fetch and its TTL starts at completion", async () => {
  const page = Promise.withResolvers<{ title: string }>();
  const slow = { href: "https://example.com/slow" };
  const scope = { userId: "owner", organizationId: "workspace" };
  await using clock = await effectClock();
  let reads = 0;
  const service = createLinkMetadataService({
    rateLimiter: allowRateLimiter,
    clock: clock.runSync(Clock.Clock),
    read: async (href) => {
      if (href !== slow.href) return { title: "Fast" };
      reads++;
      return page.promise;
    },
  });
  const first = service.metadata(scope, slow);
  for (let index = 0; index < 1033; index++)
    await service.metadata(scope, { href: `https://example.com/${index}` });
  await clock.advance(60 * 60_000);
  const second = service.metadata(scope, slow);
  await new Promise<void>((resolve) => setImmediate(resolve));
  page.resolve({ title: "Slow" });
  await Promise.all([first, second]);
  await clock.advance(60 * 60_000 - 1);
  expect(await service.metadata(scope, slow)).toEqual({ success: true, data: { title: "Slow" } });
  expect(reads).toBe(1);
});

test("expired entries do not evict a still-fresh title when the cache is full", async () => {
  await using clock = await effectClock();
  const hrefs: string[] = [];
  const service = createLinkMetadataService({
    rateLimiter: allowRateLimiter,
    clock: clock.runSync(Clock.Clock),
    read: async (href) => {
      hrefs.push(href);
      return href.endsWith("/guide") ? { title: "Guide" } : null;
    },
  });
  const scope = { userId: "owner", organizationId: "workspace" };
  await service.metadata(scope, { href: "https://example.com/guide" });
  for (let index = 0; index < 999; index++) {
    await service.metadata(scope, { href: `https://example.com/missing/${index}` });
  }
  await clock.advance(5 * 60_000);
  await service.metadata(scope, { href: "https://example.com/new" });
  expect(await service.metadata(scope, { href: "https://example.com/guide" })).toEqual({
    success: true,
    data: { title: "Guide" },
  });
  expect(hrefs.filter((href) => href.endsWith("/guide"))).toHaveLength(1);
});

test("denied metadata admission performs zero additional fetches while cached titles stay usable", async () => {
  let reads = 0;
  const service = createLinkMetadataService({
    rateLimiter: quotaLimiter(),
    read: async () => {
      reads++;
      return { title: "Public page" };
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
  expect(await service.metadata(scope, { href: "https://example.com/0" })).toEqual({
    success: true,
    data: { title: "Public page" },
  });
});

test("a batch reads each link once, in order, and marks only the links over the quota", async () => {
  let reads = 0;
  const service = createLinkMetadataService({
    rateLimiter: quotaLimiter(),
    read: async (href) => {
      reads++;
      return href.endsWith("/none") ? null : { title: `Title ${href.slice(-1)}` };
    },
  });
  const scope = { userId: "owner", organizationId: "workspace" };
  expect(
    await service.titles(scope, {
      hrefs: ["https://example.com/1", "https://example.com/none", "https://example.com/1#part"],
    }),
  ).toEqual({
    success: true,
    data: {
      titles: [
        { href: "https://example.com/1", title: "Title 1" },
        { href: "https://example.com/none", title: null },
        { href: "https://example.com/1#part", title: "Title 1" },
      ],
    },
  });
  expect(reads).toBe(2);
  for (let index = 0; index < 118; index++)
    await service.metadata(scope, { href: `https://example.com/page/${index}` });
  const limited = await service.titles(scope, {
    hrefs: ["https://example.com/1", "https://example.com/over"],
  });
  expect(limited).toEqual({
    success: true,
    data: {
      titles: [
        { href: "https://example.com/1", title: "Title 1" },
        { href: "https://example.com/over", limited: true },
      ],
    },
  });
});

test("concurrent limiter admissions cannot start more than 32 page fetches", async () => {
  const admitted = Promise.withResolvers<void>();
  const page = Promise.withResolvers<{ title: string }>();
  let reads = 0;
  let consumed = 0;
  const service = createLinkMetadataService({
    rateLimiter: {
      consume: async () => {
        consumed++;
        await admitted.promise;
        return { allowed: true, retryAfterSeconds: 0 };
      },
    },
    read: () => {
      reads++;
      return page.promise;
    },
  });
  const scope = { userId: "owner", organizationId: "workspace" };
  const requests = Array.from({ length: 33 }, (_, index) =>
    service.metadata(scope, { href: `https://example.com/${index}` }),
  );
  try {
    admitted.resolve();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(reads).toBe(32);
    expect(await service.metadata(scope, { href: "https://example.com/extra" })).toMatchObject({
      success: false,
      error: { code: "RATE_LIMITED" },
    });
    expect(consumed).toBe(33);
    requests.push(service.metadata(scope, { href: "https://example.com/0#section" }));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(consumed).toBe(34);
  } finally {
    page.resolve({ title: "Title" });
    await Promise.all(requests);
  }
  expect(await requests[32]).toMatchObject({
    success: false,
    error: { code: "RATE_LIMITED" },
  });
  expect(await requests[33]).toEqual({ success: true, data: { title: "Title" } });
  expect(reads).toBe(32);
});
