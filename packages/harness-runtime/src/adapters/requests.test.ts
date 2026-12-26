import { PendingRequests } from "./requests.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

test("an invalid answer leaves the native request open for a corrected answer", async () => {
  const requests = new PendingRequests();
  let id = "";
  const result = requests.request(
    (value) => {
      id = value;
    },
    (value) => {
      if (value !== "allow") throw new Error("Choose an offered option.");
      return { allowed: true };
    },
    new AbortController().signal,
  );
  expect(() => requests.respond(id, "invalid")).toThrow("Choose an offered option.");
  requests.respond(id, "allow");
  expect(await result).toEqual({ allowed: true });
  expect(() => requests.respond(id, "allow")).toThrow("Request is absent");
});

test("a cancelled request never opens and cannot be answered later", async () => {
  const requests = new PendingRequests();
  let opened = false;
  await rejects(
    requests.request(
      () => {
        opened = true;
      },
      (value) => value,
      AbortSignal.abort(),
    ),
    { code: "request-cancelled" },
  );
  expect(opened).toBe(false);
});

test("cancelling an open request rejects it and prevents a later answer", async () => {
  const requests = new PendingRequests();
  const controller = new AbortController();
  let id = "";
  const result = requests.request(
    (value) => {
      id = value;
    },
    (value) => value,
    controller.signal,
  );
  controller.abort();
  await rejects(result, { code: "request-cancelled" });
  expect(() => requests.respond(id, "allow")).toThrow("Request is absent");
});
