import { extractPageTitle, readPublicPageTitle } from "./page-title";
import { expect, test } from "bun:test";

test("prefers Open Graph over a generic document title and decodes entities", async () => {
  expect(
    await extractPageTitle(`<html><head><title>Site</title>
    <meta content="Release &amp; rollout &#x1f680;" property="og:title">
    </head></html>`),
  ).toBe("Release & rollout 🚀");
});

test("falls back to Twitter metadata and then the page title", async () => {
  expect(await extractPageTitle('<meta name="twitter:title" content="Launch plan">')).toBe(
    "Launch plan",
  );
  expect(await extractPageTitle("<title>  Launch\n  plan  </title>")).toBe("Launch plan");
  expect(await extractPageTitle("<body>No title here</body>")).toBeNull();
});

test("does not replace a useful label with a sign-in, blocked, or error title", async () => {
  for (const title of [
    "Sign in - Google Accounts",
    "Notion – Log in",
    "Just a moment...",
    "Access denied",
    "404 Not Found",
  ]) {
    expect(await extractPageTitle(`<title>${title}</title>`)).toBeNull();
  }
});

test("bounds an untrusted title and removes control and bidi characters", async () => {
  const title = await extractPageTitle(`<title>Launch\u202e\u0001 ${"x".repeat(500)}</title>`);
  expect(title).toStartWith("Launch ");
  expect(title?.length).toBeLessThanOrEqual(200);
});

test("checks every redirect and never sends HTTP to a private destination", async () => {
  const requested: string[] = [];
  const title = await readPublicPageTitle("https://example.com/shared", {
    resolve: async (hostname) => [
      { address: hostname === "example.com" ? "8.8.8.8" : "10.0.0.1", family: 4 },
    ],
    request: async (target) => {
      requested.push(target.url.href);
      return { status: 302, location: "http://metadata.example.org/secret" };
    },
  });
  expect(title).toBeNull();
  expect(requested).toEqual(["https://example.com/shared"]);
});

test("keeps the checked address and does not follow sign-in redirects", async () => {
  const addresses: string[] = [];
  const title = await readPublicPageTitle("https://example.com/shared", {
    resolve: async () => [{ address: "8.8.8.8", family: 4 }],
    request: async (target) => {
      addresses.push(target.address.address);
      return { status: 302, location: "https://example.com/login" };
    },
  });
  expect(title).toBeNull();
  expect(addresses).toEqual(["8.8.8.8"]);
});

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

test("the overall deadline includes DNS and cannot cause a later HTTP request", async () => {
  const controller = new AbortController();
  let requested = false;
  const pending = readPublicPageTitle("https://example.com/", {
    signal: controller.signal,
    resolve: () => new Promise(() => {}),
    request: async () => {
      requested = true;
      return { status: 200, html: "<title>Too late</title>" };
    },
  });
  controller.abort();
  expect(await pending).toBeNull();
  expect(requested).toBe(false);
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
