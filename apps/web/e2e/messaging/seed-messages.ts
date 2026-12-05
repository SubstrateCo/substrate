import type { CompletedUpload, UploadTicket } from "@substrate/contracts/files/input";
import type { ServiceResult } from "@substrate/contracts/result";

import { post, type Actor } from "../test-support/fixtures";
import { expect, type APIResponse, type Page } from "@playwright/test";

async function responseData<T>(response: APIResponse) {
  expect(response.ok(), "The real backend accepts the file fixture").toBe(true);
  const result: ServiceResult<T> = await response.json();
  if (!result.success) throw new Error(result.error.message);
  return result.data;
}

/** Uploads a file through the real upload API and returns its file ID for a message. */
export async function uploadFile(
  actor: Actor,
  file: { name: string; data: Buffer; contentType?: string },
) {
  const ticket = await responseData<UploadTicket>(
    await actor.request.post("/api/v1/files/uploads", {
      data: {
        purpose: "file",
        filename: file.name,
        contentType: file.contentType ?? "image/png",
        size: file.data.length,
      },
    }),
  );
  const upload = await actor.request.put(ticket.uploadUrl, {
    headers: ticket.headers,
    data: file.data,
  });
  expect(upload.ok()).toBe(true);
  return (
    await responseData<CompletedUpload>(
      await actor.request.post(`/api/v1/files/uploads/${ticket.uploadId}/complete`),
    )
  ).fileId;
}

/** A solid PNG drawn by the browser's canvas. */
export async function solidPng(page: Page, width: number, height: number, color = "#000000") {
  const encoded = await page.evaluate(
    ({ width, height, color }) => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d")!;
      context.fillStyle = color;
      context.fillRect(0, 0, width, height);
      return canvas.toDataURL("image/png").split(",")[1]!;
    },
    { width, height, color },
  );
  return Buffer.from(encoded, "base64");
}

/** Requests in flight at once. More only queue on a busy test server and can time out. */
const concurrency = 6;

/**
 * Posts the bodies a few at a time and returns their IDs in the same order. The bodies may land in
 * any order among themselves, so use it for filler history. Await one call before the next when
 * the order between groups matters.
 */
export async function postAll(
  actor: Actor,
  target: { conversationId: string; threadId?: string },
  bodies: string[],
) {
  const ids: string[] = [];
  let next = 0;
  const worker = async () => {
    while (next < bodies.length) {
      const index = next++;
      ids[index] = (
        await post<{ id: string }>(actor, "messaging/messages", { ...target, body: bodies[index]! })
      ).id;
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, bodies.length) }, worker));
  return ids;
}

/** Numbered bodies, such as `Earlier update 0` to `Earlier update 34`. */
export function numbered(prefix: string, from: number, to: number, suffix = "") {
  return Array.from({ length: to - from }, (_, index) => `${prefix} ${from + index}${suffix}`);
}
