import type { IpcValue } from "@substrate/contracts/desktop/ipc";
import type { SignInHarnessMethod } from "@substrate/contracts/harness/ipc";

import { fixture, signInId } from "./test-support.ts";
import { describe, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

describe("desktop harness sign-in", () => {
  test("auth refresh hints stay local and are fenced after disconnect", async () => {
    const f = fixture();
    await f.controller.run("synchronize");
    const requests = f.requests();
    f.authChanged("codex");
    expect(f.authChanges).toEqual([{ organizationId: "org-1", harness: "codex" }]);
    expect(f.requests()).toEqual(requests);
    await f.controller.disconnect();
    f.authChanged("claude");
    expect(f.authChanges).toEqual([{ organizationId: "org-1", harness: "codex" }]);
  });

  test("rejects malformed renderer input before it reaches the worker", async () => {
    const f = fixture();
    await f.controller.run("synchronize");
    const malformed: [SignInHarnessMethod, IpcValue][] = [
      ["sendSignInInput", { loginId: signInId, text: "one\ntwo" }],
      ["readSignIn", { loginId: "../other", cursor: 0 }],
      ["signIn", { harness: "claude", methodId: "login", args: ["--evil"] }],
      ["signOut", { harness: "unknown" }],
    ];
    for (const [method, value] of malformed) await rejects(f.controller.run(method, value));
    expect(f.calls.map((call) => call.method)).toEqual(["configure"]);
  });

  test("a read that answers for another sign-in fails", async () => {
    const f = fixture(undefined, [], {
      signInState: { loginId: "0b0e4c1a-0000-4000-8000-000000000000" },
    });
    await f.controller.run("synchronize");
    await rejects(f.controller.run("readSignIn", { loginId: signInId, cursor: 0 }));
  });

  test("initializes a fresh worker before sign-in", async () => {
    const f = fixture();
    try {
      expect(
        await f.controller.run("signIn", { harness: "claude", methodId: "login" }),
      ).toMatchObject({ loginId: signInId });
    } finally {
      await f.controller.disconnect();
    }
  });
});
