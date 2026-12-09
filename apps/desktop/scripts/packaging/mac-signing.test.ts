import config from "../../package.json" with { type: "json" };
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

test("packaged macOS app and helpers retain JIT and meeting capture entitlements", () => {
  for (const path of new Set([
    config.build.mac.entitlements,
    config.build.mac.entitlementsInherit,
  ])) {
    const plist = readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
    for (const entitlement of [
      "com.apple.security.cs.allow-jit",
      "com.apple.security.cs.allow-unsigned-executable-memory",
      "com.apple.security.cs.disable-library-validation",
      "com.apple.security.device.audio-input",
      "com.apple.security.device.camera",
    ]) {
      expect(plist).toContain(`<key>${entitlement}</key>\n    <true/>`);
    }
  }
});
