import type { JsonObject, JsonValue } from "@substrate/contracts/harness-runtime";
import type { InterfaceFetchResponse } from "@substrate/contracts/interfaces/runtime";

import type { FromWorker, ScriptOutcome, ToWorker } from "./protocol";

/** What a script's host calls reach. The renderer makes each call as the signed-in viewer. */
export interface ScriptHost {
  tool(tool: string, input: JsonValue): Promise<JsonValue>;
  fetch(url: JsonValue, init: JsonValue): Promise<InterfaceFetchResponse>;
}

/** How many scripts are running, the last error and recent logs, for the view to show. */
export interface RunStatus {
  running: number;
  error: string | null;
  logs: string[];
}

/** A worker that stops responding, such as on a regular expression that never ends, is replaced. */
const unresponsiveAfterMs = 60_000;

function createScriptWorker() {
  return new Worker(new URL("./script-worker.ts", import.meta.url), { type: "module" });
}

/**
 * Runs scripts in a worker and reports their status. A script waits for its host calls, so the
 * worker stays idle while the server or a web host answers.
 */
export function createScriptRunner(host: ScriptHost, createWorker = createScriptWorker) {
  let worker: Worker | undefined;
  let status: RunStatus = { running: 0, error: null, logs: [] };
  const listeners = new Set<() => void>();
  const runs = new Map<
    string,
    { resolve: (outcome: ScriptOutcome) => void; timer: ReturnType<typeof setTimeout> }
  >();

  function report(next: RunStatus) {
    status = next;
    for (const listener of listeners) listener();
  }

  function send(message: ToWorker) {
    worker?.postMessage(message);
  }

  function finish(runId: string, outcome: ScriptOutcome) {
    const run = runs.get(runId);
    if (!run) return;
    clearTimeout(run.timer);
    runs.delete(runId);
    run.resolve(outcome);
  }

  function stop(message: string) {
    worker?.terminate();
    worker = undefined;
    for (const runId of runs.keys()) finish(runId, { ok: false, message, logs: [] });
  }

  async function answer(message: Extract<FromWorker, { type: "host" }>) {
    const { runId, callId } = message;
    try {
      const value =
        message.kind === "tool"
          ? await host.tool(message.tool, message.input)
          : await host.fetch(message.url, message.init);
      if (runs.has(runId)) send({ type: "host-result", runId, callId, ok: true, value });
    } catch (error) {
      const text = error instanceof Error ? error.message : "The call failed.";
      if (runs.has(runId)) send({ type: "host-result", runId, callId, ok: false, message: text });
    }
  }

  function start() {
    const created = createWorker();
    created.onmessage = (event: MessageEvent<FromWorker>) => {
      const message = event.data;
      if (message.type === "done") finish(message.runId, message.outcome);
      else void answer(message);
    };
    created.onerror = () => stop("The script runtime stopped. Try again.");
    worker = created;
  }

  function execute(source: string, state: JsonObject, params: JsonObject) {
    if (!worker) start();
    const runId = crypto.randomUUID();
    return new Promise<ScriptOutcome>((resolve) => {
      const timer = setTimeout(
        () => stop("The script stopped responding and was ended."),
        unresponsiveAfterMs,
      );
      runs.set(runId, { resolve, timer });
      send({ type: "run", runId, source, state, params });
    });
  }

  return {
    /** Runs a script and records its outcome in the status. */
    async run(source: string, state: JsonObject, params: JsonObject = {}) {
      report({ ...status, running: status.running + 1 });
      const outcome = await execute(source, state, params);
      report({
        running: status.running - 1,
        error: outcome.ok ? null : outcome.message,
        logs: [...status.logs, ...outcome.logs].slice(-200),
      });
      return outcome;
    },
    /** Records an error found after a run, such as a bad return value. */
    fail(message: string) {
      report({ ...status, error: message });
    },
    status: () => status,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      stop("The interface was closed.");
    },
  };
}
