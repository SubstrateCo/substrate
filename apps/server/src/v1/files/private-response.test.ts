import { publicFailure } from "@substrate/contracts/result";

import { privateFileResponse, privateRedirectResponse } from "./private-response";
import { expect, test } from "bun:test";
import { Hono } from "hono";

const app = new Hono().get("/", (c) =>
  privateFileResponse(c, new TextEncoder().encode("0123456789"), {
    disposition: "attachment",
    type: "application/octet-stream",
  }),
);

test("private redirects preserve the storage location and prevent caching", async () => {
  const redirects = new Hono().get("/", (c) =>
    privateRedirectResponse(c, { success: true, data: { url: "https://storage.test/file" } }),
  );
  const response = await redirects.request("/");
  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toBe("https://storage.test/file");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("vary")).toBe("Cookie");
});

test.each([
  ["FORBIDDEN", 403],
  ["NOT_FOUND", 404],
  ["SERVICE_UNAVAILABLE", 503],
] as const)("private redirects preserve %s failures without a location", async (code, status) => {
  const result = publicFailure(code, "File unavailable.");
  const redirects = new Hono().get("/", (c) => privateRedirectResponse(c, result));
  const response = await redirects.request("/");
  expect(response.status).toBe(status);
  expect(response.headers.get("location")).toBeNull();
  expect(response.headers.get("cache-control")).toBeNull();
  expect(await response.json()).toEqual(result);
});

test("private files advertise seekable bytes and their full length", async () => {
  const response = await app.request("/");
  expect(response.status).toBe(200);
  expect(response.headers.get("accept-ranges")).toBe("bytes");
  expect(response.headers.get("content-length")).toBe("10");
  expect(await response.text()).toBe("0123456789");
});

test.each([
  ["bytes=4-6", "bytes 4-6/10", "456"],
  ["bytes=7-", "bytes 7-9/10", "789"],
  ["bytes=-3", "bytes 7-9/10", "789"],
  ["bytes=8-99", "bytes 8-9/10", "89"],
  ["bytes=-99", "bytes 0-9/10", "0123456789"],
])(
  "private files serve %s without losing private response headers",
  async (range, contentRange, body) => {
    const response = await app.request("/", { headers: { Range: range } });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(contentRange);
    expect(response.headers.get("content-length")).toBe(String(body.length));
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toBe("Cookie");
    expect(response.headers.get("content-disposition")).toBe("attachment");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toBe(body);
  },
);

test.each(["bytes=10-", "bytes=-0"])("private files reject unsatisfiable %s", async (range) => {
  const response = await app.request("/", { headers: { Range: range } });
  expect(response.status).toBe(416);
  expect(response.headers.get("content-range")).toBe("bytes */10");
  expect(await response.text()).toBe("");
});

test.each(["bytes=6-4", "bytes=-", "bytes=no", "items=1-2", "bytes=0-1,4-5"])(
  "private files ignore malformed or unsupported range %s",
  async (range) => {
    const response = await app.request("/", { headers: { Range: range } });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-range")).toBeNull();
    expect(await response.text()).toBe("0123456789");
  },
);

test("private files send the full representation when If-Range cannot be validated", async () => {
  const response = await app.request("/", {
    headers: { Range: "bytes=4-", "If-Range": '"old-version"' },
  });
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("0123456789");
});
