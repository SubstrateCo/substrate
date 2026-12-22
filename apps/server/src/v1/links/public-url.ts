import { isPublicAddress } from "@substrate/contracts/urls/public-address";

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

export async function resolvePublicUrl(
  href: string,
  resolve: ResolveAddresses = (hostname) => lookup(hostname, { all: true, order: "verbatim" }),
): Promise<PublicTarget | null> {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  const unsafeAuthority = !!url.username || !!url.password || !!url.port;
  const localHostname =
    !hostname.includes(".") ||
    /(?:^|\.)(?:localhost|local|internal|home|test|invalid|onion|arpa)$/.test(hostname);
  const unsupportedTarget =
    !["https:", "http:"].includes(url.protocol) || !!isIP(hostname.replace(/^\[|\]$/g, ""));
  if (unsafeAuthority || localHostname || unsupportedTarget) return null;
  try {
    const addresses = await resolve(hostname);
    if (!addresses.length || addresses.some((address) => !publicAddress(address))) return null;
    return { url, address: addresses[0]! };
  } catch {
    return null;
  }
}
