import type { JsonValue } from "@substrate/contracts/json";

import { ServiceError } from "../../shared/service-result";
import { z } from "zod";

const secretKeyPattern =
  /^(authorization|cookie|setcookie|accesstoken|refreshtoken|clientsecret|secret|password|apikey)$/i;

export function headerSecrets(headers: Record<string, string>) {
  const unique = new Set<string>();
  for (const value of Object.values(headers)) {
    if (value) unique.add(value);
    const bare = value.replace(/^Bearer /i, "");
    if (bare) unique.add(bare);
  }
  return [...unique];
}

export function redactText(value: string, secrets: string[]) {
  let text = value;
  for (const secret of secrets) {
    if (secret && text.includes(secret)) text = text.replaceAll(secret, "[redacted]");
  }
  return text;
}

function isSecretKey(key: string) {
  return secretKeyPattern.test(key.replace(/[_-]/g, ""));
}

function redactValue(item: JsonValue, secrets: string[]): JsonValue {
  // oxlint-disable-next-line deslop/no-runtime-typeof -- z.json() validated scalar and container variants.
  if (typeof item === "string") return redactText(item, secrets);
  if (Array.isArray(item)) return item.map((entry) => redactValue(entry, secrets));
  // oxlint-disable-next-line deslop/no-runtime-typeof -- Traverse only validated JSON objects.
  if (item && typeof item === "object") {
    const out: Record<string, JsonValue> = {};
    for (const [key, content] of Object.entries(item)) {
      if (content === undefined) continue;
      const redactedKey = redactText(key, secrets);
      out[redactedKey] = isSecretKey(key) ? "[redacted]" : redactValue(content, secrets);
    }
    return out;
  }
  return item;
}

/** Provider responses are untrusted and may echo gateway credentials. */
// oxlint-disable-next-line deslop/no-unknown-parameters -- This is the provider-result parsing boundary.
export function redactRemoteResult(value: unknown, secrets: string[]): JsonValue {
  const parsed = z.json().parse(value);
  const checkSize = (text: string) => {
    if (Buffer.byteLength(text) > 1024 * 1024)
      throw new ServiceError("PAYLOAD_TOO_LARGE", "The remote result is too large.");
  };
  checkSize(JSON.stringify(parsed));
  const uniqueSecrets = [...new Set(secrets.filter(Boolean))];
  const result = redactValue(parsed, uniqueSecrets);
  checkSize(JSON.stringify(result));
  return result;
}
