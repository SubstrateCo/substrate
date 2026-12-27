import { publicFailure, success } from "@substrate/contracts/result";
import type { LinkMetadata } from "@substrate/contracts/urls";
import type { WorkspaceIdentity } from "@substrate/database";

import { ratePolicies } from "../../shared/rate-limit/policies";
import type { RateLimiter } from "../../shared/rate-limit/types";
import { readPublicPageMetadata } from "./page-title";
import { createHash } from "node:crypto";

export function createLinkMetadataService(options: {
  /** Off in test stacks: every link then has no title, as for a page without one. */
  fetchTitles?: boolean;
  read?: (href: string) => Promise<LinkMetadata | null>;
  now?: () => number;
  rateLimiter: RateLimiter;
}) {
  const fetchTitles = options.fetchTitles ?? true;
  const read = options.read ?? readPublicPageMetadata;
  const now = options.now ?? Date.now;
  const cache = new Map<string, { expires: number; metadata: LinkMetadata }>();
  const pending = new Map<string, Promise<LinkMetadata>>();
  /** One link's title, through the cache, the per-user quota and the limit on pages fetched at once. */
  async function metadata(scope: WorkspaceIdentity, input: { href: string }) {
    if (!fetchTitles) return success({ title: null });
    const time = now();
    // Fragments are not sent to the website and cannot change its HTML title.
    const href = input.href.split("#", 1)[0]!;
    const key = createHash("sha256").update(`${scope.organizationId}\0${href}`).digest("hex");
    const cached = cache.get(key);
    if (cached && cached.expires > time) return success(cached.metadata);
    if (!pending.has(key) && pending.size >= 32)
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
    const admittedCache = cache.get(key);
    if (admittedCache && admittedCache.expires > now()) return success(admittedCache.metadata);
    if (!pending.has(key) && pending.size >= 32)
      return publicFailure("RATE_LIMITED", "Link titles are temporarily unavailable.");
    let work = pending.get(key);
    if (!work) {
      work = read(href)
        .catch(() => null)
        .then((result) => {
          const metadata = result ?? { title: null };
          const completed = now();
          if (cache.size >= 1000)
            for (const [id, entry] of cache) if (entry.expires <= completed) cache.delete(id);
          if (cache.size >= 1000) cache.delete(cache.keys().next().value!);
          cache.set(key, { metadata, expires: completed + (metadata.title ? 60 : 5) * 60_000 });
          return metadata;
        });
      pending.set(key, work);
    }
    try {
      return success(await work);
    } finally {
      pending.delete(key);
    }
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
