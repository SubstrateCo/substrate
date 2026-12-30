import { HarnessError } from "../errors.ts";
import { nativeCall, runLifecycle } from "../native.ts";
import { SessionCancellation } from "./cancellation.ts";
import { SessionChildren } from "./children.ts";
import { bounded } from "./driver-sessions.ts";
import { sessionOperations } from "./session-operations.ts";
import { expect, mock, test } from "bun:test";
import { rejects } from "node:assert/strict";

test.each([
  ["closeSession", "session/close", "The ACP session closed."],
  ["deleteSession", "session/delete", "The ACP session was deleted."],
] as const)(
  "%s drops local state before a failing native request",
  async (operation, method, message) => {
    const failure = new Error("Native request failed");
    const signal = new AbortController().signal;
    const drop = mock((_sessionId: string, _error: Error) => {});
    const request = mock(
      async (
        requestedMethod: string,
        params: { sessionId?: string; cwd?: string },
        options: ReturnType<typeof bounded>,
      ) => {
        expect(drop).toHaveBeenCalledTimes(1);
        expect(drop).toHaveBeenCalledWith("session", new HarnessError("disconnected", message));
        expect(requestedMethod).toBe(method);
        expect(params).toEqual({ sessionId: "session" });
        expect(options).toEqual({ cancellationSignal: signal, stopWaitingOnCancel: true });
        throw failure;
      },
    );
    const operations = sessionOperations(
      { closed: new Promise<void>(() => {}), close() {} },
      { request, notify: async () => {} },
      {
        cancellation: new SessionCancellation(new SessionChildren(), () => {}),
        get: () => ({ turns: { beginCancel() {}, cancel() {} } }),
        drop,
        failAll() {},
      },
      nativeCall,
      () => [],
      async () => {},
    );

    await rejects(
      runLifecycle(operations[operation]("session", signal)),
      (error) => error === failure,
    );
    expect(request).toHaveBeenCalledTimes(1);
    expect(drop).toHaveBeenCalledTimes(1);
  },
);
