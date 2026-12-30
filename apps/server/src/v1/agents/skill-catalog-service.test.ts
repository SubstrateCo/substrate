import { effectClock } from "../../shared/test-support";
import { createSkillCatalogService, retryDelay } from "./skill-catalog-service";
import { expect, test } from "bun:test";
import { Clock } from "effect";

const entry = { name: "web-design-guidelines", source: "vercel-labs/agent-skills", installs: 100 };
const result = () => Response.json({ skills: [entry] });
const origin = "http://catalog.example.test:4000";

test("search asks the configured catalog origin", async () => {
  const requested: string[] = [];
  const service = createSkillCatalogService({
    origin,
    fetch: async (url) => {
      requested.push(url.href);
      return result();
    },
  });
  expect((await service.search("owner", " Design ")).result.success).toBe(true);
  expect(requested).toEqual([`${origin}/api/search?q=design&limit=25`]);
});

test("search caches public results but limits each user independently", async () => {
  let calls = 0;
  await using clock = await effectClock(1000);
  const service = createSkillCatalogService({
    origin,
    clock: clock.runSync(Clock.Clock),
    fetch: async () => {
      calls++;
      return result();
    },
  });
  expect((await service.search("owner", "design")).result).toEqual({
    success: true,
    data: { skills: [entry] },
  });
  for (let index = 0; index < 19; index++) await service.search("owner", "design");
  expect(await service.search("owner", "design")).toMatchObject({ retryAfterSeconds: 60 });
  expect((await service.search("other", "design")).result.success).toBe(true);
  expect(calls).toBe(1);
  await clock.advance(60_001);
  expect((await service.search("owner", "design")).result.success).toBe(true);
  expect(calls).toBe(2);
});

test("a provider 429 pauses all users without retrying upstream", async () => {
  let calls = 0;
  await using clock = await effectClock(1000);
  const service = createSkillCatalogService({
    origin,
    clock: clock.runSync(Clock.Clock),
    fetch: async () => {
      calls++;
      return calls === 1
        ? new Response(null, { status: 429, headers: { "Retry-After": "90" } })
        : result();
    },
  });
  expect(await service.search("owner", "design")).toMatchObject({ retryAfterSeconds: 90 });
  expect(await service.search("other", "testing")).toMatchObject({ retryAfterSeconds: 90 });
  expect(calls).toBe(1);
  await clock.advance(90_001);
  expect((await service.search("other", "testing")).result.success).toBe(true);
  expect(calls).toBe(2);
});

test.each([
  ["X-RateLimit-Reset", "Infinity"],
  ["X-RateLimit-Reset", "1800000060000"],
  ["Retry-After", "99999999999999999999"],
])("an invalid %s of %s cannot block future searches", async (name, value) => {
  await using clock = await effectClock(1_800_000_000_000);
  let calls = 0;
  const service = createSkillCatalogService({
    origin,
    clock: clock.runSync(Clock.Clock),
    fetch: async () =>
      ++calls === 1 ? new Response(null, { status: 429, headers: { [name]: value } }) : result(),
  });
  expect(await service.search("owner", "design")).toMatchObject({ retryAfterSeconds: 60 });
  await clock.advance(60_000);
  expect((await service.search("other", "design")).result.success).toBe(true);
});

test("a shorter concurrent provider pause reports the remaining shared cooldown", async () => {
  await using clock = await effectClock();
  const pending = Promise.withResolvers<Response>();
  const service = createSkillCatalogService({
    origin,
    clock: clock.runSync(Clock.Clock),
    fetch: async (url) =>
      url.searchParams.get("q") === "slow"
        ? pending.promise
        : new Response(null, { status: 429, headers: { "Retry-After": "90" } }),
  });
  const slow = service.search("owner", "slow");
  await service.search("other", "fast");
  await clock.advance(10_000);
  pending.resolve(new Response(null, { status: 429, headers: { "Retry-After": "5" } }));
  expect(await slow).toMatchObject({ retryAfterSeconds: 80 });
});

test("exhausted quota on a successful response pauses the next uncached search", async () => {
  await using clock = await effectClock(1000);
  let calls = 0;
  const service = createSkillCatalogService({
    origin,
    clock: clock.runSync(Clock.Clock),
    fetch: async () => {
      calls++;
      return Response.json(
        { skills: [entry] },
        {
          headers: { "X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "35" },
        },
      );
    },
  });
  const first = service.search("owner", "design");
  const shared = service.search("other", " Design ");
  for (const reply of await Promise.all([first, shared]))
    expect(reply).toMatchObject({ result: { success: true }, retryAfterSeconds: 35 });
  expect(await service.search("owner", "testing")).toMatchObject({ retryAfterSeconds: 35 });
  expect(await service.search("other", "design")).toEqual({
    result: { success: true, data: { skills: [entry] } },
  });
  expect(calls).toBe(1);
});

test("four active lookups allow sharing and reject new work without queuing", async () => {
  await using clock = await effectClock();
  const gate = Promise.withResolvers<void>();
  let calls = 0;
  const service = createSkillCatalogService({
    origin,
    clock: clock.runSync(Clock.Clock),
    fetch: async () => {
      calls++;
      await gate.promise;
      return result();
    },
  });
  const active = ["a", "b", "c", "d"].map((key) => service.search(key, key));
  active.push(service.search("other", " A "));
  expect(await service.search("owner", "next")).toMatchObject({ retryAfterSeconds: 60 });
  expect(calls).toBe(4);
  gate.resolve();
  for (const reply of await Promise.all(active)) expect(reply.result.success).toBe(true);
  expect((await service.search("owner", "next")).result.success).toBe(true);
  expect(calls).toBe(5);
});

test("the upstream window starts at the first lookup and counts only misses", async () => {
  await using clock = await effectClock(30_000);
  let calls = 0;
  const service = createSkillCatalogService({
    origin,
    clock: clock.runSync(Clock.Clock),
    fetch: async () => {
      calls++;
      return result();
    },
  });
  for (let i = 0; i < 60; i++) await service.search(String(i), String(i));
  await clock.advance(30_000);
  expect((await service.search("owner", "0")).result.success).toBe(true);
  expect(await service.search("owner", "new")).toMatchObject({ retryAfterSeconds: 30 });
  expect(calls).toBe(60);
  await clock.advance(30_000);
  expect((await service.search("owner", "new")).result.success).toBe(true);
  expect(calls).toBe(61);
});

test("a failed lookup pauses all queries for five seconds and can then be repeated", async () => {
  await using clock = await effectClock();
  let calls = 0;
  const service = createSkillCatalogService({
    origin,
    clock: clock.runSync(Clock.Clock),
    fetch: async () => (++calls === 1 ? new Response(null, { status: 503 }) : result()),
  });
  expect((await service.search("owner", "design")).result.success).toBe(false);
  expect(await service.search("other", "other")).toMatchObject({ retryAfterSeconds: 5 });
  expect(calls).toBe(1);
  await clock.advance(5000);
  expect((await service.search("owner", "design")).result.success).toBe(true);
  expect(calls).toBe(2);
});

test("one user's in-flight search cannot create a second upstream request", async () => {
  const pending = Promise.withResolvers<Response>();
  const service = createSkillCatalogService({ origin, fetch: () => pending.promise });
  const first = service.search("owner", "design");
  expect(await service.search("owner", "testing")).toMatchObject({ retryAfterSeconds: 60 });
  pending.resolve(result());
  expect((await first).result.success).toBe(true);
});

test("different users searching the same normalized query share one upstream request", async () => {
  const pending = Promise.withResolvers<Response>();
  let calls = 0;
  const service = createSkillCatalogService({
    origin,
    fetch: () => {
      calls++;
      return pending.promise;
    },
  });
  const first = service.search("owner", " Design ");
  const second = service.search("other", "design");
  expect(calls).toBe(1);
  pending.resolve(result());
  for (const reply of await Promise.all([first, second]))
    expect(reply.result).toEqual({ success: true, data: { skills: [entry] } });
});

test("unsafe result sources are excluded rather than offered for installation", async () => {
  const service = createSkillCatalogService({
    origin,
    fetch: async () => Response.json({ skills: [entry, { ...entry, source: "../../private" }] }),
  });
  expect((await service.search("owner", "design")).result).toEqual({
    success: true,
    data: { skills: [entry] },
  });
});

test("retry headers support HTTP dates and epoch resets", () => {
  expect(retryDelay(new Headers({ "Retry-After": "Thu, 01 Jan 1970 00:02:00 GMT" }), 60_000)).toBe(
    60,
  );
  expect(retryDelay(new Headers({ "X-RateLimit-Reset": "1800000060" }), 1800000000000)).toBe(60);
});
