import { publicFailure, success } from "@substrate/contracts/result";

import type { WorkspaceScope } from "../../shared/scope/types";
import { readPublicPageTitle } from "./page-title";
import { createHash } from "node:crypto";

export function createLinkMetadataService(
  options: {
    /** Off in test stacks: every link then has no title, as for a page without one. */
    fetchTitles?: boolean;
    read?: (href: string) => Promise<string | null>;
    now?: () => number;
  } = {},
) {
  const fetchTitles = options.fetchTitles ?? true;
  const read = options.read ?? readPublicPageTitle;
  const now = options.now ?? Date.now;
  const cache = new Map<string, { expires: number; title: string | null }>();
  const pending = new Map<string, Promise<string | null>>();
  const users = new Map<string, { start: number; count: number }>();
  /** One link's title, through the cache, the per-user quota and the limit on pages fetched at once. */
  async function metadata(
    scope: Pick<WorkspaceScope, "userId" | "organizationId">,
    input: { href: string },
  ) {
    if (!fetchTitles) return success({ title: null });
    const time = now();
    // Fragments are not sent to the website and cannot change its HTML title.
    const href = input.href.split("#", 1)[0]!;
    const key = createHash("sha256").update(`${scope.organizationId}\0${href}`).digest("hex");
    const cached = cache.get(key);
    if (cached && cached.expires > time) return success({ title: cached.title });
    for (const [id, state] of users) if (time - state.start >= 60_000) users.delete(id);
    let user = users.get(scope.userId);
    if (!user) {
      if (users.size >= 10_000)
        return publicFailure("RATE_LIMITED", "Link titles are temporarily unavailable.");
      user = { start: time, count: 0 };
      users.set(scope.userId, user);
    }
    if (user.count >= 120 || (!pending.has(key) && pending.size >= 32))
      return publicFailure("RATE_LIMITED", "Link titles are temporarily unavailable.");
    user.count++;
    let work = pending.get(key);
    if (!work) {
      work = read(href)
        .catch(() => null)
        .then((title) => {
          const completed = now();
          if (cache.size >= 1000)
            for (const [id, entry] of cache) if (entry.expires <= completed) cache.delete(id);
          if (cache.size >= 1000) cache.delete(cache.keys().next().value!);
          cache.set(key, { title, expires: completed + (title ? 60 : 5) * 60_000 });
          return title;
        });
      pending.set(key, work);
    }
    try {
      return success({ title: await work });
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
    async titles(
      scope: Pick<WorkspaceScope, "userId" | "organizationId">,
      input: { hrefs: string[] },
    ) {
      const results = await Promise.all(input.hrefs.map((href) => metadata(scope, { href })));
      return success({
        titles: input.hrefs.map((href, index) => {
          const result = results[index]!;
          return result.success
            ? { href, title: result.data.title }
            : { href, limited: true as const };
        }),
      });
    },
  };
}
export type LinkMetadataService = ReturnType<typeof createLinkMetadataService>;
