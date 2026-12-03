import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

export type Address = { address: string; family: number };
export type ResolveAddresses = (hostname: string) => Promise<Address[]>;
export type PublicTarget = { url: URL; address: Address };

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  blocked.addSubnet(network, prefix, "ipv4");
blocked.addAddress("168.63.129.16", "ipv4");
blocked.addSubnet("2001::", 23, "ipv6");
blocked.addSubnet("2001:db8::", 32, "ipv6");
blocked.addSubnet("2002::", 16, "ipv6");
blocked.addSubnet("3fff::", 20, "ipv6");
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

function publicAddress({ address, family }: Address) {
  if (family === 4 && isIP(address) === 4) return !blocked.check(address, "ipv4");
  return (
    family === 6 &&
    isIP(address) === 6 &&
    globalV6.check(address, "ipv6") &&
    !blocked.check(address, "ipv6")
  );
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
