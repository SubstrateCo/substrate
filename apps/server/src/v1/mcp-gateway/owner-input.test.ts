import { managedMcp } from "@substrate/database";
import type { Database } from "@substrate/database/trusted";

import type { DeviceScope } from "../../shared/scope/types";
import { approvalCard, requestDecision } from "./owner-input";
import { afterEach, expect, mock, spyOn, test } from "bun:test";

afterEach(() => mock.restore());

function fixture() {
  const controller = new AbortController();
  const close = mock(async (_id: string, _status: string) => ({
    result: { changed: true },
    hints: [],
  }));
  // SAFETY: Both database calls are mocked and only closeRequest is used on the scope.
  const db = {} as Database;
  const scope = Object.assign({} as DeviceScope, { device: { agentWork: { closeRequest: close } } });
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
  await expect(ask()).rejects.toBe(reason);
  expect(close.mock.calls).toEqual([["prompt", "orphaned"]]);
});

test("an outstanding answer lookup cannot hold the prompt open past expiry", async () => {
  const { ask, answer, close } = fixture();
  answer.mockReturnValue(new Promise<never>(() => {}));
  await expect(ask(50)).rejects.toThrow("The owner request expired.");
  expect(close.mock.calls).toEqual([["prompt", "expired"]]);
}, 1500);

test("a pending prompt delivers the owner's eventual choice", async () => {
  const { ask, answer, close } = fixture();
  answer.mockResolvedValueOnce(null).mockResolvedValue("decline");
  await expect(ask()).resolves.toEqual({ action: "decline" });
  expect(close.mock.calls).toEqual([["prompt", "delivered"]]);
});
