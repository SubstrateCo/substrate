import { createHash } from "node:crypto";

/** 32 random bytes as unpadded base64url (43 characters), like the key without its prefix. */
export const signalTokenPattern = /^[A-Za-z0-9_-]{43}$/;

export function isSignalToken(value: string): boolean {
  return signalTokenPattern.test(value);
}

export function generateSignalToken(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

/** SHA-256 of the token, as hex. Only this is stored. */
export function hashSignalToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * The opaque value a URL shows for its newest inbox item. It changes when the item changes and
 * tells nothing else: an item ID is a UUIDv7, which would show when the item was made.
 */
export function signalValue(tokenHash: string, newestItemId: string | null): string {
  if (newestItemId === null) return "none";
  return createHash("sha256")
    .update(`${tokenHash}:${newestItemId}`)
    .digest("base64url")
    .slice(0, 22);
}

/** The strong ETag of a value. */
export const signalEtag = (value: string) => `"${value}"`;

/**
 * The entity tags of an If-None-Match header, unquoted. A weak tag counts as its value (weak
 * comparison, as RFC 9110 requires for If-None-Match). `*` is kept as is.
 */
export function ifNoneMatchTags(header: string | null | undefined): string[] {
  if (!header) return [];
  return header
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => {
      if (part === "*") return part;
      const tag = part.startsWith("W/") ? part.slice(2) : part;
      return tag.length >= 2 && tag.startsWith('"') && tag.endsWith('"') ? tag.slice(1, -1) : tag;
    });
}
