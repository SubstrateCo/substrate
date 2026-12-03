import { interfaceWebFetch, isPublicAddress } from "./web-fetch.ts";
import { expect, test } from "bun:test";

test("loopback, private, link-local, reserved and mapped private addresses are not public", () => {
  for (const address of [
    "127.0.0.1",
    "10.1.2.3",
    "172.20.0.1",
    "192.168.1.10",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "fd00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "168.63.129.16",
    "192.0.2.1",
    "64:ff9b::a00:1",
    "2002:7f00:1::1",
    "2001:db8::1",
    "not an address",
  ])
    expect({ address, public: isPublicAddress(address) }).toEqual({ address, public: false });
  for (const address of ["93.184.215.14", "2606:4700::1111", "::ffff:8.8.8.8"])
    expect({ address, public: isPublicAddress(address) }).toEqual({ address, public: true });
});

test("a host the interface does not list is refused before any connection", async () => {
  const refused = interfaceWebFetch(["api.example.com"], {
    url: "https://other.example.com/data",
    method: "GET",
    headers: {},
  });
  expect(refused).rejects.toThrow("is not in this interface's network hosts");
});
