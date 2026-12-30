import { isPublicAddress } from "@substrate/contracts/urls/public-address";

import { Effect, Exit } from "effect";
import { lookup } from "node:dns/promises";
import type { RequestOptions } from "node:http";
import { isIP } from "node:net";

type Address = { address: string; family: number };
export type ResolveAddresses = (hostname: string) => Promise<Address[]>;
export type PublicTarget = { url: URL; address: Address };

/** Pin the connection to the checked address while preserving the URL host for TLS. */
export function pinnedRequestOptions(
  { address }: PublicTarget,
  signal: AbortSignal,
): RequestOptions {
  return {
    agent: false,
    signal,
    maxHeaderSize: 16 * 1024,
    family: address.family,
    lookup: (_hostname, _options, callback) => {
      callback(null, address.address, address.family);
    },
  };
}

function publicAddress({ address, family }: Address) {
  return isIP(address) === family && isPublicAddress(address);
}

export function publicWebUrl(href: string, base?: string) {
  const url = URL.parse(href, base);
  if (!url) return null;
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  const unsafeAuthority = !!url.username || !!url.password || !!url.port;
  const localHostname =
    !hostname.includes(".") ||
    hostname.endsWith(".") ||
    /(?:^|\.)(?:localhost|local|internal|home|test|invalid|onion|arpa)$/.test(hostname);
  const unsupportedTarget =
    !["https:", "http:"].includes(url.protocol) || !!isIP(hostname.replace(/^\[|\]$/g, ""));
  return unsafeAuthority || localHostname || unsupportedTarget ? null : url;
}

export const resolvePublicUrlEffect = Effect.fnUntraced(function* (
  href: string,
  resolve: ResolveAddresses = (hostname) => lookup(hostname, { all: true, order: "verbatim" }),
) {
  const url = publicWebUrl(href);
  if (!url) return null;
  const addresses = yield* Effect.tryPromise({
    try: () => resolve(url.hostname.replace(/\.$/, "")),
    catch: () => null,
  });
  if (!addresses[0] || !addresses.every(publicAddress)) return null;
  return { url, address: addresses[0] };
});

export async function resolvePublicUrl(
  href: string,
  resolve?: ResolveAddresses,
  signal?: AbortSignal,
): Promise<PublicTarget | null> {
  signal?.throwIfAborted();
  const exit = await Effect.runPromiseExit(resolvePublicUrlEffect(href, resolve), { signal });
  signal?.throwIfAborted();
  return Exit.isSuccess(exit) ? exit.value : null;
}
