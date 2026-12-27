import { iconDataUri, pickIcon } from "./server-icon.ts";
import { expect, test } from "bun:test";

const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>").toString("base64");

test("the icon closest to the badge size is picked, and dark-theme icons are skipped", () => {
  const icons = [
    { src: "https://a.example/16.png", sizes: ["16x16"] },
    { src: "https://a.example/dark.svg", mimeType: "image/svg+xml", theme: "dark" as const },
    { src: "https://a.example/128.png", sizes: ["128x128"] },
    { src: "https://a.example/48.png", sizes: ["48x48"] },
  ];
  expect(pickIcon(icons)?.src).toBe("https://a.example/48.png");
  expect(pickIcon([...icons, { src: "https://a.example/any.svg", sizes: ["any"] }])?.src).toBe(
    "https://a.example/any.svg",
  );
  expect(pickIcon([icons[1]!])).toBeUndefined();
});

test("only HTTPS images and image data URIs of a small size become data URIs", async () => {
  const served: string[] = [];
  const fetcher = async (url: string) => {
    served.push(url);
    if (url.endsWith("/page"))
      return new Response("<html>", { headers: { "content-type": "text/html" } });
    if (url.endsWith("/huge.png"))
      return new Response(new Uint8Array(200_000), { headers: { "content-type": "image/png" } });
    return new Response(Buffer.from("png"), { headers: { "content-type": "image/png; q=1" } });
  };
  expect(await iconDataUri({ src: "https://a.example/icon.png" }, fetcher)).toBe(
    `data:image/png;base64,${Buffer.from("png").toString("base64")}`,
  );
  expect(await iconDataUri({ src: "https://a.example/page" }, fetcher)).toBeUndefined();
  expect(await iconDataUri({ src: "https://a.example/huge.png" }, fetcher)).toBeUndefined();
  expect(await iconDataUri({ src: "http://a.example/icon.png" }, fetcher)).toBeUndefined();
  expect(await iconDataUri({ src: "file:///C:/secret.png" }, fetcher)).toBeUndefined();
  expect(served).toEqual([
    "https://a.example/icon.png",
    "https://a.example/page",
    "https://a.example/huge.png",
  ]);
  expect(await iconDataUri({ src: `data:image/svg+xml;base64,${svg}` })).toBe(
    `data:image/svg+xml;base64,${svg}`,
  );
  expect(await iconDataUri({ src: `data:text/html;base64,${svg}` })).toBeUndefined();
});

test("preserve all bytes of a chunked icon exactly at the limit", async () => {
  const bytes = Buffer.alloc(100_000, 5);
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 5));
      controller.enqueue(bytes.subarray(5));
      controller.close();
    },
  });
  const uri = await iconDataUri(
    { src: "https://a.example/chunked" },
    async () => new Response(body, { headers: { "content-type": "image/png" } }),
  );
  expect(uri).toBe(`data:image/png;base64,${bytes.toString("base64")}`);
});

test("stop an unbounded icon at the first chunk over 100,000 bytes", async () => {
  let chunks = 0;
  let cancelled = false;
  const body = new ReadableStream(
    {
      pull(controller) {
        controller.enqueue(new Uint8Array(50_000));
        if (++chunks === 20) controller.close();
      },
      cancel() {
        cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  const uri = await iconDataUri(
    { src: "https://a.example/chunked" },
    async () => new Response(body, { headers: { "content-type": "image/png" } }),
  );
  expect(uri).toBeUndefined();
  expect(chunks).toBe(3);
  expect(cancelled).toBe(true);
});

test("provider and CDN icons are downloaded, but private IPs and URL credentials are not", async () => {
  const served: string[] = [];
  const fetcher = async (url: string) => {
    served.push(url);
    return new Response(Buffer.from("png"), { headers: { "content-type": "image/png" } });
  };
  expect(await iconDataUri({ src: "https://cdn.example/icon.png" }, fetcher)).toBeDefined();
  expect(await iconDataUri({ src: "https://mcp.example/icon.png" }, fetcher)).toBeDefined();
  for (const src of [
    "https://192.168.1.1/x.png",
    "https://127.0.0.1/x.png",
    "https://[::1]/x.png",
    "https://user:password@cdn.example/x.png",
  ])
    expect(await iconDataUri({ src }, fetcher)).toBeUndefined();
  expect(served).toEqual(["https://cdn.example/icon.png", "https://mcp.example/icon.png"]);
});

test("a redirected icon is not followed", async () => {
  // Like fetch: a redirect is followed unless the caller asks for an error.
  const fetcher = async (
    _url: string,
    init: { redirect?: NonNullable<RequestInit["redirect"]> },
  ) => {
    if (init.redirect === "error") throw new TypeError("redirect");
    return new Response(Buffer.from("internal"), { headers: { "content-type": "image/png" } });
  };
  expect(await iconDataUri({ src: "https://a.example/moved.png" }, fetcher)).toBeUndefined();
});
