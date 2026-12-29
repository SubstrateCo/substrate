import { admissionIp, sourceIp, canonicalIpHeader, authRequest } from "./identity";
import { expect, test } from "bun:test";

test("Railway identity accepts only its single IP header, not forwarded chains or internal assertions", () => {
  expect(
    sourceIp(
      new Headers({
        "x-real-ip": "203.0.113.7",
        "x-forwarded-for": "198.51.100.2",
        forwarded: "for=198.51.100.3",
        [canonicalIpHeader]: "198.51.100.4",
      }),
      "railway",
    ),
  ).toBe("203.0.113.7");
  for (const value of [
    "203.0.113.7, 198.51.100.2",
    "example.com",
    "203.0.113.7:80",
    "fe80::1%eth0",
  ]) {
    expect(sourceIp(new Headers({ "x-real-ip": value }), "railway")).toBeNull();
  }
  expect(sourceIp(new Headers({ "x-forwarded-for": "203.0.113.7" }), "railway")).toBeNull();
});

test("direct ingress ignores spoofed forwarding headers and groups equivalent IPv6 identities", () => {
  expect(sourceIp(new Headers({ "x-real-ip": "203.0.113.7" }), "direct", "127.0.0.1")).toBe(
    "127.0.0.1",
  );
  expect(sourceIp(new Headers(), "direct", "::ffff:192.0.2.1")).toBe("192.0.2.1");
  expect(admissionIp(sourceIp(new Headers(), "direct", "2001:db8:abcd:1234::1"))).toBe(
    admissionIp(sourceIp(new Headers(), "direct", "2001:0db8:abcd:1234:ffff::2")),
  );
});

test("incident source IPs preserve IPv6 hosts while admission still groups their network", () => {
  const first = new Headers({ "x-real-ip": "2001:0db8:abcd:1234::1" });
  const second = new Headers({ "x-real-ip": "2001:db8:abcd:1234:ffff::2" });
  const other = new Headers({ "x-real-ip": "2001:db8:abcd:1235::1" });
  expect(sourceIp(first, "railway")).toBe("2001:db8:abcd:1234::1");
  expect(sourceIp(second, "railway")).toBe("2001:db8:abcd:1234:ffff::2");
  const firstNetwork = admissionIp(sourceIp(first, "railway"));
  expect(firstNetwork).toBe(admissionIp(sourceIp(second, "railway")));
  expect(firstNetwork).not.toBe(admissionIp(sourceIp(other, "railway")));
  expect(sourceIp(new Headers(), "direct", "::ffff:192.0.2.1")).toBe("192.0.2.1");
});

test("auth sees only the server-resolved IP and preserves the original request body", async () => {
  const request = new Request("http://localhost/api/auth/sign-in/email", {
    method: "POST",
    headers: { [canonicalIpHeader]: "198.51.100.1", "content-type": "application/json" },
    body: '{"email":"owner@example.test"}',
  });
  const trusted = authRequest(request, "203.0.113.7");
  expect(trusted.headers.get(canonicalIpHeader)).toBe("203.0.113.7");
  expect(await trusted.json()).toEqual({ email: "owner@example.test" });
  expect(
    authRequest(
      new Request("http://localhost", {
        headers: { [canonicalIpHeader]: "198.51.100.1" },
      }),
      null,
    ).headers.has(canonicalIpHeader),
  ).toBe(false);
});
