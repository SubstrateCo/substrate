import { channel, methods } from "@substrate/contracts/agent-work/ipc";
import { remoteBridge } from "@substrate/contracts/desktop/ipc";

import { rpc } from "./rpc.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { PassThrough } from "node:stream";

test("an absent transcript cursor stays absent on the first page across JSON IPC", async () => {
  const turn = crypto.randomUUID();
  const bridge = remoteBridge(channel, methods, async (_, input) => {
    const [id, cursor] = methods.turnEvents.input.parse(JSON.parse(JSON.stringify(input)));
    expect(id).toBe(turn);
    expect(cursor).toBeUndefined();
    return [];
  });
  await bridge.api.turnEvents(turn, undefined);
});

test("cancelling one request aborts its remote fetch without interrupting other calls", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const started = Promise.withResolvers<void>();
  const aborted = Promise.withResolvers<void>();
  const client = rpc(
    input,
    output,
    () => {},
    () => {},
  );
  const server = rpc(
    output,
    input,
    (method, _, signal) => {
      if (method === "read") {
        signal.addEventListener("abort", () => aborted.resolve());
        started.resolve();
        return aborted.promise;
      }
      return "ready";
    },
    () => {},
  );
  const cancel = new AbortController();
  const request = client.call("read", undefined, cancel.signal);
  await started.promise;
  cancel.abort();
  await rejects(request, { name: "AbortError" });
  await aborted.promise;
  expect(await client.call("status")).toBe("ready");
  server.close();
  client.close();
});

test("a malformed frame closes the connection and rejects unresolved work", async () => {
  const input = new PassThrough();
  const client = rpc(
    input,
    new PassThrough(),
    () => {},
    () => {},
  );
  const pending = client.call("save");
  input.write('{"jsonrpc":"2.0","id":1,"method":false}\n');
  await rejects(pending, /disconnected/);
  await rejects(client.call("save"), /disconnected/);
});
