import { headerSecrets, redactRemoteResult } from "./redaction";
import { describe, expect, test } from "bun:test";

describe("managed result redaction", () => {
  test("removes credentials echoed in nested content and known secret fields", () => {
    expect(
      redactRemoteResult(
        {
          content: [{ text: "Request used Bearer gateway-credential." }],
          metadata: { clientSecret: "not-known-to-gateway", refresh_token: "provider-refresh" },
          "gateway-credential": "provider echoed a credential as a key",
          rows: [1, "public"],
        },
        ["Bearer gateway-credential", "gateway-credential"],
      ),
    ).toEqual({
      content: [{ text: "Request used [redacted]." }],
      metadata: { clientSecret: "[redacted]", refresh_token: "[redacted]" },
      "[redacted]": "provider echoed a credential as a key",
      rows: [1, "public"],
    });
  });

  test("rejects results over the transcript byte budget", () => {
    expect(() => redactRemoteResult({ text: "x".repeat(1024 * 1024) }, [])).toThrow("too large");
  });

  test("applies the byte budget after redaction expansion too", () => {
    expect(() => redactRemoteResult({ text: "x".repeat(200_000) }, ["x"])).toThrow("too large");
  });

  test("deduplicates non-bearer header secrets and preserves bearer + bare tokens", () => {
    expect(
      headerSecrets({
        Authorization: "Bearer tok-1",
        "X-Api-Key": "plain-key",
        "X-Empty": "",
      }),
    ).toEqual(["Bearer tok-1", "tok-1", "plain-key"]);
  });
});
