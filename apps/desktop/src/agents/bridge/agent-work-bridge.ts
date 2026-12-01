import type { AgentWorkRuntime } from "@substrate/agent-host";
import { channel, methods } from "@substrate/contracts/agent-work/ipc";
import { handleBridge, type IpcValue } from "@substrate/contracts/desktop/ipc";

export async function dispatchAgentWork(
  runtime: Pick<
    AgentWorkRuntime,
    "turnEvents" | "turnRuns" | "homedAgents" | "memoryList" | "memoryUpdate" | "memoryRemove"
  >,
  method: string,
  value?: IpcValue,
) {
  return handleBridge(channel, methods, {
    "memory.list": (input) => runtime.memoryList(input),
    "memory.update": (input) => runtime.memoryUpdate(...input),
    "memory.remove": (input) => runtime.memoryRemove(input),
    turnEvents: (input) => runtime.turnEvents(...input),
    turnRuns: (input) => runtime.turnRuns(input),
    homedAgents: () => runtime.homedAgents(),
  })(method, value);
}
