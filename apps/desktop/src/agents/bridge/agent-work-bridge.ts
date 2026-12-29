import type { AgentWorkRuntime } from "@substrate/agent-host";
import type { AgentWorkMethods } from "@substrate/contracts/agent-work/ipc";
import { channel, methods } from "@substrate/contracts/agent-work/ipc";
import { handleBridge, type IpcValue } from "@substrate/contracts/desktop/ipc";

export function dispatchAgentWork(
  runtime: Pick<
    AgentWorkRuntime,
    "turnEvents" | "turnRuns" | "homedAgents" | "memoryList" | "memoryUpdate" | "memoryRemove"
  > &
    Pick<AgentWorkMethods, "usage">,
  method: string,
  value?: IpcValue,
) {
  return handleBridge(channel, methods, {
    usage: (input) => runtime.usage(input),
    "memory.list": (input) => runtime.memoryList(input),
    "memory.update": (input) => runtime.memoryUpdate(...input),
    "memory.remove": (input) => runtime.memoryRemove(input),
    turnEvents: (input) => runtime.turnEvents(...input),
    turnRuns: (input) => runtime.turnRuns(input),
    homedAgents: () => runtime.homedAgents(),
  })(method, value);
}
