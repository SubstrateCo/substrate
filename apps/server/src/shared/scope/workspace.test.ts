import { environment } from "../../environment";
import { requireOrigin as checkOrigin } from "../origin/origin";
import { ServiceError } from "../service-result";
import { requireVerified, requireWorkspace } from "./workspace";
import { expect, test } from "bun:test";

const requireOrigin = (headers: Headers) => checkOrigin(headers, environment.trustedOrigins);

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
    expect(() => requireOrigin(new Headers(origin ? { origin } : {}))).toThrow(
      "Invalid request origin.",
    );
  }
  for (const origin of environment.trustedOrigins) {
    expect(() => requireOrigin(new Headers({ origin }))).not.toThrow();
    expect(() => requireOrigin(new Headers({ origin: `${origin}.attacker.test` }))).toThrow(
      ServiceError,
    );
  }
});
