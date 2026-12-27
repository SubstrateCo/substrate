import { ConflictError } from "@substrate/database";

import * as transport from "../../integrations/mcp/transport";
import { gatewayFixture } from "./test-support";
import { assert, choice, host, test } from "@anomaly/tear/mbt";
import { mock, spyOn } from "bun:test";

type Action = {
  request: string;
  execution: "denied" | "rejected" | "completed" | "revoked";
  settlement: "confirmed" | "before-write" | "after-write";
};

function open() {
  const ledger = new Map<string, string>();
  const connection = {
    id: "remote",
    name: "Remote",
    endpoint: "https://tools.example.com/mcp",
    tier: "workspace" as const,
    auth: "none" as const,
    tools: ["search"],
    connected: true,
    canManage: true,
    agentIds: ["agent"],
    revision: 1,
    grantVersion: 1,
    encryptedSecret: undefined,
    encryptedGrant: undefined,
    headerName: undefined,
    oauth: undefined,
  };
  const f = gatewayFixture(connection);
  f.reserve.mockImplementation(async (_, { requestId }) => {
    if (ledger.has(requestId)) throw new ConflictError("Already reserved.");
    ledger.set(requestId, "reserved");
  });
  spyOn(transport, "discoverTools").mockResolvedValue([
    { name: "search", readOnly: true, inputSchema: { type: "object" } },
  ]);
  const call = spyOn(transport, "callTool");
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  return { f, connection, ledger, call, warn };
}

const gateway = host({
  open,
  close: () => mock.restore(),
  observe: ({ ledger }: ReturnType<typeof open>) => [...ledger.keys()],
  async act({ f, connection, ledger, call, warn }: ReturnType<typeof open>, action: Action) {
    const { request, execution, settlement } = action;
    const prior = ledger.get(request);
    let dispatches = 0;
    call.mockImplementation(async (input) => {
      if (execution === "denied") connection.revision++;
      await input.beforeDispatch?.();
      dispatches++;
      if (execution === "rejected") throw new Error("secret-provider");
      if (execution === "revoked") connection.revision++;
      return { value: "ok" };
    });
    warn.mockClear();
    f.settle.mockClear();
    f.settle.mockImplementation(async (_, { requestId, outcome }) => {
      if (settlement === "before-write") throw new Error("secret-write");
      if (ledger.get(requestId) === "reserved") ledger.set(requestId, outcome);
      if (settlement === "after-write") throw new Error("secret-ack");
    });
    const result = await f.gateway.call(f.scope, {
      ...f.input,
      tool: "search",
      requestId: request,
    });
    const outcome = execution === "completed" || execution === "revoked" ? "succeeded" : "failed";
    const code = prior
      ? "CONFLICT"
      : {
          denied: "CONFLICT",
          revoked: "CONFLICT",
          completed: undefined,
          rejected: "SERVICE_UNAVAILABLE",
        }[execution];
    const checks = {
      caller: result.success
        ? !code && Bun.deepEquals(result.data.result, { value: "ok" })
        : result.error.code === code,
      dispatched: dispatches === (prior || execution === "denied" ? 0 : 1),
      settled: Bun.deepEquals(
        f.settle.mock.calls.map(([, input]) => input.outcome),
        prior ? [] : [outcome],
      ),
      durable:
        ledger.get(request) === (prior ?? (settlement === "before-write" ? "reserved" : outcome)),
      reported: warn.mock.calls.length === (prior || settlement === "confirmed" ? 0 : 1),
      safe: !JSON.stringify([result, warn.mock.calls]).includes("secret"),
    };
    return Object.entries(checks).find(([, passed]) => !passed)?.[0] ?? "ok";
  },
});

export default test<Action, undefined, { gateway: typeof gateway }>({
  id: "managed-mcp-outcomes",
  hosts: { gateway },
  maxSteps: 8,
  choices({ snapshots }) {
    const keys = snapshots.gateway;
    return [String(keys.length), ...keys.slice(-1)].flatMap((request) =>
      (["denied", "rejected", "completed", "revoked"] as const).flatMap((execution) =>
        (["confirmed", "before-write", "after-write"] as const).map((settlement) =>
          choice<Action>({ request, execution, settlement }),
        ),
      ),
    );
  },
  act(w, action) {
    w.hosts.gateway.send(action);
  },
  reply(_w, _sent, result) {
    assert(result === "ok", String(result));
  },
});
