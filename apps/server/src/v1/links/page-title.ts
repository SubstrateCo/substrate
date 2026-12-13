import type { LinkMetadata } from "@substrate/contracts/urls";

import { requestPage } from "./page-request";
import type { PageReply } from "./page-request";
import { resolvePublicUrl, type PublicTarget, type ResolveAddresses } from "./public-url";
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
  const match = /^\/([\w]+)\/status\/(\d+)\/?$/.exec(url.pathname);
  if (!match) return null;
  const endpoint = new URL("https://publish.twitter.com/oembed");
  endpoint.searchParams.set("url", `https://twitter.com/${match[1]}/status/${match[2]}`);
  endpoint.searchParams.set("omit_script", "true");
  endpoint.searchParams.set("dnt", "true");
  return endpoint.href;
}

async function extractPost(post: z.infer<typeof postMetadata>): Promise<LinkMetadata | null> {
  let text = "";
  await new HTMLRewriter()
    .on("p", {
      text(chunk) {
        text += chunk.text;
      },
    })
    // oxlint-disable-next-line architecture/layer-syntax -- HTMLRewriter uses Response as parser input.
    .transform(new Response(post.html))
    .text();
  const description = cleanText(text);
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
  return (await extractPageMetadata(html)).title;
}

export async function extractPageMetadata(html: string, base?: string): Promise<LinkMetadata> {
  let openGraph = "",
    twitter = "",
    title = "";
  const values = new Map<string, string>();
  await new HTMLRewriter()
    .on("meta", {
      element(element) {
        const key = (
          element.getAttribute("property") ??
          element.getAttribute("name") ??
          ""
        ).toLowerCase();
        const content = element.getAttribute("content") ?? "";
        if (content && !values.has(key)) values.set(key, content);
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
  return {
    title: [openGraph, twitter, title].map(usableTitle).find(Boolean) ?? null,
    description: cleanText(
      values.get("og:description") ||
        values.get("twitter:description") ||
        values.get("description"),
    ),
    siteName: cleanText(values.get("og:site_name"), 80),
    author: cleanText(values.get("author") || values.get("article:author"), 100),
    image: imageUrl(
      values.get("og:image") || values.get("twitter:image") || values.get("twitter:image:src"),
      base,
    ),
  };
}

function cleanText(value: string | undefined, limit = 320) {
  if (!value) return undefined;
  const text = decodeHTML(value)
    // oxlint-disable-next-line eslint/no-control-regex -- Remote metadata must not contain control or bidi characters.
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return undefined;
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function imageUrl(value: string | undefined, base?: string) {
  if (!value) return undefined;
  try {
    const url = new URL(value, base);
    const unsafeAuthority = !!url.username || !!url.password || !!url.port;
    if (url.protocol !== "https:" || unsafeAuthority) return undefined;
    if (
      !url.hostname.includes(".") ||
      /(?:^|\.)(?:localhost|local|internal|home|test|invalid|arpa)$/.test(url.hostname)
    )
      return undefined;
    // Images are public web resources, never literal network addresses.
    if (/^[\d.]+$/.test(url.hostname) || url.hostname.includes(":")) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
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
    request?: (target: PublicTarget, signal: AbortSignal) => Promise<PageReply>;
    signal?: AbortSignal;
  } = {},
): Promise<LinkMetadata | null> {
  const signal = options.signal ?? AbortSignal.timeout(3000);
  const request = options.request ?? requestPage;
  const load = async () => {
    try {
      let embed: "X" | "YouTube" | "Reddit" | undefined;
      for (let redirects = 0; redirects <= 3; redirects++) {
        signal.throwIfAborted();
        let target = await resolvePublicUrl(href, options.resolve);
        if (!target || loginDestination(target.url)) return null;
        const postUrl = postMetadataUrl(target.url);
        const redditUrl = redditMetadataUrl(target.url);
        const metadataUrl = postUrl ?? redditUrl ?? youtubeMetadataUrl(target.url);
        if (metadataUrl) {
          if (postUrl) embed = "X";
          else if (redditUrl) embed = "Reddit";
          else embed = "YouTube";
          target = await resolvePublicUrl(metadataUrl, options.resolve);
          if (!target) return null;
        }
        signal.throwIfAborted();
        const response = await request(target, signal);
        if ([301, 302, 303, 307, 308].includes(response.status) && response.location) {
          const redirected = new URL(response.location, target.url);
          if (target.url.protocol === "https:" && redirected.protocol !== "https:") return null;
          href = redirected.href;
          continue;
        }
        if (response.status < 200 || response.status >= 300) return null;
        if (embed === "X") {
          const post = postMetadata.safeParse(response.json);
          return post.success ? await extractPost(post.data) : null;
        }
        if (embed) {
          const metadata = titledEmbed.safeParse(response.json);
          if (!metadata.success) return null;
          const title = usableTitle(metadata.data.title);
          return title
            ? {
                title,
                siteName: embed,
                author: cleanText(metadata.data.author_name, 100),
                image: imageUrl(metadata.data.thumbnail_url),
              }
            : null;
        }
        if (!response.html) return null;
        return await extractPageMetadata(response.html, target.url.href);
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
