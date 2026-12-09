import { failure, publicFailure, success } from "@substrate/contracts/result";

import { createTestScopes, scopeFixture } from "../../test-support";
import { createFilesRoutes } from "./routes";
import type { FileService } from "./service";
import { expect, test } from "bun:test";

function service(): FileService {
  return {
    createUpload: async () =>
      success({ uploadId: crypto.randomUUID(), uploadUrl: "https://s3.test/upload", headers: {} }),
    completeUpload: async (_headers, id) => success({ fileId: id }),
    content: async () => success({ url: "https://s3.test/signed" }),
    bytes: async () => success({ bytes: new TextEncoder().encode("picture") }),
    usage: async () => success({ usedBytes: 0, quotaBytes: 0 }),
    deleteFile: async (_headers, id) => success({ fileId: id }),
    cleanup: async () => {},
  };
}

test("storage usage is read for the active workspace only", async () => {
  const services = service();
  const scopes: unknown[] = [];
  services.usage = async (scope) => {
    scopes.push(scope);
    return success({ usedBytes: 3, quotaBytes: 30 });
  };
  const app = createFilesRoutes(services, createTestScopes());
  const response = await app.request("/storage?organizationId=org");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(success({ usedBytes: 3, quotaBytes: 30 }));
  expect(scopes).toEqual([{ userId: scopeFixture().userId, organizationId: "org" }]);
  const other = await app.request("/storage?organizationId=other-org");
  expect(other.status).toBe(403);
  expect(scopes).toHaveLength(1);
});

test("an upload past the storage quota answers 409 with its code", async () => {
  const services = service();
  services.createUpload = async () =>
    publicFailure("STORAGE_QUOTA_EXCEEDED", "This file does not fit.");
  const response = await createFilesRoutes(services, createTestScopes()).request("/uploads", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      purpose: "file",
      filename: "a.txt",
      contentType: "text/plain",
      size: 5,
    }),
  });
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ error: { code: "STORAGE_QUOTA_EXCEEDED" } });
});

test("content redirects only after access checks, without caching", async () => {
  const services = service();
  const app = createFilesRoutes(services, createTestScopes());
  const id = crypto.randomUUID();
  const response = await app.request(`/${id}/content`);
  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toBe("https://s3.test/signed");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  services.content = async () => failure("NOT_FOUND", "Not found.");
  const denied = await app.request(`/${id}/content`);
  expect(denied.status).toBe(404);
  expect(denied.headers.get("location")).toBeNull();
});

test("legacy managed pictures have a private byte path without redirecting to storage", async () => {
  const services = service();
  const app = createFilesRoutes(services, createTestScopes());
  const id = crypto.randomUUID();
  const response = await app.request(`/${id}/bytes`);
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("picture");
  expect(response.headers.get("location")).toBeNull();
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("content-type")).toBe("image/webp");
  services.bytes = async () => failure("NOT_FOUND", "Not found.");
  expect((await app.request(`/${id}/bytes`)).status).toBe(404);
});
