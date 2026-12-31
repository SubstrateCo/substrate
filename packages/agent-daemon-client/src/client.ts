import {
  apiRequest,
  capture,
  clientMethod,
  daemonProtocol,
  event,
  daemonDiagnostics,
  type DaemonDiagnostics,
  type DaemonConfig,
  type DaemonEvent,
} from "@substrate/contracts/agent-daemon";
import * as work from "@substrate/contracts/agent-work/ipc";
import { remoteBridge, type IpcValue } from "@substrate/contracts/desktop/ipc";
import * as harness from "@substrate/contracts/harness/ipc";
import type { PreviewCapture } from "@substrate/contracts/interfaces";
import type { RealtimeUpdate } from "@substrate/contracts/realtime";

import { agentEnvironment } from "./environment.ts";
import { rpc } from "./rpc.ts";
import { spawn } from "node:child_process";
import { z } from "zod";

type Options = {
  config: DaemonConfig;
  executable: string;
  entry: string;
  fetchAPI(url: string, init: RequestInit): Promise<Response>;
  blocked(): boolean;
  cipher: { encrypt(value: string): string; decrypt(value: string): string };
  emit(channel: string, value: DaemonEvent): void;
  capturePreview?: PreviewCapture;
  openExternal?(url: string): void;
  pickWorkspace?(): Promise<string | null>;
};

export function createDaemonClient(options: Options) {
  const listeners = new Set<() => void>();
  const invalidate = () => {
    for (const listener of listeners) listener();
  };
  let active: ReturnType<typeof launch> | undefined;
  let draining: Promise<void> | undefined;
  let running = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;

  async function handle(
    method: z.output<typeof clientMethod>,
    params: z.core.util.JSONType | undefined,
    signal: AbortSignal,
  ) {
    switch (method) {
      case "api": {
        const request = apiRequest.parse(params);
        const url = new URL(request.url);
        const untrusted = url.origin !== options.config.backend || url.username || url.password;
        if (
          options.blocked() ||
          untrusted ||
          !/^\/api\/(?:v1\/|auth\/(?:get-session|organization\/(?:list|get-active-member-role))$)/.test(
            url.pathname,
          )
        )
          throw new Error("Invalid agent request.");
        const response = await options.fetchAPI(url.href, {
          method: request.method,
          body: request.body,
          signal,
          redirect: "error",
          headers: { "content-type": "application/json" },
        });
        return {
          status: response.status,
          body: await response.text(),
          headers: { "content-type": "application/json" },
        };
      }
      case "pickWorkspace":
        return options.pickWorkspace?.() ?? null;
      case "capturePreview":
        return options.capturePreview?.(capture.parse(params));
      case "encrypt":
        return options.cipher.encrypt(z.string().parse(params));
      case "decrypt":
        return options.cipher.decrypt(z.string().parse(params));
      case "openBrowser": {
        const url = new URL(z.url().parse(params));
        if (
          url.protocol !== "https:" &&
          !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
        )
          throw new Error("Invalid sign-in URL.");
        return options.openExternal?.(url.href);
      }
      case "event": {
        const change = event.parse(params);
        options.emit(change.channel, change.value);
        return;
      }
      case "sessionChanged":
        return invalidate();
      default:
        throw new Error("Unsupported client request.");
    }
  }

  function launch() {
    clearTimeout(retry);
    const child = spawn(options.executable, [options.entry], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "inherit"],
      env: { ...agentEnvironment(), ELECTRON_RUN_AS_NODE: "1" },
    });
    const exited = Promise.withResolvers<void>();
    const peer = rpc(
      child.stdout,
      child.stdin,
      (method, params, signal) => {
        if (active?.child !== child) throw new Error("Session closed.");
        return handle(clientMethod.parse(method), params, signal);
      },
      () => child.kill(),
    );
    child.once("error", peer.close);
    child.once("close", () => {
      peer.close();
      exited.resolve();
      if (active?.child !== child) return;
      active = undefined;
      invalidate();
      if (running && !options.blocked()) {
        retry = setTimeout(start, Math.min(30_000, 500 * 2 ** failures++));
        retry.unref();
      }
    });
    const ready = peer
      .call("initialize", { ...options.config, protocol: daemonProtocol }, undefined, 15_000)
      .then(async (version) => {
        if (version !== daemonProtocol) throw new Error("Incompatible agent daemon.");
        if (running && active?.child === child) await peer.call("start");
        return peer;
      });
    void ready.catch(peer.close);
    return { child, ready, peer, exited: exited.promise };
  }
  async function connect() {
    if (draining || options.blocked()) throw new Error("Agent daemon unavailable.");
    const session = (active ??= launch());
    const peer = await session.ready;
    if (session !== active) throw new Error("Session changed.");
    return peer;
  }
  function start() {
    if (options.blocked()) return;
    running = true;
    if (draining) return;
    const existing = active;
    void connect()
      .then(async (peer) => {
        if (existing) await peer.call("start");
        failures = 0;
      })
      .catch(() => console.warn("Could not start the agent daemon."));
  }
  function shutdown() {
    running = false;
    clearTimeout(retry);
    if (draining) return draining;
    const session = active;
    active = undefined;
    invalidate();
    if (!session) return Promise.resolve();
    draining = (async () => {
      const force = setTimeout(() => session.child.kill(), 4_500);
      try {
        await session.peer.call("shutdown", undefined, undefined, 4_000);
      } catch {
        session.child.kill();
      } finally {
        session.child.stdin.end();
        await session.exited;
        clearTimeout(force);
      }
    })().finally(() => {
      draining = undefined;
      if (running) start();
    });
    return draining;
  }
  async function invoke(family: "agentWork" | "harness", method: string, value?: IpcValue) {
    const peer = await connect();
    const result = await peer.call(family, { method, value });
    if (active?.peer !== peer) throw new Error("Session changed.");
    return result;
  }
  const localWork = remoteBridge(work.channel, work.methods, (method, value) =>
    invoke("agentWork", method, value),
  );
  const localHarness = remoteBridge(harness.channel, harness.methods, (method, value) =>
    method === "disconnect" ? shutdown().then(() => undefined) : invoke("harness", method, value),
  );
  return {
    start,
    shutdown,
    onChange(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async organization() {
      return z.string().parse(await (await connect()).call("organization"));
    },
    async diagnostics(): Promise<DaemonDiagnostics> {
      const session = active;
      if (!session) return { status: "inactive" };
      try {
        const result = await session.peer.call("diagnostics", undefined, undefined, 1_000);
        const snapshot = daemonDiagnostics.parse(result);
        if (session === active && snapshot.daemon.pid === session.child.pid)
          return { status: "ok", ...snapshot };
      } catch {
        // A busy or exiting daemon must not prevent an Electron sample.
      }
      return { status: "unavailable" };
    },
    onRealtime(value: RealtimeUpdate) {
      if (active && !options.blocked()) active.peer.notify("realtime", value);
    },
    agentWork: localWork,
    harness: localHarness,
  };
}
