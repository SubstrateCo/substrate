/// <reference lib="webworker" />
import { retiredToolHint } from "@substrate/contracts/agent-tools/tools";
import type { JsonValue } from "@substrate/contracts/harness-runtime";
import { interfaceTools, isInterfaceTool } from "@substrate/contracts/interfaces/calls";
import { interfaceRunLimits } from "@substrate/contracts/interfaces/runtime";

import type { FromWorker, HostRequest, ToWorker } from "./protocol";
import { Host, Runtime } from "psychoscript";
import { z } from "zod";

const jsonValue = z.json();

/**
 * Runs interface scripts in a confined interpreter. The script reaches nothing but the globals
 * below; each one asks the renderer, which makes the call as the signed-in viewer.
 */
declare const self: DedicatedWorkerGlobalScope;

type Pending = { resolve: (value: JsonValue) => void; reject: (failure: Error) => void };
const pending = new Map<string, Pending>();
const counts = new Map<string, { calls: number; fetches: number }>();
let nextCall = 0;

function post(message: FromWorker) {
  self.postMessage(message);
}

function ask(runId: string, request: HostRequest) {
  const callId = ++nextCall;
  return new Promise<JsonValue>((resolve, reject) => {
    pending.set(`${runId}:${callId}`, { resolve, reject });
    post({ type: "host", runId, callId, ...request });
  });
}

function budget(runId: string, kind: "calls" | "fetches") {
  const count = counts.get(runId) ?? { calls: 0, fetches: 0 };
  count[kind]++;
  counts.set(runId, count);
  const limit =
    kind === "calls" ? interfaceRunLimits.callsPerRun : interfaceRunLimits.fetchesPerRun;
  if (count[kind] > limit)
    throw Host.fail("LimitExceeded", `A script run can make at most ${limit} ${kind}.`);
}

const runtime = Runtime.make({
  limits: {
    timeoutMs: interfaceRunLimits.timeoutMs,
    maxOutputBytes: interfaceRunLimits.maxOutputBytes,
  },
  translate: { functions: "drop", promises: "await" },
  globals: (run) => ({
    substrate: Host.namespace({
      keys: (path) => (path.length === 0 ? [...interfaceTools] : []),
      resolve: (path) => {
        const tool = path.join(".");
        if (!isInterfaceTool(tool))
          return Host.missing(
            retiredToolHint(tool) ?? `substrate.${tool} is not available to interfaces.`,
            interfaceTools.map((name) => `substrate.${name}`),
          );
        return Host.fn(
          async ([input]) => {
            budget(run.id, "calls");
            return ask(run.id, { kind: "tool", tool, input: input ?? {} });
          },
          { type: "async" },
        );
      },
    }),
    http: {
      fetch: Host.fn(
        async ([url, init]) => {
          budget(run.id, "fetches");
          return ask(run.id, { kind: "fetch", url: url ?? null, init: init ?? {} });
        },
        { type: "async" },
      ),
    },
  }),
});

self.onmessage = async (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  if (message.type === "host-result") {
    const key = `${message.runId}:${message.callId}`;
    const waiting = pending.get(key);
    pending.delete(key);
    if (!waiting) return;
    if (message.ok) waiting.resolve(message.value);
    else waiting.reject(Host.fail("HostError", message.message));
    return;
  }
  const { runId, source, state, params } = message;
  try {
    const result = await runtime.execute(source, { runId, bindings: { state, params } });
    const logs = [...(result.logs ?? [])];
    post({
      type: "done",
      runId,
      outcome: result.ok
        ? { ok: true, value: jsonValue.parse(result.value), logs }
        : { ok: false, message: result.error.message, logs },
    });
  } catch (failure) {
    const text = failure instanceof Error ? failure.message : "The script failed.";
    post({ type: "done", runId, outcome: { ok: false, message: text, logs: [] } });
  } finally {
    counts.delete(runId);
  }
};
