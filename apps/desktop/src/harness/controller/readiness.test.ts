import { fixture } from "./test-support.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

test("progressive readiness hints are scoped locally and fenced after disconnect", async () => {
  const f = fixture();
  await f.controller.run("synchronize");
  const requests = f.requests();
  f.statusChanged("codex");
  expect(f.statusChanges).toEqual([{ organizationId: "org-1", harness: "codex" }]);
  expect(f.requests()).toEqual(requests);
  f.controller.disconnect();
  f.statusChanged("claude");
  expect(f.statusChanges).toEqual([{ organizationId: "org-1", harness: "codex" }]);
});

test("an explicit status recheck reaches the worker and malformed refresh input does not", async () => {
  const f = fixture();
  await f.controller.run("synchronize");
  await f.controller.run("status", { refresh: true });
  expect(f.calls.at(-1)).toEqual({ method: "inspect", value: { refresh: true } });
  const calls = f.calls.length;
  await rejects(f.controller.run("status", { refresh: "yes" }));
  expect(f.calls).toHaveLength(calls);
});

test("a reused account worker sends readiness and auth hints to the current workspace after switching", async () => {
  const f = fixture();
  await f.controller.run("synchronize");
  f.setSession({
    user: { id: "user-1", emailVerified: true },
    session: { activeOrganizationId: "org-2" },
  });
  await f.controller.run("synchronize");
  f.statusChanged("codex");
  f.authChanged("codex");
  expect(f.statusChanges).toEqual([{ organizationId: "org-2", harness: "codex" }]);
  expect(f.authChanges).toEqual([{ organizationId: "org-2", harness: "codex" }]);
  expect(f.disposed()).toBe(0);
});
