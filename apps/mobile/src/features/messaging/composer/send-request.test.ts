import { messagingLimits } from "@substrate/contracts/messaging/input";

import { bodyForSend, sendRequestFor } from "./send-request";
import { describe, expect, test } from "bun:test";

describe("send request", () => {
  let next = 0;
  const createId = () => `id-${++next}`;

  test("a word still being composed can start or complete a message", async () => {
    for (const saved of ["", "hello "]) {
      const body = await bodyForSend(saved, false, async () => `${saved}world`);
      expect(body).toBe(`${saved}world`);
    }
  });

  test("empty editor text requires an attachment and the final length limit always applies", async () => {
    expect(await bodyForSend("old", false, async () => "  ")).toBeNull();
    expect(await bodyForSend("old", true, async () => "  ")).toBe("");
    expect(
      await bodyForSend("old", true, async () => "x".repeat(messagingLimits.body + 1)),
    ).toBeNull();
  });

  test("a retry of the same content reuses the request ID", () => {
    const first = sendRequestFor(undefined, "hello", ["file-1"], createId);
    expect(sendRequestFor(first, "hello", ["file-1"], createId).id).toBe(first.id);
  });

  test("changed text or files get a new request ID", () => {
    const first = sendRequestFor(undefined, "hello", [], createId);
    expect(sendRequestFor(first, "hello!", [], createId).id).not.toBe(first.id);
    expect(sendRequestFor(first, "hello", ["file-2"], createId).id).not.toBe(first.id);
  });
});
