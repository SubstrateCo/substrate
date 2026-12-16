import {
  hostAllowed,
  interfaceRunLimits,
  type InterfaceFetchRequest,
  type InterfaceFetchResponse,
} from "@substrate/contracts/interfaces/runtime";
import { isPublicAddress as isPublicLiteral } from "@substrate/contracts/urls/public-address";

import dns, { type LookupAddress } from "node:dns";
import https from "node:https";
import type { LookupFunction } from "node:net";

/** Addresses an interface script must never reach: this machine, its networks and reserved ranges. */
export function isPublicAddress(address: string) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  return isPublicLiteral(mapped ?? address);
}

/** Connection-time DNS guard against private-network access. */
const publicLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses: LookupAddress[]) => {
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

/** Main-process HTTPS fetch restricted to the interface's public network hosts. */
export function interfaceWebFetch(
  hosts: readonly string[],
  input: InterfaceFetchRequest,
): Promise<InterfaceFetchResponse> {
  return interfaceRequestBytes(hosts, input, interfaceRunLimits.fetchBytes).then((response) => ({
    ...response,
    body: response.body.toString("utf8"),
  }));
}

/** Shared bounded transport for script text and image bytes; never follows redirects. */
export function interfaceRequestBytes(
  hosts: readonly string[],
  input: InterfaceFetchRequest,
  byteLimit: number,
): Promise<Omit<InterfaceFetchResponse, "body"> & { body: Buffer }> {
  const url = new URL(input.url);
  if (url.protocol !== "https:" || !hostAllowed(hosts, url.hostname))
    return Promise.reject(new Error(`${url.hostname} is not in this interface's network hosts.`));
  return new Promise((resolve, reject) => {
    const outgoing = https.request(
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
          if (size > byteLimit) {
            outgoing.destroy(new Error(`The response is larger than ${byteLimit / 1_000_000} MB.`));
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
            body: Buffer.concat(chunks),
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
