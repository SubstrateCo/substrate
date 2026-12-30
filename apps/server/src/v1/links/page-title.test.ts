import {
  extractPageMetadata,
  extractPageTitle,
  readPublicPageMetadata,
  readPublicPageTitle,
} from "./page-title";
import { expect, test } from "bun:test";

test("extracts bounded OG metadata and resolves relative images without accepting unsafe schemes", () => {
  expect(
    extractPageMetadata(
      `<title>Fallback</title>
    <meta property="og:title" content="Launch &amp; learn">
    <meta property="og:description" content="A better workspace">
    <meta property="og:site_name" content="Journal">
    <meta property="og:image" content="/cover.jpg">
    <meta name="author" content="Ada">`,
      "https://example.com/story",
    ),
  ).toEqual({
    title: "Launch & learn",
    description: "A better workspace",
    siteName: "Journal",
    author: "Ada",
    image: "https://example.com/cover.jpg",
  });
  for (const image of [
    "javascript:alert(1)",
    "https://127.0.0.1/a",
    "https://localhost/a",
    "https://service.internal./a",
    "https://private.onion/a",
    "https://u:p@example.com/a",
  ]) {
    expect(
      extractPageMetadata(`<meta property="og:image" content="${image}">`).image,
    ).toBeUndefined();
  }
  expect(
    extractPageTitle('<meta property="og:title" content="Sign in"><title>Useful title</title>'),
  ).toBe("Useful title");
});

test("Reddit share links fetch post metadata without forwarding share parameters", async () => {
  const share = "https://www.reddit.com/r/tech_x/s/PwpyU7TAxj";
  const post = "https://www.reddit.com/r/tech_x/comments/1yfsdk8/";
  const result = await readPublicPageMetadata(share, {
    resolve: async () => [{ address: "8.8.8.8", family: 4 }],
    request: async ({ url }) => {
      if (url.href === share)
        return { status: 301, location: `${post}smart_mattress/?share_id=private` };
      if (
        url.origin === "https://www.reddit.com" &&
        url.pathname === "/oembed" &&
        url.searchParams.get("url") === post
      )
        return { status: 200, json: { title: "Sleep &amp; technology", author_name: "Ada" } };
      return { status: 200, html: "<title>Reddit</title>" };
    },
  });
  expect(result).toEqual({ title: "Sleep & technology", author: "Ada", siteName: "Reddit" });
});

test("Amazon product previews use product metadata instead of the storefront page title", () => {
  expect(
    extractPageMetadata(
      `<title>Samsung SSD : Amazon.ca: Electronics</title>
      <meta name="title" content="Samsung 9100 PRO &amp; heatsink">
      <meta name="description" content="1 TB internal SSD">
      <img id="landingImage" src="https://m.media-amazon.com/images/I/small.jpg"
        data-old-hires="https://m.media-amazon.com/images/I/product.jpg">`,
      "https://www.amazon.ca/dp/B0TEST1234",
    ),
  ).toMatchObject({
    title: "Samsung 9100 PRO & heatsink",
    description: "1 TB internal SSD",
    siteName: "Amazon",
    image: "https://m.media-amazon.com/images/I/product.jpg",
  });
});

test("Amazon product fields are scoped to Amazon and keep image URL checks", () => {
  const html = `<title>Store page</title><span id="productTitle"> Product &amp; accessories </span>
    <img id="landingImage" src="https://127.0.0.1/private">`;
  expect(extractPageMetadata(html, "https://amazon.com/dp/B0TEST1234")).toMatchObject({
    title: "Product & accessories",
    siteName: "Amazon",
    image: undefined,
  });
  expect(extractPageMetadata(html, "https://amazon.com.evil.test/product")).toMatchObject({
    title: "Store page",
    siteName: undefined,
    image: undefined,
  });
});

test("Amazon short links resolve to product previews", async () => {
  const result = await readPublicPageMetadata("https://a.co/shared", {
    resolve: async () => [{ address: "8.8.8.8", family: 4 }],
    request: async ({ url }) =>
      url.hostname === "a.co"
        ? { status: 302, location: "https://www.amazon.ca/dp/B0TEST1234" }
        : {
            status: 200,
            html: `<title>Amazon.ca</title><span id="productTitle">Samsung SSD</span>
              <img id="landingImage" src="https://m.media-amazon.com/images/I/product.jpg">`,
          },
  });
  expect(result).toMatchObject({
    title: "Samsung SSD",
    siteName: "Amazon",
    image: "https://m.media-amazon.com/images/I/product.jpg",
  });
});

test("YouTube metadata includes the channel and thumbnail", async () => {
  expect(
    await readPublicPageMetadata("https://youtu.be/dQw4w9WgXcQ", {
      resolve: async () => [{ address: "8.8.8.8", family: 4 }],
      request: async () => ({
        status: 200,
        json: {
          title: "Designing a calmer workspace",
          author_name: "Design studio",
          thumbnail_url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
        },
      }),
    }),
  ).toEqual({
    title: "Designing a calmer workspace",
    author: "Design studio",
    siteName: "YouTube",
    image: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
  });
});

test("X posts use public oEmbed text, never render remote embed HTML", async () => {
  const requests: string[] = [];
  const result = await readPublicPageMetadata("https://x.com/ada/status/12345?s=20", {
    resolve: async () => [{ address: "8.8.8.8", family: 4 }],
    request: async (target) => {
      requests.push(target.url.href);
      return {
        status: 200,
        json: {
          author_name: "Ada",
          author_url: "https://twitter.com/ada",
          html: "<blockquote><p>Small details &amp; better defaults.</p>— Ada</blockquote><script>bad()</script>",
        },
      };
    },
  });
  expect(result).toEqual({
    title: "Post by Ada",
    author: "Ada",
    authorUrl: "https://x.com/ada",
    siteName: "X",
    description: "Small details & better defaults.",
  });
  expect(requests).toEqual([
    "https://publish.twitter.com/oembed?url=https%3A%2F%2Ftwitter.com%2Fada%2Fstatus%2F12345&omit_script=true&dnt=true",
  ]);
});

test("X photo links show the parent post caption without its media shortcut", async () => {
  const result = await readPublicPageMetadata("https://x.com/ada/status/123/photo/6", {
    resolve: async () => [{ address: "8.8.8.8", family: 4 }],
    request: async ({ url }) =>
      url.searchParams.get("url") === "https://twitter.com/ada/status/123"
        ? {
            status: 200,
            json: {
              author_name: "Ada",
              html: '<p>Six photos <a href="https://t.co/abc">pic.twitter.com/abc</a></p>',
            },
          }
        : { status: 200, html: "<title>X</title>" },
  });
  expect(result).toMatchObject({ author: "Ada", description: "Six photos" });
});

test("X link-only posts use the public status card and keep the post author", async () => {
  const href = "https://x.com/ada/status/123";
  const result = await readPublicPageMetadata(href, {
    resolve: async () => [{ address: "8.8.8.8", family: 4 }],
    request: async ({ url }) => {
      if (url.hostname === "publish.twitter.com")
        return { status: 301, location: "https://publish.x.com/oembed" };
      if (url.href === href)
        return {
          status: 200,
          html: '<meta property="og:description" content="An article &amp; notes">',
        };
      return {
        status: 200,
        json: {
          author_name: "Ada",
          html: '<p><a href="https://t.co/abc">https://t.co/abc</a></p>',
        },
      };
    },
  });
  expect(result).toMatchObject({ author: "Ada", description: "An article & notes" });
});

test("X metadata refuses external author destinations and unavailable post bodies", async () => {
  for (const author_url of [
    "https://evil.example/ada",
    "https://x.com@evil.example/ada",
    "javascript:alert(1)",
  ]) {
    const metadata = await readPublicPageMetadata("https://x.com/ada/status/1", {
      resolve: async () => [{ address: "8.8.8.8", family: 4 }],
      request: async () => ({
        status: 200,
        json: { html: "<p>Public post</p>", author_name: "Ada", author_url },
      }),
    });
    expect(metadata?.authorUrl).toBeUndefined();
    expect(metadata?.description).toBe("Public post");
  }
  expect(
    await readPublicPageMetadata("https://x.com/ada/status/1", {
      resolve: async () => [{ address: "8.8.8.8", family: 4 }],
      request: async () => ({ status: 404, json: { html: "<p>Unavailable</p>" } }),
    }),
  ).toBeNull();
});

test("prefers Open Graph over a generic document title and decodes entities", () => {
  expect(
    extractPageTitle(`<html><head><title>Site</title>
    <meta content="Release &amp; rollout &#x1f680;" property="og:title">
    </head></html>`),
  ).toBe("Release & rollout 🚀");
});

test("falls back to Twitter metadata and then the page title", () => {
  expect(extractPageTitle('<meta name="twitter:title" content="Launch plan">')).toBe("Launch plan");
  expect(extractPageTitle("<title>  Launch\n  plan  </title>")).toBe("Launch plan");
  expect(extractPageTitle("<body>No title here</body>")).toBeNull();
});

test("uses the first nonempty title metadata and does not replace a blocked first value", () => {
  expect(
    extractPageTitle(`<meta property="og:title" content="">
      <meta property="og:title" content="First title">
      <meta property="og:title" content="Later title">`),
  ).toBe("First title");
  expect(
    extractPageTitle(`<meta property="og:title" content="Sign in">
      <meta property="og:title" content="Later title">
      <meta name="twitter:title" content="">
      <meta name="twitter:title" content="Twitter title">
      <meta name="twitter:title" content="Later Twitter title">
      <title>Document title</title>`),
  ).toBe("Twitter title");
});

test("does not replace a useful label with a sign-in, blocked, or error title", () => {
  for (const title of [
    "Sign in - Google Accounts",
    "Notion – Log in",
    "Just a moment...",
    "Access denied",
    "404 Not Found",
  ]) {
    expect(extractPageTitle(`<title>${title}</title>`)).toBeNull();
  }
});

test("bounds an untrusted title and removes control and bidi characters", () => {
  const title = extractPageTitle(`<title>Launch\u202e\u0001 ${"x".repeat(500)}</title>`);
  expect(title).toStartWith("Launch ");
  expect(title?.length).toBeLessThanOrEqual(200);
});

test.each([
  ["title", "og:title", 200],
  ["description", "og:description", 320],
  ["siteName", "og:site_name", 80],
  ["author", "author", 100],
] as const)("metadata preserves Unicode at the %s limit", (field, name, limit) => {
  for (const [input, expected] of [
    [`${"a".repeat(limit - 2)}😀x`, `${"a".repeat(limit - 2)}…`],
    [`${"a".repeat(limit - 3)}😀xx`, `${"a".repeat(limit - 3)}😀…`],
    [`${"a".repeat(limit - 2)}😀`, `${"a".repeat(limit - 2)}😀`],
    ["a".repeat(limit + 1), `${"a".repeat(limit - 1)}…`],
    ["Notes 😀", "Notes 😀"],
  ]) {
    expect(extractPageMetadata(`<meta name="${name}" content="${input}">`)[field]).toBe(expected);
  }
});

test("checks every redirect and never sends HTTP to a private destination", async () => {
  const requested: string[] = [];
  const title = await readPublicPageTitle("https://example.com/shared", {
    resolve: async (hostname) => [
      { address: hostname === "example.com" ? "8.8.8.8" : "10.0.0.1", family: 4 },
    ],
    request: async (target) => {
      requested.push(target.url.href);
      return { status: 302, location: "https://metadata.example.org/secret" };
    },
  });
  expect(title).toBeNull();
  expect(requested).toEqual(["https://example.com/shared"]);
});

test.each(["https://example.com/login", "http://example.com/plain"])(
  "keeps the checked address and refuses redirects to %s",
  async (location) => {
    const addresses: string[] = [];
    const title = await readPublicPageTitle("https://example.com/shared", {
      resolve: async () => [{ address: "8.8.8.8", family: 4 }],
      request: async (target) => {
        addresses.push(target.address.address);
        return { status: 302, location };
      },
    });
    expect(title).toBeNull();
    expect(addresses).toEqual(["8.8.8.8"]);
  },
);

test("ignores unsuccessful pages and follows a bounded public redirect", async () => {
  const options = {
    resolve: async () => [{ address: "8.8.8.8", family: 4 }],
    request: async (target: { url: URL }) =>
      target.url.pathname === "/old"
        ? { status: 301, location: "/new" }
        : { status: 200, html: "<title>Public release notes</title>" },
  };
  expect(await readPublicPageTitle("https://example.com/old", options)).toBe(
    "Public release notes",
  );
  expect(
    await readPublicPageTitle("https://example.com/error", {
      ...options,
      request: async () => ({ status: 404, html: "<title>Missing document</title>" }),
    }),
  ).toBeNull();
  let requests = 0;
  expect(
    await readPublicPageTitle("https://example.com/loop", {
      ...options,
      request: async () => {
        requests++;
        return { status: 302, location: "/loop" };
      },
    }),
  ).toBeNull();
  expect(requests).toBeLessThanOrEqual(4);
});

test("cancellation during DNS prevents late oEmbed lookups and HTTP requests", async () => {
  const controller = new AbortController();
  const addresses = Promise.withResolvers<{ address: string; family: number }[]>();
  const hosts: string[] = [];
  let requested = false;
  const pending = readPublicPageTitle("https://youtu.be/dQw4w9WgXcQ", {
    signal: controller.signal,
    resolve: (host) => {
      hosts.push(host);
      return addresses.promise;
    },
    request: async () => {
      requested = true;
      return { status: 200, html: "<title>Too late</title>" };
    },
  });
  controller.abort();
  expect(await pending).toBeNull();
  addresses.resolve([{ address: "8.8.8.8", family: 4 }]);
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(hosts).toEqual(["youtu.be"]);
  expect(requested).toBe(false);
});

test("the deadline still aborts HTTP with a live caller signal", async () => {
  const controller = new AbortController();
  const started = Promise.withResolvers<AbortSignal>();
  const pending = readPublicPageTitle("https://example.com/", {
    signal: controller.signal,
    resolve: async () => [{ address: "8.8.8.8", family: 4 }],
    request: (_, signal) => {
      started.resolve(signal);
      return new Promise(() => {});
    },
  });
  const signal = await started.promise;
  expect(await pending).toBeNull();
  expect(signal.aborted).toBe(true);
  expect(controller.signal.aborted).toBe(false);
});

test("loads YouTube video titles through oEmbed instead of the watch page", async () => {
  for (const href of [
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30",
    "https://youtu.be/dQw4w9WgXcQ?si=shared",
    "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://youtube.com/shorts/dQw4w9WgXcQ",
    "https://www.youtube.com/live/dQw4w9WgXcQ",
    "https://www.youtube.com/embed/dQw4w9WgXcQ",
  ]) {
    const requested: string[] = [];
    const title = await readPublicPageTitle(href, {
      resolve: async () => [{ address: "8.8.8.8", family: 4 }],
      request: async (target) => {
        requested.push(target.url.href);
        return target.url.pathname === "/oembed"
          ? { status: 200, json: { title: "  Video\u202e title  ", html: "<iframe></iframe>" } }
          : { status: 200, html: "<title>YouTube</title>" };
      },
    });
    expect(title).toBe("Video title");
    expect(requested).toEqual([
      "https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ&format=json",
    ]);
  }
});

test("keeps non-video and lookalike YouTube URLs on the normal HTML path", async () => {
  for (const href of [
    "https://www.youtube.com/@channel",
    "https://www.youtube.com/playlist?list=PL123",
    "https://www.youtube.com/watch?v=invalid",
    "https://youtube.com.example.org/watch?v=dQw4w9WgXcQ",
  ]) {
    const requested: string[] = [];
    expect(
      await readPublicPageTitle(href, {
        resolve: async () => [{ address: "8.8.8.8", family: 4 }],
        request: async (target) => {
          requested.push(target.url.href);
          return { status: 200, html: "<title>Page title</title>" };
        },
      }),
    ).toBe("Page title");
    expect(requested).toEqual([href]);
  }
});

test("YouTube metadata rejects missing titles, unavailable videos, and private addresses", async () => {
  const href = "https://youtu.be/dQw4w9WgXcQ";
  for (const reply of [
    { status: 200, json: { title: 42 } },
    { status: 200, json: null },
    { status: 200, json: { title: "" } },
    { status: 404, json: { title: "Unavailable" } },
  ]) {
    expect(
      await readPublicPageTitle(href, {
        resolve: async () => [{ address: "8.8.8.8", family: 4 }],
        request: async () => reply,
      }),
    ).toBeNull();
  }
  const requested: string[] = [];
  expect(
    await readPublicPageTitle(href, {
      resolve: async (host) => [
        { address: host === "www.youtube.com" ? "10.0.0.1" : "8.8.8.8", family: 4 },
      ],
      request: async (target) => {
        requested.push(target.url.href);
        return { status: 200, json: { title: "Must not load" } };
      },
    }),
  ).toBeNull();
  expect(requested).toEqual([]);
});
