import { failure, success } from "@substrate/contracts/result";

import { createTestScopes } from "../../../test-support";
import { createPictureRoutes } from "./routes";
import { createPictureService, type PictureService } from "./service";
import { expect, mock, test } from "bun:test";

test("picture uploads accept multipart bytes and return the URL without saving a profile", async () => {
  const app = createPictureRoutes(
    {
      upload: async (_headers, purpose, file) =>
        success({ url: `${purpose}:${file.contentType}:${new TextDecoder().decode(file.bytes)}` }),
      content: async () => failure("NOT_FOUND", "Not found."),
      bytes: async () => failure("NOT_FOUND", "Not found."),
    },
    createTestScopes(),
  );
  const form = new FormData();
  form.set("file", new File(["pixels"], "image.png", { type: "image/png" }));
  const response = await app.request("/avatar", { method: "POST", body: form });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    success: true,
    data: { url: "avatar:image/png:pixels" },
  });
});

test("anonymous picture uploads are rejected before the form is parsed", async () => {
  const upload = mock<PictureService["upload"]>(async () => success({ url: "unused" }));
  const app = createPictureRoutes(
    {
      upload,
      content: async () => failure("NOT_FOUND", "Not found."),
      bytes: async () => failure("NOT_FOUND", "Not found."),
    },
    createTestScopes({
      api: { getSession: async () => null, getActiveMemberRole: async () => ({ role: "owner" }) },
    }),
  );
  const response = await app.request("/avatar", {
    method: "POST",
    headers: { "content-type": "multipart/form-data; boundary=x" },
    body: "not a form",
  });
  expect(await response.json()).toMatchObject({
    success: false,
    error: { code: "UNAUTHENTICATED" },
  });
  expect(upload).not.toHaveBeenCalled();
});

test("picture content redirects only after authorization and is not cached", async () => {
  let allowed = true;
  const service: PictureService = {
    upload: async () => failure("FORBIDDEN", "Access denied."),
    bytes: async () => failure("NOT_FOUND", "Not found."),
    content: async (_headers, purpose, owner) =>
      allowed
        ? success({ kind: "redirect", url: `https://s3.test/${purpose}/${owner}` })
        : failure("NOT_FOUND", "Not found."),
  };
  const app = createPictureRoutes(service, createTestScopes());
  const response = await app.request("/avatar/alice");
  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toBe("https://s3.test/avatar/alice");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("vary")).toBe("Cookie");
  allowed = false;
  const denied = await app.request("/avatar/alice");
  expect(denied.status).toBe(404);
  expect(denied.headers.get("location")).toBeNull();
});

test.each([
  ["/avatar/alice?v=one", "private, no-store"],
  ["/avatar/alice/bytes?v=one", "private, no-store"],
])("%s serves authorized bytes with %s caching and no redirect", async (path, cacheControl) => {
  let allowed = true;
  const app = createPictureRoutes(
    {
      upload: async () => failure("FORBIDDEN", "Access denied."),
      content: async () =>
        allowed
          ? success({
              kind: "bytes",
              bytes: new TextEncoder().encode("webp-pixels"),
              keepSeconds: undefined,
            })
          : failure("NOT_FOUND", "Not found."),
      bytes: async (_scope, purpose, owner) =>
        allowed && purpose === "avatar" && owner === "alice"
          ? success({ bytes: new TextEncoder().encode("webp-pixels") })
          : failure("NOT_FOUND", "Not found."),
    },
    createTestScopes(),
  );
  const response = await app.request(path);
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("webp-pixels");
  expect(response.headers.get("location")).toBeNull();
  expect(response.headers.get("content-type")).toBe("image/webp");
  expect(response.headers.get("cache-control")).toBe(cacheControl);
  expect(response.headers.get("vary")).toBe("Cookie");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  allowed = false;
  const denied = await app.request(path);
  expect(denied.status).toBe(404);
  expect(denied.headers.get("cache-control")).toBeNull();
});

test("upload cache-busters do not preserve old bytes and neither URL is cached", async () => {
  const objects = new Map<string, Uint8Array>();
  const service = createPictureService({
    repository: {
      requirePictureAccess: async () => {},
      canReadPicture: async () => true,
    },
    projects: { requireEdit: async () => {}, canRead: async () => true },
    storage: {
      put: async (key, bytes) => {
        objects.set(key, bytes);
      },
      read: async (key) => objects.get(key)!,
      signDownload: async (key) => `https://storage.test/${key}`,
    },
    images: {
      decode: async (bytes) => ({
        format: "png",
        width: 1,
        height: 1,
        pages: 1,
        toWebp: async () => bytes,
      }),
    },
  });
  const app = createPictureRoutes(service, createTestScopes());
  async function upload(value: string) {
    const form = new FormData();
    form.set("file", new File([value], "image.png", { type: "image/png" }));
    const response = await app.request("/avatar", { method: "POST", body: form });
    expect(response.status).toBe(200);
    const result: { data: { url: string } } = await response.json();
    return result.data.url.replace("/api/v1/files/pictures", "");
  }
  const first = await upload("picture-A");
  const initial = await app.request(first);
  expect(await initial.text()).toBe("picture-A");
  expect(initial.headers.get("cache-control")).toBe("private, no-store");
  const second = await upload("picture-B");
  expect(second).not.toBe(first);
  expect(objects.size).toBe(1);
  for (const url of [first, second]) {
    const response = await app.request(url);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("picture-B");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toBe("Cookie");
    expect(response.headers.get("location")).toBeNull();
  }
});
