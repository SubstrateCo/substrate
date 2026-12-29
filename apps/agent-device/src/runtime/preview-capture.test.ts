import { configuredPreviewCapture, createHttpPreviewCapture } from "./preview-capture.ts";
import { expect, test } from "bun:test";

const token = "a".repeat(43);
test("standalone preview is absent, while configured native captures validate frames and strip inherited secrets", async () => {
  expect(configuredPreviewCapture({})).toBeUndefined();
  const environment: NodeJS.ProcessEnv = {
    SUBSTRATE_PREVIEW_CALLBACK_URL: "http://127.0.0.1:12345/capture",
    SUBSTRATE_PREVIEW_CALLBACK_TOKEN: token,
  };
  expect(configuredPreviewCapture(environment)).toBeFunction();
  expect(environment).toEqual({});
  const frame = { jpeg: "aW1hZ2U=", width: 1120, height: 760, contentHeight: 50, issues: [] };
  const requests: Request[] = [];
  const inits: RequestInit[] = [];
  const capture = createHttpPreviewCapture({
    url: "http://127.0.0.1:12345/capture",
    token,
    fetch: async (url, init) => {
      inits.push(init);
      requests.push(new Request(url, init));
      return Response.json(frame);
    },
  });
  const options = {
    root: { type: "Text" as const, props: { text: "Hello" }, children: [] },
    viewport: "desktop" as const,
    theme: "light" as const,
  };
  expect(await capture(options)).toEqual(frame);
  expect(requests[0]!.headers.get("authorization")).toBe(`Bearer ${token}`);
  expect(inits[0]!.credentials).toBe("omit");
  expect(inits[0]!.redirect).toBe("error");
  expect(await requests[0]!.json()).toEqual(options);
});

test("callback configuration rejects remote hosts, credentials, redirects and incomplete secrets", () => {
  for (const url of [
    "https://127.0.0.1:123/capture",
    "http://localhost:123/capture",
    "http://attacker.example:123/capture",
    "http://user@127.0.0.1:123/capture",
    "http://127.0.0.1:123/capture?redirect=1",
  ])
    expect(() => createHttpPreviewCapture({ url, token })).toThrow();
  expect(() =>
    configuredPreviewCapture({ SUBSTRATE_PREVIEW_CALLBACK_URL: "http://127.0.0.1:123/capture" }),
  ).toThrow();
});
