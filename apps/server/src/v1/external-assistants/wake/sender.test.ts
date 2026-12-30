import { rejection } from "../../../../../../packages/database/src/testing/rejection";
import { CallbackTimeout, createWakePoster } from "./challenge";
import { createWakeSender, unusableWakeUrl } from "./sender";
import { expect, spyOn, test } from "bun:test";
import { Predicate } from "effect";
import * as http from "node:http";
import * as https from "node:https";

const request = (url: string) => ({ url, headers: { authorization: "Bearer key" }, body: "{}" });
const resolveTo =
  (address: string, family = 4) =>
  async () => [{ address, family }];

test.each([1024, 1025])("challenge bounds a streamed %i-byte answer", async (size) => {
  const server = http.createServer((_request, response) => {
    response.writeHead(200);
    response.write("x".repeat(1023));
    response.write("y".repeat(size - 1023));
    if (size === 1024) response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const outgoing = spyOn(https, "request").mockImplementation(
    (
      _url: string | URL | https.RequestOptions,
      _options?: https.RequestOptions | ((response: http.IncomingMessage) => void),
      callback?: (response: http.IncomingMessage) => void,
    ) => {
      const address = server.address();
      if (!address || Predicate.isString(address)) throw new Error("Missing test port");
      return http.request({ host: "127.0.0.1", port: address.port, method: "POST" }, callback);
    },
  );
  try {
    const post = createWakePoster(resolveTo("93.184.216.34"));
    const answer = await post(request("https://hooks.example.com/routine"));
    expect(answer).toEqual({ status: 200, body: size === 1024 ? `${"x".repeat(1023)}y` : "" });
  } finally {
    outgoing.mockRestore();
    server.closeAllConnections();
    server.close();
  }
});

test.each([
  ["challenge", createWakePoster, "The callback could not be reached."],
  ["delivery", createWakeSender, "The wake receiver could not be reached."],
] as const)("%s redacts synchronous transport failures", async (_kind, create, message) => {
  const outgoing = spyOn(https, "request").mockImplementation(() => {
    throw new Error("Bearer key");
  });
  try {
    const send = create(resolveTo("93.184.216.34"));
    const error = await rejection(send(request("https://hooks.example.com/routine")));
    expect(error.message).toBe(message);
  } finally {
    outgoing.mockRestore();
  }
});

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
