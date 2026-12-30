import { publicFailure, success } from "@substrate/contracts/result";
import type { LinkMetadata } from "@substrate/contracts/urls";
import type { WorkspaceIdentity } from "@substrate/database";

import { ratePolicies } from "../../shared/rate-limit/policies";
import type { RateLimiter } from "../../shared/rate-limit/types";
import { readPublicPageMetadata } from "./page-title";
import { Cache, Clock, Context, Effect, Exit, Option, Semaphore } from "effect";
import { createHash } from "node:crypto";

const maxFetches = 32;
const maxTitles = 1000;

class PageRead extends Context.Service<PageRead, Promise<LinkMetadata | null>>()(
  "server/links/PageRead",
) {}

type TitleCache = Cache.Cache<string, LinkMetadata, never, PageRead>;

const makeRoom = Effect.fnUntraced(function* (cache: TitleCache) {
  if ((yield* Cache.size(cache)) <= maxTitles) return;
  // Iterating entries clears expired results and skips all pending fetches.
  const fresh = Array.from(yield* Cache.entries(cache));
  if (fresh.length >= maxTitles) yield* Cache.invalidate(cache, fresh[0]![0]);
});

export function createLinkMetadataService(options: {
  /** Off in test stacks: every link then has no title, as for a page without one. */
  fetchTitles?: boolean;
  read?: (href: string) => Promise<LinkMetadata | null>;
  now?: () => number;
  rateLimiter: RateLimiter;
}) {
  const fetchTitles = options.fetchTitles ?? true;
  const read = options.read ?? readPublicPageMetadata;
  const clock: Clock.Clock = options.now
    ? Object.create(Clock.Clock.defaultValue(), {
        currentTimeMillisUnsafe: { value: options.now },
        currentTimeMillis: { value: Effect.sync(options.now) },
      })
    : Clock.Clock.defaultValue();
  const permits = Semaphore.makeUnsafe(maxFetches);
  const lookup = Effect.fnUntraced(function* (
    _key: string,
  ): Effect.fn.Return<LinkMetadata, never, PageRead> {
    const page = yield* PageRead;
    const result = yield* Effect.promise(() => page);
    yield* makeRoom(cache);
    return result ?? { title: null };
  });
  const cache: TitleCache = Effect.runSync(
    Cache.makeWith(lookup, {
      requireServicesAt: "lookup",
      capacity: maxTitles + maxFetches,
      timeToLive: (exit) => {
        if (Exit.isFailure(exit)) return 0;
        return exit.value.title ? "1 hour" : "5 minutes";
      },
    }),
  );
  const fetch = Effect.fnUntraced(
    function* (key: string, href: string) {
      const page = Promise.resolve()
        .then(() => read(href))
        .catch(() => null);
      return yield* Effect.provideService(Cache.get(cache, key), PageRead, page);
    },
    permits.withPermitsIfAvailable(1),
  );
  /** One link's title, through the cache, the per-user quota and the limit on pages fetched at once. */
  const getMetadata = Effect.fnUntraced(function* (scope: WorkspaceIdentity, input: { href: string }) {
    if (!fetchTitles) return success({ title: null });
    // Fragments are not sent to the website and cannot change its HTML title.
    const href = input.href.split("#", 1)[0]!;
    const key = createHash("sha256").update(`${scope.organizationId}\0${href}`).digest("hex");
    const cached = yield* Cache.getSuccess(cache, key);
    if (Option.isSome(cached)) return success(cached.value);
    if (!(yield* Cache.has(cache, key))) {
      const available = yield* permits.withPermitsIfAvailable(1)(Effect.void);
      if (Option.isNone(available))
        return publicFailure("RATE_LIMITED", "Link titles are temporarily unavailable.");
    }
    const decision = yield* Effect.tryPromise({
      try: () => options.rateLimiter.consume(ratePolicies.linkTitles, [scope.userId]),
      catch: () => null,
    }).pipe(Effect.option);
    if (Option.isNone(decision)) return success({ title: null });
    if (!decision.value.allowed) {
      const result = publicFailure("RATE_LIMITED", "Link titles are temporarily unavailable.");
      result.error.retryAfterSeconds = decision.value.retryAfterSeconds;
      return result;
    }
    const existing = yield* Cache.getOption(cache, key);
    if (Option.isSome(existing)) return success(existing.value);
    const result = yield* fetch(key, href);
    return Option.isSome(result)
      ? success(result.value)
      : publicFailure("RATE_LIMITED", "Link titles are temporarily unavailable.");
  });
  function metadata(scope: WorkspaceIdentity, input: { href: string }) {
    return Effect.runPromise(Effect.provideService(getMetadata(scope, input), Clock.Clock, clock));
  }
  return {
    metadata,
    /**
     * The titles of links shown together, each through metadata. A link over a limit is
     * marked limited, so the reader shows its fallback and asks again later.
     */
    async titles(scope: WorkspaceIdentity, input: { hrefs: string[] }) {
      const results = await Promise.all(input.hrefs.map((href) => metadata(scope, { href })));
      return success({
        titles: input.hrefs.map((href, index) => {
          const result = results[index]!;
          return result.success ? { href, ...result.data } : { href, limited: true as const };
        }),
      });
    },
  };
}
export type LinkMetadataService = ReturnType<typeof createLinkMetadataService>;
