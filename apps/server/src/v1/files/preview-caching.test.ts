import { failure, success } from "@substrate/contracts/result";

import { appFixture, createClientApp } from "../../test-support";
import { expect, test } from "bun:test";

/**
 * Image previews stay in the browser's private cache for a day (D13); originals and downloads are
 * never kept. Access is still checked on every request that reaches the server.
 */
function previewApp() {
  const fixture = appFixture();
  let allowed = true;
  const bytes = () => success({ bytes: new TextEncoder().encode("webp") });
  const denied = () => failure("NOT_FOUND", "Not found.");
  const { attachments, library } = fixture.services;
  attachments.messageAttachmentPreview = async () => (allowed ? bytes() : denied());
  attachments.messageAttachmentContent = async () =>
    success({
      body: new Response("original").body,
      length: 8,
      status: 200,
      contentType: "image/png",
      filename: "photo.png",
    });
  library.image = async () => (allowed ? bytes() : denied());
  library.content = async () => success({ url: "https://storage.test/signed" });
  return {
    request: (path: string) => createClientApp(fixture).request(`/api/v1${path}`),
    revoke: () => {
      allowed = false;
    },
  };
}

const ids = new URLSearchParams({
  organizationId: "org",
  conversationId: crypto.randomUUID(),
  messageId: crypto.randomUUID(),
  attachmentId: crypto.randomUUID(),
});
const record = new URLSearchParams({ organizationId: "org", recordId: crypto.randomUUID() });

test.each([
  ["a message image preview", `/files/attachments/messages/preview?${ids}`],
  ["a library image preview", `/file-library/image?${record}`],
])("%s is kept privately for a day, and access is checked on every request", async (_, path) => {
  const app = previewApp();
  const response = await app.request(path);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, max-age=86400, immutable");
  expect(response.headers.get("vary")).toContain("Cookie");
  expect(response.headers.get("content-type")).toBe("image/webp");
  app.revoke();
  const denied = await app.request(path);
  expect(denied.status).toBe(404);
  expect(denied.headers.get("cache-control")).toBe("no-store");
});

test.each([
  ["a message attachment's original", `/files/attachments/messages/content?${ids}`, 200],
  ["a library download", `/file-library/download?${record}`, 302],
])("%s is never kept", async (_, path, status) => {
  const response = await previewApp().request(path);
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
});
