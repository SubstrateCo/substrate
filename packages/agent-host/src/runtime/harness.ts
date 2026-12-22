import type { AgentRequestResponse, HarnessCommand } from "@substrate/contracts/harness-runtime";

import type { RuntimeContext } from "./context.ts";
import { runtimeCall } from "./work.ts";

type Options<T extends HarnessCommand["type"]> = Omit<
  Extract<HarnessCommand, { type: T }>,
  "type" | "organizationId" | "sessionId" | "turnId" | "generation"
>;

export function harnessSession({ harness, organizationId }: RuntimeContext, sessionId: string) {
  const session = { organizationId, sessionId };
  return {
    open: (options: Options<"open">) =>
      runtimeCall(() => harness.execute({ type: "open", ...session, ...options })),
    close: () => runtimeCall(() => harness.execute({ type: "close", ...session })),
    turn(turnId: string, generation: number) {
      const turn = { ...session, turnId, generation };
      return {
        submit: (options: Options<"turn">) =>
          runtimeCall(() => harness.execute({ type: "turn", ...turn, ...options })),
        steer: (input: Options<"steer">) =>
          runtimeCall(() => harness.execute({ type: "steer", ...turn, ...input })),
        interrupt: () => runtimeCall(() => harness.execute({ type: "interrupt", ...turn })),
        respond: (requestId: string, response: AgentRequestResponse | null) =>
          runtimeCall(() => harness.execute({ type: "respond", ...session, requestId, response })),
      };
    },
  };
}

export type NativeTurn = ReturnType<ReturnType<typeof harnessSession>["turn"]>;
