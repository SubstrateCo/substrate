import { recognizeUrl, type LinkMetadata } from "@substrate/contracts/urls";

import { requestPage } from "./page-request";
import type { PageReply } from "./page-request";
import {
  publicWebUrl,
  resolvePublicUrlEffect,
  type PublicTarget,
  type ResolveAddresses,
} from "./public-url";
import { Effect, Exit } from "effect";
import { decodeHTML } from "entities";
import { z } from "zod";

const titledEmbed = z.object({
  title: z.string(),
  author_name: z.string().optional(),
  thumbnail_url: z.string().optional(),
});
const postMetadata = z.object({
  html: z.string().max(64_000),
  author_name: z.string().optional(),
  author_url: z.string().optional(),
});

function postAuthorUrl(value?: string) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    const safeHost = ["x.com", "www.x.com", "twitter.com", "www.twitter.com"].includes(
      url.hostname,
    );
    if (!safeHost || url.username || url.password) return undefined;
    const handle = /^\/(\w+)\/?$/.exec(url.pathname)?.[1];
    return handle ? `https://x.com/${handle}` : undefined;
  } catch {
    return undefined;
  }
}

function postMetadataUrl(url: URL) {
  if (!["x.com", "www.x.com", "twitter.com", "www.twitter.com"].includes(url.hostname)) return null;
  const match = /^\/(\w+)\/status\/(\d+)(?:\/(?:photo|video)\/\d+)?\/?$/.exec(url.pathname);
  if (!match) return null;
  const endpoint = new URL("https://publish.twitter.com/oembed");
  endpoint.searchParams.set("url", `https://twitter.com/${match[1]}/status/${match[2]}`);
  endpoint.searchParams.set("omit_script", "true");
  endpoint.searchParams.set("dnt", "true");
  return endpoint.href;
}

function extractPost(post: z.infer<typeof postMetadata>): LinkMetadata | null {
  let text = "";
  new HTMLRewriter()
    .on("p", {
      text(chunk) {
        text += chunk.text;
      },
    })
    .transform(post.html);
  const description = cleanText(text.replace(/\s+pic\.twitter\.com\/\w+\s*$/, ""));
  if (!description) return null;
  const author = cleanText(post.author_name, 100);
  return {
    title: author ? `Post by ${author}` : "Post on X",
    description,
    author,
    authorUrl: postAuthorUrl(post.author_url),
    siteName: "X",
  };
}

function redditMetadataUrl(url: URL) {
  if (!["reddit.com", "www.reddit.com", "old.reddit.com"].includes(url.hostname)) return null;
  const path = /^\/r\/[\w]+\/comments\/[a-z0-9]+(?=\/|$)/i.exec(url.pathname)?.[0];
  if (!path) return null;
  const endpoint = new URL("https://www.reddit.com/oembed");
  endpoint.searchParams.set("url", `https://www.reddit.com${path}/`);
  return endpoint.href;
}

function youtubeMetadataUrl(url: URL) {
  const host = url.hostname.toLowerCase();
  if (!["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"].includes(host)) return null;
  const path = url.pathname.split("/").filter(Boolean);
  let id: string | null | undefined;
  if (host === "youtu.be") id = path[0];
  else if (url.pathname === "/watch") id = url.searchParams.get("v");
  else if (["shorts", "live", "embed"].includes(path[0] ?? "")) id = path[1];
  if (!id || !/^[\w-]{11}$/.test(id)) return null;
  const endpoint = new URL("https://www.youtube.com/oembed");
  endpoint.searchParams.set("url", `https://www.youtube.com/watch?v=${id}`);
  endpoint.searchParams.set("format", "json");
  return endpoint.href;
}

function normalizeText(value: string) {
  return decodeHTML(value)
    .replace(/[\p{Cc}\u200b-\u200f\u202a-\u202e\u2066-\u2069]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function usableTitle(value = "") {
  const title = normalizeText(value);
  if (
    !title ||
    /\b(?:sign[ -]?in|log[ -]?in|access denied|not found|just a moment|verify you are human|attention required)\b/i.test(
      title,
    )
  )
    return null;
  return title.length > 200 ? `${title.slice(0, 199).replace(/[\uD800-\uDBFF]$/u, "")}…` : title;
}

export function extractPageTitle(html: string) {
  return extractPageMetadata(html).title;
}

export function extractPageMetadata(html: string, base?: string): LinkMetadata {
  let title = "";
  let productTitle = "";
  let productImage: string | undefined;
  const amazon = !!base && recognizeUrl(base)?.provider === "amazon";
  const values = new Map<string, string>();
  new HTMLRewriter()
    .on("meta", {
      element(element) {
        const key = (
          element.getAttribute("property") ??
          element.getAttribute("name") ??
          ""
        ).toLowerCase();
        const content = element.getAttribute("content") ?? "";
        if (content && !values.has(key)) values.set(key, content);
      },
    })
    .on("title", {
      text(chunk) {
        title += chunk.text;
      },
    })
    .on("#productTitle", {
      text(chunk) {
        if (amazon) productTitle += chunk.text;
      },
    })
    .on("#landingImage", {
      element(element) {
        if (amazon)
          productImage =
            imageUrl(element.getAttribute("data-old-hires") ?? undefined, base) ??
            imageUrl(element.getAttribute("src") ?? undefined, base);
      },
    })
    .transform(html);
  return {
    title:
      [
        values.get("og:title"),
        values.get("twitter:title"),
        ...(amazon ? [productTitle, values.get("title")] : []),
        title,
      ]
        .map(usableTitle)
        .find(Boolean) ?? null,
    description: cleanText(
      values.get("og:description") ||
        values.get("twitter:description") ||
        values.get("description"),
    ),
    siteName: cleanText(values.get("og:site_name"), 80) ?? (amazon ? "Amazon" : undefined),
    author: cleanText(values.get("author") || values.get("article:author"), 100),
    image:
      imageUrl(
        values.get("og:image") || values.get("twitter:image") || values.get("twitter:image:src"),
        base,
      ) ?? productImage,
  };
}

function cleanText(value: string | undefined, limit = 320) {
  if (!value) return undefined;
  const text = normalizeText(value);
  if (!text) return undefined;
  return text.length > limit
    ? `${text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/u, "")}…`
    : text;
}

function imageUrl(value: string | undefined, base?: string) {
  if (!value) return undefined;
  const url = publicWebUrl(value, base);
  return url?.protocol === "https:" ? url.href : undefined;
}

function loginDestination(url: URL) {
  return (
    /^(?:accounts|login|auth)\./i.test(url.hostname) ||
    /\/(?:login|signin|sign-in|log-in|sso|auth)(?:\/|$)/i.test(url.pathname)
  );
}

export async function readPublicPageTitle(
  href: string,
  options: Parameters<typeof readPublicPageMetadata>[1] = {},
): Promise<string | null> {
  return (await readPublicPageMetadata(href, options))?.title ?? null;
}

export async function readPublicPageMetadata(
  href: string,
  options: {
    resolve?: ResolveAddresses;
    request?: typeof requestPage;
    signal?: AbortSignal;
  } = {},
): Promise<LinkMetadata | null> {
  if (options.signal?.aborted) return null;
  const request = options.request ?? requestPage;
  const load = Effect.gen(function* () {
    let embed: { site: "X"; post: PublicTarget } | { site: "YouTube" | "Reddit" } | undefined;
    for (let redirects = 0; redirects <= 3; redirects++) {
      const page = yield* resolvePublicUrlEffect(href, options.resolve);
      if (!page || loginDestination(page.url)) return null;
      const postUrl = postMetadataUrl(page.url);
      const redditUrl = redditMetadataUrl(page.url);
      const metadataUrl = postUrl ?? redditUrl ?? youtubeMetadataUrl(page.url);
      const target = metadataUrl
        ? yield* resolvePublicUrlEffect(metadataUrl, options.resolve)
        : page;
      if (!target) return null;
      if (metadataUrl) {
        if (postUrl) embed = { site: "X", post: page };
        else embed = { site: redditUrl ? "Reddit" : "YouTube" };
      }
      const response: PageReply = yield* Effect.tryPromise({
        try: (signal) => request(target, signal),
        catch: () => null,
      });
      if ([301, 302, 303, 307, 308].includes(response.status) && response.location) {
        const redirected = URL.parse(response.location, target.url);
        if (!redirected) return null;
        if (target.url.protocol === "https:" && redirected.protocol !== "https:") return null;
        href = redirected.href;
        continue;
      }
      if (response.status < 200 || response.status >= 300) return null;
      if (embed?.site === "X") {
        const statusPage = embed.post;
        const post = postMetadata.safeParse(response.json);
        const metadata = post.success ? extractPost(post.data) : null;
        if (!metadata || !/^https:\/\/t\.co\/\w+$/.test(metadata.description ?? ""))
          return metadata;

        // Article posts expose only a short link in oEmbed. Read the checked status page
        // in X's card format without following the short link or any redirects.
        const card = yield* Effect.tryPromise({
          try: (signal) => request(statusPage, signal, true),
          catch: () => null,
        }).pipe(Effect.orElseSucceed(() => null));
        const description =
          card?.status === 200 && card.html
            ? extractPageMetadata(card.html).description
            : undefined;
        return { ...metadata, description: description ?? "View post on X" };
      }
      if (embed) {
        const metadata = titledEmbed.safeParse(response.json);
        if (!metadata.success) return null;
        const title = usableTitle(metadata.data.title);
        return title
          ? {
              title,
              siteName: embed.site,
              author: cleanText(metadata.data.author_name, 100),
              image: imageUrl(metadata.data.thumbnail_url),
            }
          : null;
      }
      if (!response.html) return null;
      return extractPageMetadata(response.html, target.url.href);
    }
    return null;
  });
  const exit = await Effect.runPromiseExit(Effect.timeout(load, 3000), { signal: options.signal });
  return Exit.isSuccess(exit) ? exit.value : null;
}
