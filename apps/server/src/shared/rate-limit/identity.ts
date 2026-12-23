import { isIP } from "node:net";

export const canonicalIpHeader = "x-substrate-client-ip";
export const ipSources = ["direct", "railway"] as const;
export type IpSource = (typeof ipSources)[number];

function normalizeIp(value: string | null | undefined): string | null {
  if (!value || value.includes("%")) return null;
  if (isIP(value) === 4) return value;
  if (isIP(value) !== 6) return null;
  const ip = new URL(`http://[${value}]/`).hostname.slice(1, -1);
  // URL normalizes mapped addresses into hexadecimal form.
  const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(ip);
  if (mapped) {
    const high = parseInt(mapped[1]!, 16),
      low = parseInt(mapped[2]!, 16);
    return [high >> 8, high & 255, low >> 8, low & 255].join(".");
  }
  return ip;
}

export function sourceIp(headers: Headers, source: IpSource, peer?: string): string | null {
  // Railway documents X-Real-IP as the remote client IP; Caddy preserves it on the private hop.
  // This mode trusts callers inside the environment. Never fall back to a supplied XFF chain.
  return normalizeIp(source === "railway" ? headers.get("x-real-ip") : peer);
}

export function clientIp(headers: Headers, source: IpSource, peer?: string): string | null {
  const ip = sourceIp(headers, source, peer);
  if (!ip || isIP(ip) !== 6) return ip;
  // Group IPv6 hosts for admission only; incident logs must retain the exact source address.
  const [left = "", right = ""] = ip.split("::");
  const start = left ? left.split(":") : [];
  const end = right ? right.split(":") : [];
  const parts = ip.includes("::")
    ? [...start, ...Array<string>(8 - start.length - end.length).fill("0"), ...end]
    : start;
  return `${parts
    .slice(0, 4)
    .map((part) => parseInt(part, 16).toString(16))
    .join(":")}::`;
}

export function authRequest(request: Request, ip: string | null) {
  const trusted = new Request(request);
  trusted.headers.delete(canonicalIpHeader);
  if (ip) trusted.headers.set(canonicalIpHeader, ip);
  return trusted;
}
