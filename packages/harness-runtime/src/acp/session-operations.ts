import { HarnessError } from "../errors.ts";
import { bounded } from "./driver-sessions.ts";
import type { AcpDriverConnection, DriverCall } from "./driver.ts";

interface SessionAgent {
  request(
    method: "session/close" | "session/delete" | "session/set_title",
    params: { sessionId: string; title?: string },
    options: ReturnType<typeof bounded>,
  ): Promise<object>;
}

export function sessionOperations(
  agent: SessionAgent,
  sessions: { drop(sessionId: string, error: Error): void },
  call: (run: () => Promise<void>) => DriverCall<void>,
): Pick<AcpDriverConnection, "closeSession" | "deleteSession" | "setSessionTitle"> {
  return {
    closeSession: (sessionId, signal) =>
      call(async () => {
        sessions.drop(sessionId, new HarnessError("disconnected", "The ACP session closed."));
        await agent.request("session/close", { sessionId }, bounded(signal));
      }),
    deleteSession: (sessionId, signal) =>
      call(async () => {
        sessions.drop(sessionId, new HarnessError("disconnected", "The ACP session was deleted."));
        await agent.request("session/delete", { sessionId }, bounded(signal));
      }),
    setSessionTitle: (sessionId, title, signal) =>
      call(async () => {
        await agent.request("session/set_title", { sessionId, title }, bounded(signal));
      }),
  };
}
