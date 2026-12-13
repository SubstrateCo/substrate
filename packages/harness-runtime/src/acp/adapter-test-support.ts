import type { HarnessEventBody } from "@substrate/contracts/harness-runtime";

import type { AdapterContext, EventScope, NativeAdapter } from "../adapters/types.ts";
import { startFakeAgent, type FakeAgent, type FakeAgentScript } from "../testing/fake-agent.ts";
import type { AcpConnectOptions, AcpLaunch, AcpProtocolVersion } from "./api.ts";
import { createAcpAdapter } from "./test-support.ts";

export const launch: AcpLaunch = { harness: "claude", command: "fake", args: [], version: "1" };

interface Fixture {
  adapter: NativeAdapter;
  agent: FakeAgent;
  events: { body: HarnessEventBody; scope: EventScope }[];
  calls(method: string): unknown[];
  next(type: HarnessEventBody["type"]): Promise<HarnessEventBody>;
}

export async function open(
  script: FakeAgentScript,
  options: Partial<Omit<AcpConnectOptions, "context">> = {},
  context: Partial<AdapterContext> = {},
  // The wait ends when the commands arrive. A script that announces none would only time out.
  commandsWaitMs = script.commands ? 5_000 : 0,
): Promise<Fixture> {
  const events: Fixture["events"] = [];
  const waiters: { type: string; resolve(body: HarnessEventBody): void }[] = [];
  let agent: FakeAgent | undefined;
  const adapter = await createAcpAdapter(
    {
      launch,
      prefixChannel: "instructions",
      prefix: "",
      ...options,
      context: {
        directory: "C:/agent",
        emit: (body, scope = "turn") => {
          events.push({ body, scope });
          const index = waiters.findIndex((waiter) => waiter.type === body.type);
          if (index >= 0) waiters.splice(index, 1)[0]!.resolve(body);
        },
        ...context,
      },
    },
    {
      spawn: () => (agent = startFakeAgent(script)),
      cache: new Map<string, AcpProtocolVersion>(),
      commandsWaitMs,
    },
  );
  return {
    adapter,
    agent: agent!,
    events,
    calls: (method) =>
      agent!.record.calls.filter((call) => call.method === method).map((call) => call.params),
    next: (type) => new Promise((resolve) => waiters.push({ type, resolve })),
  };
}
