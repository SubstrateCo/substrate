import { legacySecretExchange } from "./legacy-secrets.ts";
import { expect, test } from "bun:test";
import { PassThrough } from "node:stream";

test("legacy secret exchange frames values with newlines without logging plaintext", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  let written = "";
  output.on("data", (data) => {
    written += data.toString();
    input.write(JSON.stringify({ plaintext: "key\nwith-newline" }) + "\n");
  });
  const exchange = legacySecretExchange(input, output);
  try {
    expect(await exchange.decrypt("old-base64")).toBe("key\nwith-newline");
    expect(written).toBe('{"decrypt":"old-base64"}\n');
  } finally {
    exchange.close();
    input.destroy();
    output.destroy();
  }
});

test("legacy secret exchange redacts invalid replies and fails when the parent closes stdin", async () => {
  for (const reply of ['{"plaintext":{"secret":"must-not-escape"}}\n', ""]) {
    const input = new PassThrough();
    const output = new PassThrough();
    output.on("data", () => input.end(reply));
    const exchange = legacySecretExchange(input, output);
    try {
      expect(await exchange.decrypt("old-base64").catch((error) => error)).toMatchObject({
        message: "Legacy secret decryption failed.",
      });
    } finally {
      exchange.close();
      input.destroy();
      output.destroy();
    }
  }
});
