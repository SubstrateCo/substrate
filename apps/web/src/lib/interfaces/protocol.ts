import type { JsonObject, JsonValue } from "@substrate/contracts/harness-runtime";

/** Messages between the renderer and the worker that runs interface scripts. */

export type ScriptOutcome =
  | { ok: true; value: JsonValue; logs: string[] }
  | { ok: false; message: string; logs: string[] };

export type HostRequest =
  | { kind: "tool"; tool: string; input: JsonValue }
  | { kind: "fetch"; url: JsonValue; init: JsonValue };

export type ToWorker =
  | { type: "run"; runId: string; source: string; state: JsonObject; params: JsonObject }
  | { type: "host-result"; runId: string; callId: number; ok: true; value: JsonValue }
  | { type: "host-result"; runId: string; callId: number; ok: false; message: string };

export type FromWorker =
  | ({ type: "host"; runId: string; callId: number } & HostRequest)
  | { type: "done"; runId: string; outcome: ScriptOutcome };
