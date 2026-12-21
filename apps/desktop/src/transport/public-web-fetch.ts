import { isPublicAddress as isPublicLiteral } from "@substrate/contracts/urls/public-address";

import dns, { type LookupAddress } from "node:dns";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";

export function isPublicAddress(address: string) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  return isPublicLiteral(mapped ?? address);
}

/** Resolve and validate at connection time, so DNS cannot switch to a private address. */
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

/** Bounded public HTTPS transport. Never follows redirects or uses ambient credentials. */
export function publicRequestBytes(
  input: { url: string; method: string; headers: Record<string, string>; body?: string },
  byteLimit: number,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ status: number; ok: boolean; headers: Record<string, string>; body: Buffer }> {
  const url = new URL(input.url);
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const credentials = url.username || url.password;
  if (url.protocol !== "https:" || credentials || (isIP(hostname) && !isPublicAddress(hostname)))
    return Promise.reject(new Error("This public HTTPS URL is not allowed."));
  return new Promise((resolve, reject) => {
    const outgoing = https.request(
      url,
      {
        method: input.method,
        headers: input.headers,
        lookup: publicLookup,
        timeout: timeoutMs,
        signal,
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
