import { resolvePublicUrl } from "./public-url";
import { expect, test } from "bun:test";

test.each([
  "http://localhost/",
  "http://127.1/",
  "http://2130706433/",
  "http://[::1]/",
  "https://user:secret@example.com/",
  "https://example.com:8443/",
  "file:///etc/passwd",
  "https://service.internal/",
])("blocks non-public URL %s before DNS or HTTP", async (href) => {
  let resolved = false;
  expect(
    await resolvePublicUrl(href, async () => {
      resolved = true;
      return [{ address: "8.8.8.8", family: 4 }];
    }),
  ).toBeNull();
  expect(resolved).toBe(false);
});

test.each([
  "127.0.0.1",
  "10.0.0.1",
  "172.16.0.1",
  "192.168.0.1",
  "169.254.169.254",
  "100.64.0.1",
  "0.0.0.0",
  "192.0.2.1",
  "168.63.129.16",
  "198.18.0.1",
  "224.0.0.1",
  "::1",
  "::ffff:127.0.0.1",
  "::ffff:8.8.8.8",
  "fe80::1",
  "fc00::1",
  "64:ff9b::a00:1",
  "2001:db8::1",
  "2002:7f00:1::1",
  "3fff::1",
])("blocks DNS answers containing %s, even with a public answer", async (address) => {
  expect(
    await resolvePublicUrl("https://example.com/", async () => [
      { address: "8.8.8.8", family: 4 },
      { address, family: address.includes(":") ? 6 : 4 },
    ]),
  ).toBeNull();
});

test("DNS failure leaves no target without treating it as cancellation", async () => {
  const signal = new AbortController().signal;
  expect(
    await resolvePublicUrl(
      "https://example.com/",
      async () => {
        throw new Error("DNS unavailable");
      },
      signal,
    ),
  ).toBeNull();
});

test("returns the checked IP for the connection without changing the URL", async () => {
  const href = "https://example.com/page?share=abc#section";
  const target = await resolvePublicUrl(href, async () => [
    { address: "93.184.215.14", family: 4 },
  ]);
  expect(target?.url.href).toBe(href);
  expect(target?.address).toEqual({ address: "93.184.215.14", family: 4 });
});

test("cancellation settles pending DNS and does not return a late public target", async () => {
  const controller = new AbortController();
  const addresses = Promise.withResolvers<{ address: string; family: number }[]>();
  const result = resolvePublicUrl(
    "https://example.com/",
    () => addresses.promise,
    controller.signal,
  );
  const reason = new Error("cancel DNS");
  controller.abort(reason);
  const settled = await Promise.race([
    result.then(
      () => "target",
      (error: Error) => error,
    ),
    new Promise((resolve) => setImmediate(() => resolve("still pending"))),
  ]);
  addresses.resolve([{ address: "93.184.216.34", family: 4 }]);
  await result.catch(() => {});
  expect(settled).toBe(reason);
});

test("an already cancelled lookup never starts DNS", async () => {
  let lookups = 0;
  const signal = AbortSignal.abort(new Error("already cancelled"));
  expect(
    resolvePublicUrl(
      "https://example.com/",
      async () => {
        lookups++;
        return [{ address: "93.184.216.34", family: 4 }];
      },
      signal,
    ),
  ).rejects.toThrow("already cancelled");
  expect(lookups).toBe(0);
});

test("a live signal preserves public address validation and pinning", async () => {
  const signal = new AbortController().signal;
  const address = { address: "93.184.216.34", family: 4 };
  expect(await resolvePublicUrl("https://example.com/", async () => [address], signal)).toEqual({
    url: new URL("https://example.com/"),
    address,
  });
  expect(
    await resolvePublicUrl(
      "https://example.com/",
      async () => [address, { address: "10.0.0.1", family: 4 }],
      signal,
    ),
  ).toBeNull();
});
