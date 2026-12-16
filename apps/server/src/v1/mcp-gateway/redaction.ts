import type { JsonValue } from "@substrate/contracts/json";

import { ServiceError } from "../../shared/service-result";
import { z } from "zod";

export function headerSecrets(headers: Record<string, string>) {
  return Object.values(headers).flatMap((value) => [value, value.replace(/^Bearer /i, "")]);
}

export function redactText(value: string, secrets: string[]) {
  let text = value;
  for (const secret of secrets) {
    if (secret) text = text.split(secret).join("[redacted]");
  }
  return text;
}

/** Provider responses are untrusted and may echo gateway credentials. */
// oxlint-disable-next-line deslop/no-unknown-parameters -- This is the provider-result parsing boundary.
export function redactRemoteResult(value: unknown, secrets: string[]): JsonValue {
  const json = JSON.stringify(z.json().parse(value));
  const checkSize = (text: string) => {
    if (Buffer.byteLength(text) > 1024 * 1024)
      throw new ServiceError("PAYLOAD_TOO_LARGE", "The remote result is too large.");
  };
  checkSize(json);
  const result: JsonValue = JSON.parse(json, (key, item: JsonValue) => {
    if (
      /^(authorization|cookie|setcookie|accesstoken|refreshtoken|clientsecret|secret|password|apikey)$/i.test(
        key.replace(/[_-]/g, ""),
      )
    )
      return "[redacted]";
    // oxlint-disable-next-line deslop/no-runtime-typeof -- The JSON schema above validated these scalar and container variants.
    if (typeof item === "string") return redactText(item, secrets);
    // oxlint-disable-next-line deslop/no-runtime-typeof -- Traverse only validated JSON objects, not arrays or null.
    if (item && typeof item === "object" && !Array.isArray(item))
      return Object.fromEntries(
        Object.entries(item).map(([name, content]) => [redactText(name, secrets), content]),
      );
    return item;
  });
  checkSize(JSON.stringify(result));
  return result;
}
