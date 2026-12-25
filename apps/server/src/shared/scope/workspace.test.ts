import { environment } from "../../environment";
import { isTrustedOrigin } from "../origin/check";
import { requireVerified, requireWorkspace } from "./workspace";
import { expect, test } from "bun:test";

test("a banned account cannot use a verified session snapshot", () => {
  expect(() => requireVerified({ user: { emailVerified: true, banned: true } })).toThrow(
    expect.objectContaining({ code: "FORBIDDEN" }),
  );
});

test("workspace scope rejects stale or absent active workspaces", () => {
  expect(requireWorkspace("one", "one")).toBe("one");
  for (const active of [undefined, null, "two"]) {
    expect(() => requireWorkspace("one", active)).toThrow(
      expect.objectContaining({ code: "WORKSPACE_CHANGED" }),
    );
  }
});

test("writes require an exact trusted frontend origin", () => {
  for (const origin of [
    null,
    "null",
    "https://foreign.test",
    "https://foreign.test.attacker.test",
  ]) {
    expect(isTrustedOrigin(origin, environment.trustedOrigins)).toBe(false);
  }
  for (const origin of environment.trustedOrigins) {
    expect(isTrustedOrigin(origin, environment.trustedOrigins)).toBe(true);
    expect(isTrustedOrigin(`${origin}.attacker.test`, environment.trustedOrigins)).toBe(false);
  }
});
