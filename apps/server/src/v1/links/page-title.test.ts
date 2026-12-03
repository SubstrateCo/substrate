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
