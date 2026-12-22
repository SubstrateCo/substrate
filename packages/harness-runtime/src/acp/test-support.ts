import type { NativeAdapter } from "../adapters/types.ts";
import { runLifecycle } from "../native.ts";
import { createAcpAdapter as acquire } from "./adapter.ts";
import { connectAcp as connect } from "./connection/connection.ts";

export async function createAcpAdapter(
  ...args: Parameters<typeof acquire>
): Promise<NativeAdapter> {
  const adapter = await runLifecycle(acquire(...args));
  return {
    get capabilities() {
      return adapter.capabilities;
    },
    get compacting() {
      return adapter.compacting;
    },
    nativeSessionId: adapter.nativeSessionId,
    turn: (...args) => runLifecycle(adapter.turn(...args)),
    interrupt: () => runLifecycle(adapter.interrupt()),
    respond: (...args) => runLifecycle(adapter.respond(...args)),
    disconnect: () => runLifecycle(adapter.disconnect()),
    closed: adapter.closed && runLifecycle(adapter.closed),
    inspect: adapter.inspect && (() => runLifecycle(adapter.inspect!())),
    cancelWork: adapter.cancelWork && ((target) => runLifecycle(adapter.cancelWork!(target))),
    ...(adapter.steer && { steer: (input) => runLifecycle(adapter.steer!(input)) }),
    compact: adapter.compact && (() => runLifecycle(adapter.compact!())),
  };
}

export async function connectAcp(...args: Parameters<typeof connect>) {
  const live = await runLifecycle(connect(...args));
  return { ...live, close: () => runLifecycle(live.close()) };
}
