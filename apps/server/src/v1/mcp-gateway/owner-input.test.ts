import { managedMcp } from "@substrate/database";
import type { Database } from "@substrate/database/trusted";

import type { DeviceScope } from "../../shared/scope/types";
import { approvalCard, requestDecision } from "./owner-input";
import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { rejects } from "node:assert/strict";

afterEach(() => mock.restore());

function fixture() {
  const controller = new AbortController();
  const close = mock(async (_id: string, _status: string) => ({
    result: { changed: true },
    hints: [],
  }));
  // SAFETY: Both database calls are mocked.
  const db = {} as Database;
  // SAFETY: The decision handler uses only closeRequest on the scope.
  const scope = Object.assign({} as DeviceScope, {
    device: { agentWork: { closeRequest: close } },
  });
  spyOn(managedMcp, "openPrompt").mockResolvedValue({ result: "prompt", hints: [] });
  const answer = spyOn(managedMcp, "promptAnswer");
  const ask = (ttl = 5000) =>
    requestDecision(
      db,
      scope,
      async (committed) => committed.result,
      {
        organizationId: "org",
        userId: "owner",
        agentId: "agent",
        installationId: "installation",
        turnId: "turn",
        attempt: 1,
        connectionId: "connection",
        tool: "share",
        revision: 1,
        grantVersion: 1,
        expiresAt: new Date(Date.now() + ttl),
      },
      approvalCard("Share file"),
      controller.signal,
      [],
    );
  return { ask, answer, close, controller };
}

test("cancellation during an answer lookup orphans the prompt without delivering it", async () => {
  const { ask, answer, close, controller } = fixture();
  const reason = new Error("Tool cancelled");
  answer.mockImplementation(async () => {
    controller.abort(reason);
    return "choice-0";
  });
  await rejects(ask(), (error) => error === reason);
  expect(close.mock.calls).toEqual([["prompt", "orphaned"]]);
});

test("an outstanding answer lookup cannot hold the prompt open past expiry", async () => {
  const { ask, answer, close } = fixture();
  answer.mockReturnValue(new Promise<never>(() => {}));
  await rejects(ask(50), { code: "CONFLICT", message: "The owner request expired." });
  expect(close.mock.calls).toEqual([["prompt", "expired"]]);
}, 1500);

test("a pending prompt delivers the owner's eventual choice", async () => {
  const { ask, answer, close } = fixture();
  answer.mockResolvedValueOnce(null).mockResolvedValue("decline");
  expect(await ask()).toEqual({ action: "decline" });
  expect(close.mock.calls).toEqual([["prompt", "delivered"]]);
});

test("a failed answer lookup preserves the repository error after cleanup", async () => {
  const { ask, answer, close } = fixture();
  const failure = new Error("Lookup failed");
  answer.mockRejectedValue(failure);
  await rejects(ask(), (error) => error === failure);
  expect(close.mock.calls).toEqual([["prompt", "orphaned"]]);
});
