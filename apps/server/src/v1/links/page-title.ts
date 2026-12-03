import { requestPage } from "./page-request";
import type { PageReply } from "./page-request";
import { resolvePublicUrl, type PublicTarget, type ResolveAddresses } from "./public-url";
import { decodeHTML } from "entities";

function usableTitle(value: string) {
  const title = decodeHTML(value)
    // oxlint-disable-next-line eslint/no-control-regex -- Strip untrusted control and bidi characters from remote page labels.
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (
    !title ||
    /\b(?:sign[ -]?in|log[ -]?in|access denied|not found|just a moment|verify you are human|attention required)\b/i.test(
      title,
    )
  )
    return null;
  return title.length > 200 ? `${title.slice(0, 199)}…` : title;
}

export async function extractPageTitle(html: string): Promise<string | null> {
  let openGraph = "",
    twitter = "",
    title = "";
  await new HTMLRewriter()
    .on("meta", {
      element(element) {
        const key = (
          element.getAttribute("property") ??
          element.getAttribute("name") ??
          ""
        ).toLowerCase();
        const content = element.getAttribute("content") ?? "";
        if (key === "og:title" && !openGraph) openGraph = content;
        if (key === "twitter:title" && !twitter) twitter = content;
      },
    })
    .on("title", {
      text(chunk) {
        title += chunk.text;
      },
    })
    // oxlint-disable-next-line architecture/layer-syntax -- HTMLRewriter uses Response as its parser input, not as an HTTP route response.
    .transform(new Response(html))
    .text();
  return usableTitle(openGraph || twitter || title);
}

function loginDestination(url: URL) {
  return (
    /^(?:accounts|login|auth)\./i.test(url.hostname) ||
    /\/(?:login|signin|sign-in|log-in|sso|auth)(?:\/|$)/i.test(url.pathname)
  );
}

export async function readPublicPageTitle(
  href: string,
  options: {
    resolve?: ResolveAddresses;
    request?: (target: PublicTarget, signal: AbortSignal) => Promise<PageReply>;
    signal?: AbortSignal;
  } = {},
): Promise<string | null> {
  const signal = options.signal ?? AbortSignal.timeout(3000);
  const request = options.request ?? requestPage;
  const load = async () => {
    try {
      for (let redirects = 0; redirects <= 3; redirects++) {
        signal.throwIfAborted();
        const target = await resolvePublicUrl(href, options.resolve);
        if (!target || loginDestination(target.url)) return null;
        signal.throwIfAborted();
        const response = await request(target, signal);
        if ([301, 302, 303, 307, 308].includes(response.status) && response.location) {
          const redirected = new URL(response.location, target.url);
          if (target.url.protocol === "https:" && redirected.protocol !== "https:") return null;
          href = redirected.href;
          continue;
        }
        if (response.status < 200 || response.status >= 300 || !response.html) return null;
        return await extractPageTitle(response.html);
      }
    } catch {
      return null;
    }
    return null;
  };
  if (signal.aborted) return null;
  let stop: () => void = () => {};
  const deadline = new Promise<null>((resolve) => {
    stop = () => resolve(null);
    signal.addEventListener("abort", stop, { once: true });
  });
  try {
    return await Promise.race([load(), deadline]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}
