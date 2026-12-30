import { publicFailure, success } from "@substrate/contracts/result";
import type { LinkMetadata } from "@substrate/contracts/urls";
import type { WorkspaceIdentity } from "@substrate/database";

import { ratePolicies } from "../../shared/rate-limit/policies";
import type { RateLimiter } from "../../shared/rate-limit/types";
import { readPublicPageMetadata } from "./page-title";
import { Cache, Clock, Effect, Exit, Option, Semaphore } from "effect";
import { createHash } from "node:crypto";

const maxFetches = 32;
const maxTitles = 1000;

const makeRoom = Effect.fnUntraced(function* (cache: Cache.Cache<string, LinkMetadata>) {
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
  const clock = Clock.Clock.defaultValue();
  if (options.now) clock.currentTimeMillisUnsafe = options.now;
  const permits = Semaphore.makeUnsafe(maxFetches);
  const pending = new Map<string, string>();
  const lookup = Effect.fnUntraced(function* (key: string): Effect.fn.Return<LinkMetadata> {
    const result = yield* Effect.tryPromise(() => read(pending.get(key)!)).pipe(
      Effect.catch(() => Effect.succeed(null)),
    );
    yield* makeRoom(cache);
    return result ?? { title: null };
  });
  const cache: Cache.Cache<string, LinkMetadata> = Effect.runSync(
    Cache.makeWith(lookup, {
      capacity: maxTitles + maxFetches,
      timeToLive: (exit) => (Exit.isFailure(exit) ? 0 : exit.value.title ? "1 hour" : "5 minutes"),
    }),
  );
  const fetch = Effect.fnUntraced(
    function* (key: string, href: string) {
      pending.set(key, href);
      try {
        return yield* Cache.get(cache, key);
      } finally {
        pending.delete(key);
      }
    },
    permits.withPermitsIfAvailable(1),
  );
  const admitted = Effect.fnUntraced(function* (key: string, href: string) {
    const existing = yield* Cache.getOption(cache, key);
    if (Option.isSome(existing)) return existing;
    return yield* fetch(key, href);
  });
  /** One link's title, through the cache, the per-user quota and the limit on pages fetched at once. */
  async function metadata(scope: WorkspaceIdentity, input: { href: string }) {
    if (!fetchTitles) return success({ title: null });
    // Fragments are not sent to the website and cannot change its HTML title.
    const href = input.href.split("#", 1)[0]!;
    const key = createHash("sha256").update(`${scope.organizationId}\0${href}`).digest("hex");
    const cached = Effect.runSync(
      Effect.provideService(Cache.getSuccess(cache, key), Clock.Clock, clock),
    );
    if (Option.isSome(cached)) return success(cached.value);
    if (!pending.has(key) && pending.size >= maxFetches)
      return publicFailure("RATE_LIMITED", "Link titles are temporarily unavailable.");
    try {
      const decision = await options.rateLimiter.consume(ratePolicies.linkTitles, [scope.userId]);
      if (!decision.allowed) {
        const result = publicFailure("RATE_LIMITED", "Link titles are temporarily unavailable.");
        result.error.retryAfterSeconds = decision.retryAfterSeconds;
        return result;
      }
    } catch {
      return success({ title: null });
    }
    const result = await Effect.runPromise(
      Effect.provideService(admitted(key, href), Clock.Clock, clock),
    );
    return Option.isSome(result)
      ? success(result.value)
      : publicFailure("RATE_LIMITED", "Link titles are temporarily unavailable.");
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
