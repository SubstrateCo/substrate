import { rejection } from "../../../../../../packages/database/src/testing/rejection";
import { CallbackTimeout, createWakePoster } from "./challenge";
import { createWakeSender, unusableWakeUrl } from "./sender";
import { expect, spyOn, test } from "bun:test";
import * as https from "node:https";

const request = (url: string) => ({ url, headers: { authorization: "Bearer key" }, body: "{}" });
const resolveTo =
  (address: string, family = 4) =>
  async () => [{ address, family }];

test.each([
  ["challenge", createWakePoster, 5000],
  ["delivery", createWakeSender, 10000],
] as const)(
  "%s deadline includes pending DNS and prevents late dispatch",
  async (kind, create, ms) => {
    const controller = new AbortController();
    const timeout = spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    const outgoing = spyOn(https, "request");
    const addresses = Promise.withResolvers<{ address: string; family: number }[]>();
    const result = create(() => addresses.promise)(request("https://hooks.example.com/routine"));
    try {
      controller.abort();
      const settled = await Promise.race([
        result.then(
          () => "response",
          (error: Error) => error,
        ),
        new Promise((resolve) => setImmediate(() => resolve("still pending"))),
      ]);
      expect(settled).toBeInstanceOf(kind === "challenge" ? CallbackTimeout : Error);
      expect(timeout).toHaveBeenCalledWith(ms);
      addresses.resolve([{ address: "93.184.216.34", family: 4 }]);
      await new Promise((resolve) => setImmediate(resolve));
      expect(outgoing).not.toHaveBeenCalled();
    } finally {
      addresses.resolve([]);
      await result.catch(() => {});
      timeout.mockRestore();
      outgoing.mockRestore();
    }
  },
);

test("a wake goes only to a public HTTPS host: no request leaves for anything else", async () => {
  let resolved = 0;
  const counting = async () => {
    resolved++;
    return [{ address: "10.0.0.7", family: 4 }];
  };
  const send = createWakeSender(counting);
  expect((await rejection(send(request("http://hooks.example.com/routine")))).message).toContain(
    "HTTPS",
  );
  expect(resolved).toBe(0);
  // A host whose DNS answer is private is refused before any connection.
  expect((await rejection(send(request("https://hooks.example.com/routine")))).message).toContain(
    "not public",
  );
  const metadata = createWakeSender(resolveTo("169.254.169.254"));
  expect((await rejection(metadata(request("https://hooks.example.com/x")))).message).toContain(
    "not public",
  );
});

test("the owner learns why a URL cannot be used", async () => {
  expect(await unusableWakeUrl("http://hooks.example.com/routine")).toBe(
    "Use the webhook's https:// URL.",
  );
  expect(await unusableWakeUrl("https://localhost/routine", resolveTo("127.0.0.1"))).toContain(
    "does not lead to a public server",
  );
  expect(
    await unusableWakeUrl("https://hooks.example.com/routine", resolveTo("93.184.216.34")),
  ).toBeNull();
});
