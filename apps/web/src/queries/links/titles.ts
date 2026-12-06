import { linkMetadataLimit } from "@substrate/contracts/urls/input";

import { queryOptions } from "@tanstack/react-query";

import { getLinkTitles } from "@/api/links/metadata";
import { queryKeys } from "@/queries/keys";

type Waiter = { resolve: (title: string | null) => void; reject: (error: Error) => void };

/**
 * Asks for the titles of links that mount together in one request per workspace (at most
 * `linkMetadataLimit` links each), instead of one request per link. Each link keeps its own query,
 * so caching and refreshes stay per link.
 */
export function createLinkTitleBatcher(load = getLinkTitles) {
  const queues = new Map<string, Map<string, Waiter[]>>();
  async function send(organizationId: string, queue: Map<string, Waiter[]>, hrefs: string[]) {
    const settle = (href: string, settle: (waiter: Waiter) => void) => {
      for (const waiter of queue.get(href) ?? []) settle(waiter);
      queue.delete(href);
    };
    try {
      const { titles } = await load({ data: { organizationId, hrefs } });
      for (const item of titles)
        settle(item.href, (waiter) =>
          "limited" in item
            ? waiter.reject(new Error("Link titles are temporarily unavailable."))
            : waiter.resolve(item.title),
        );
    } catch (error) {
      for (const href of hrefs)
        settle(href, (waiter) =>
          waiter.reject(error instanceof Error ? error : new Error(String(error))),
        );
    }
    // A link the response left out has no title to show.
    for (const href of hrefs)
      settle(href, (waiter) => waiter.reject(new Error("The link title was not returned.")));
  }
  function flush(organizationId: string) {
    const queue = queues.get(organizationId);
    queues.delete(organizationId);
    if (!queue) return;
    const hrefs = [...queue.keys()];
    for (let index = 0; index < hrefs.length; index += linkMetadataLimit)
      void send(organizationId, queue, hrefs.slice(index, index + linkMetadataLimit));
  }
  return (organizationId: string, href: string) =>
    new Promise<string | null>((resolve, reject) => {
      let queue = queues.get(organizationId);
      if (!queue) {
        queue = new Map<string, Waiter[]>();
        queues.set(organizationId, queue);
        // Links of one render start their queries in one task; the next task sends them together.
        setTimeout(() => flush(organizationId), 0);
      }
      // Fragments do not change a page's title, and the query key leaves them out.
      const page = href.split("#", 1)[0]!;
      queue.set(page, [...(queue.get(page) ?? []), { resolve, reject }]);
    });
}

const linkTitle = createLinkTitleBatcher();

export const linkTitleOptions = (organizationId: string, href: string, load = linkTitle) =>
  queryOptions({
    queryKey: queryKeys.linkMetadata(organizationId, href),
    queryFn: () => load(organizationId, href),
    staleTime: 5 * 60_000,
    retry: false,
  });
