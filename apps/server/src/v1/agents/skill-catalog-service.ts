import { catalogSkillSchema, type SkillSearch } from "@substrate/contracts/agents/skill-catalog";
import { failure, publicFailure, success, type ServiceResult } from "@substrate/contracts/result";
import { Cache, Clock, Effect, Exit, Option, Semaphore } from "effect";

import { parseRetryAfterMs } from "../../shared/retry-after";
import { z } from "zod";

const publicSearch = z.object({ skills: z.array(z.unknown()) });
type SearchReply = { result: ServiceResult<SkillSearch>; retryAfterSeconds?: number };

/** Header resets may be epoch seconds, an HTTP date, or seconds from now. */
export function retryDelay(headers: Headers, now: number) {
  const retryMs = parseRetryAfterMs(headers.get("retry-after"), now);
  if (retryMs !== null) return Math.max(1, Math.ceil(retryMs / 1000));
  const reset = Number(headers.get("x-ratelimit-reset") ?? headers.get("ratelimit-reset"));
  if (reset > 0) return Math.max(1, Math.ceil(reset > 1_000_000_000 ? reset - now / 1000 : reset));
  return 60;
}

export function createSkillCatalogService(options: {
  /** Catalog origin, such as https://skills.sh. */
  origin: string;
  fetch?: (input: URL, init: RequestInit) => Promise<Response>;
  now?: () => number;
}) {
  const request = options.fetch ?? fetch;
  const live = Effect.runSync(Clock.Clock);
  const now = options.now ?? (() => live.currentTimeMillisUnsafe());
  const clock: Clock.Clock = options.now
    ? Object.create(live, {
        currentTimeMillisUnsafe: { value: now },
        currentTimeMillis: { value: Effect.sync(now) },
      })
    : live;
  const users = new Map<string, { start: number; count: number; busy: boolean }>();
  const slots = Semaphore.makeUnsafe(4);
  let upstreamAvailableAt = 0;
  let windowEnd = 0;
  let upstreamRequests = 0;

  function limited(seconds: number): SearchReply {
    return {
      result: publicFailure("RATE_LIMITED", `Search is paused. Try again in ${seconds} seconds.`),
      retryAfterSeconds: seconds,
    };
  }

  async function searchUpstream(query: string): Promise<SearchReply> {
    try {
      // Same unauthenticated endpoint as `skills find`; no search telemetry call.
      const url = new URL("/api/search", options.origin);
      url.searchParams.set("q", query);
      url.searchParams.set("limit", "25");
      const response = await request(url, {
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
      });
      const time = now();
      const remaining =
        response.headers.get("x-ratelimit-remaining") ??
        response.headers.get("ratelimit-remaining");
      if (response.status === 429 || remaining === "0")
        upstreamAvailableAt = Math.max(
          upstreamAvailableAt,
          time + retryDelay(response.headers, time) * 1000,
        );
      if (response.status === 429) return limited(retryDelay(response.headers, time));
      if (!response.ok) throw new Error("Catalog unavailable");
      const body = publicSearch.parse(await response.json());
      const skills = body.skills
        .flatMap((entry) => {
          const parsed = catalogSkillSchema.safeParse(entry);
          return parsed.success ? [parsed.data] : [];
        })
        .slice(0, 25);
      const reply: SearchReply = { result: success({ skills }) };
      if (upstreamAvailableAt > time)
        reply.retryAfterSeconds = Math.ceil((upstreamAvailableAt - time) / 1000);
      return reply;
    } catch {
      upstreamAvailableAt = Math.max(upstreamAvailableAt, now() + 5000);
      return {
        result: failure(
          "INTERNAL_ERROR",
          "Skill search is unavailable. You can still import a repository.",
        ),
      };
    }
  }

  const lookup = Effect.fnUntraced(function* (key: string) {
    const time = now();
    if (time >= windowEnd) {
      windowEnd = time + 60_000;
      upstreamRequests = 0;
    }
    const retry = Math.max(1, Math.ceil((windowEnd - time) / 1000));
    if (upstreamRequests >= 60) return limited(retry);
    const reply = yield* slots.withPermitsIfAvailable(1)(
      Effect.promise(() => {
        upstreamRequests++;
        return searchUpstream(key);
      }),
    );
    return Option.getOrElse(reply, () => limited(retry));
  });
  const cache = Effect.runSync(
    Cache.makeWith(lookup, {
      capacity: 200,
      timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value.result.success ? 60_000 : 0),
    }),
  );

  const search = Effect.fnUntraced(function* (userId: string, query: string) {
    const time = now();
    for (const [id, state] of users)
      if (!state.busy && time - state.start >= 60_000) users.delete(id);
    let user = users.get(userId);
    if (!user) {
      if (users.size >= 10_000) return limited(60);
      user = { start: time, count: 0, busy: false };
      users.set(userId, user);
    }
    if (user.busy || user.count >= 20)
      return limited(Math.max(1, Math.ceil((user.start + 60_000 - time) / 1000)));
    user.count++;
    const key = query.trim().toLowerCase();
    const cached = yield* Cache.getSuccess(cache, key);
    if (Option.isSome(cached)) return { result: cached.value.result };
    if (upstreamAvailableAt > time)
      return limited(Math.ceil((upstreamAvailableAt - time) / 1000));
    user.busy = true;
    try {
      return yield* Cache.get(cache, key);
    } finally {
      user.busy = false;
    }
  });

  return {
    search(userId: string, query: string): Promise<SearchReply> {
      return Effect.runPromise(Effect.provideService(search(userId, query), Clock.Clock, clock));
    },
  };
}
export type SkillCatalogService = ReturnType<typeof createSkillCatalogService>;
