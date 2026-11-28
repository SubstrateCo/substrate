import {
  hostAllowed,
  interfaceRunLimits,
  type InterfaceFetchRequest,
  type InterfaceFetchResponse,
} from "@substrate/contracts/interfaces/runtime";

import { lookup, type LookupAddress } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

/** Addresses an interface script must never reach: this machine, its networks and reserved ranges. */
const privateRanges = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  privateRanges.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const)
  privateRanges.addSubnet(network, prefix, "ipv6");

export function isPublicAddress(address: string) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped) return isPublicAddress(mapped);
  const family = isIP(address);
  if (!family) return false;
  return !privateRanges.check(address, family === 4 ? "ipv4" : "ipv6");
}

/** Resolves a host and refuses it when any of its addresses is private, at connection time. */
const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses: LookupAddress[]) => {
    if (error) return callback(error, "", 0);
    if (!addresses.length || addresses.some((entry) => !isPublicAddress(entry.address)))
      return callback(
        Object.assign(new Error(`${hostname} resolves to a private network address.`), {
          code: "EPRIVATE",
        }),
        "",
        0,
      );
    if (options.all) return callback(null, addresses);
    const [first] = addresses;
    callback(null, first!.address, first!.family);
  });
};

/**
 * Makes an interface script's web request from the main process. The host must be listed by
 * the interface, the address must be public, redirects are returned rather than followed, and
 * the body is capped.
 */
export function interfaceWebFetch(
  hosts: readonly string[],
  input: InterfaceFetchRequest,
): Promise<InterfaceFetchResponse> {
  const url = new URL(input.url);
  if (url.protocol !== "https:" || !hostAllowed(hosts, url.hostname))
    return Promise.reject(new Error(`${url.hostname} is not in this interface's network hosts.`));
  return new Promise((resolve, reject) => {
    const outgoing = request(
      url,
      {
        method: input.method,
        headers: input.headers,
        lookup: publicLookup,
        timeout: interfaceRunLimits.fetchTimeoutMs,
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.byteLength;
          if (size > interfaceRunLimits.fetchBytes) {
            outgoing.destroy(
              new Error(
                `The response is larger than ${interfaceRunLimits.fetchBytes / 1_000_000} MB.`,
              ),
            );
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          const status = response.statusCode ?? 0;
          resolve({
            status,
            ok: status >= 200 && status < 300,
            headers: Object.fromEntries(
              Object.entries(response.headers).flatMap(([name, value]) =>
                value === undefined
                  ? []
                  : [[name, Array.isArray(value) ? value.join(", ") : value]],
              ),
            ),
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
        response.on("error", reject);
      },
    );
    outgoing.on("timeout", () => outgoing.destroy(new Error("The web request timed out.")));
    outgoing.on("error", reject);
    if (input.body !== undefined) outgoing.write(input.body);
    outgoing.end();
  });
}
