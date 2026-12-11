import type {
  HarnessKind,
  HarnessSignInState,
  HarnessRunStatus,
} from "@substrate/contracts/harness-runtime";

import type { AcpLaunch, AcpPeer, OpenAcpPeer } from "./acp/api.ts";
import { startTerminalLogin, type TerminalLogin } from "./acp/auth/terminal-login.ts";
import {
  diagnosticError,
  diagnosticLog,
  type AcpDiagnosticLog,
} from "./acp/connection/diagnostics.ts";
import { HarnessError } from "./errors.ts";
import { runtimeLimits } from "./limits.ts";
import { randomUUID } from "node:crypto";

const {
  outputMaxCharacters,
  readMaxCharacters,
  agentTimeoutMs,
  signOutTimeoutMs,
  verificationMessageMaxCharacters,
} = runtimeLimits.auth;

interface Login {
  id: string;
  harness: HarnessKind;
  type: HarnessSignInState["type"];
  status: HarnessRunStatus;
  output: string;
  dropped: number;
  terminal?: TerminalLogin;
  verification?: HarnessSignInState["verification"];
  verify?: () => void;
  abort: AbortController;
}

export interface SignInOptions {
  log?: AcpDiagnosticLog;
  cwd: string;
  openPeer: OpenAcpPeer;
  requireAgent: (harness: HarnessKind) => Promise<AcpLaunch>;
  startTerminal?: typeof startTerminalLogin;
  onComplete?(harness: HarnessKind): void;
}

export function createSignIns(options: SignInOptions) {
  const logins = new Map<HarnessKind, Login>();
  let disposed = false;
  const startTerminal = options.startTerminal ?? startTerminalLogin;

  function state(login: Login, cursor = 0): HarnessSignInState {
    const end = login.dropped + login.output.length;
    const start = Math.min(Math.max(cursor, login.dropped), end);
    const output = login.output.slice(
      start - login.dropped,
      start - login.dropped + readMaxCharacters,
    );
    const result: HarnessSignInState = {
      loginId: login.id,
      harness: login.harness,
      type: login.type,
      status: login.status,
      output,
      cursor: start + output.length,
    };
    if (login.verification) result.verification = login.verification;
    return result;
  }

  function append(login: Login, text: string) {
    login.output += text;
    const excess = login.output.length - outputMaxCharacters;
    if (excess > 0) {
      login.output = login.output.slice(excess);
      login.dropped += excess;
    }
  }

  function finish(login: Login, status: HarnessRunStatus) {
    if (login.status === "running") {
      login.status = status;
      login.verification = undefined;
      login.verify = undefined;
      options.onComplete?.(login.harness);
    }
  }

  function find(loginId: string) {
    for (const login of logins.values()) if (login.id === loginId) return login;
    throw new HarnessError("unknown-request", "That sign-in is not known.");
  }

  async function stop(login: Login) {
    finish(login, "cancelled");
    login.abort.abort();
    await login.terminal?.cancel();
  }

  /**
   * Makes the login the harness's only reachable one. Starts that overlap, or that end after
   * dispose, would otherwise leave a login nothing can cancel.
   */
  async function register(login: Login) {
    const replaced = logins.get(login.harness);
    logins.set(login.harness, login);
    if (replaced && replaced !== login) await stop(replaced);
    if (disposed) await stop(login);
  }

  async function withPeer<T>(
    harness: HarnessKind,
    signal: AbortSignal,
    run: (peer: AcpPeer) => Promise<T>,
  ) {
    const peer = await options.openPeer(await options.requireAgent(harness), {
      cwd: options.cwd,
      signal,
    });
    try {
      return await run(peer);
    } finally {
      await peer.close().catch(() => {});
    }
  }

  return {
    async start(input: { harness: HarnessKind; methodId: string }): Promise<HarnessSignInState> {
      const previous = logins.get(input.harness);
      if (previous) await stop(previous);
      const abort = new AbortController();
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(agentTimeoutMs)]);
      const launch = await options.requireAgent(input.harness);
      let login: Login | undefined;
      const peer = await options.openPeer(launch, {
        cwd: options.cwd,
        signal,
        onUrl: async (request, requestSignal) => {
          const url = new URL(request.url);
          const safeUrl = url.protocol === "https:" && !url.username && !url.password;
          if (!login || login.status !== "running" || !safeUrl) return { action: "decline" };
          const current = login;
          const cancelled = AbortSignal.any([signal, requestSignal]);
          if (cancelled.aborted) return { action: "cancel" };
          current.verification = {
            url: url.href,
            message: request.message.slice(0, verificationMessageMaxCharacters),
          };
          return new Promise((resolve) => {
            const clear = () => {
              current.verify = undefined;
              cancelled.removeEventListener("abort", cancel);
            };
            const cancel = () => {
              current.verification = undefined;
              clear();
              resolve({ action: "cancel" });
            };
            current.verify = () => {
              clear();
              resolve({ action: "accept" });
            };
            cancelled.addEventListener("abort", cancel, { once: true });
          });
        },
      });
      const method = peer.authMethods.find((entry) => entry.id === input.methodId);
      if (!method) {
        await peer.close().catch(() => {});
        throw new HarnessError("unsupported-capability", "The agent does not offer that sign-in.");
      }
      login = {
        id: randomUUID(),
        harness: input.harness,
        type: method.type,
        status: "running",
        output: "",
        dropped: 0,
        abort,
      };
      const active = login;
      if (method.type === "agent") {
        await register(login);
        void peer
          .authenticate(method.id, signal)
          .then(
            () => finish(active, "succeeded"),
            () => finish(active, signal.aborted ? "cancelled" : "failed"),
          )
          .finally(() => peer.close().catch(() => {}));
        return state(login);
      }
      await peer.close().catch(() => {});
      const log = diagnosticLog(options.log, { harness: input.harness });
      log("acp.operation.started", { level: "info", operation: "terminalSignIn" });
      try {
        login.terminal = startTerminal(launch, method, {
          cwd: options.cwd,
          onOutput: (text) => append(active, text),
        });
      } catch (error) {
        log("acp.operation.failed", {
          level: "error",
          operation: "terminalSignIn",
          ...diagnosticError(error),
        });
        throw error;
      }
      await register(login);
      void login.terminal.done.then((succeeded) => {
        const cancelled = active.status === "cancelled";
        let status = succeeded ? "succeeded" : "failed";
        if (cancelled) status = "cancelled";
        log(succeeded || cancelled ? "acp.operation.completed" : "acp.operation.failed", {
          level: succeeded || cancelled ? "info" : "error",
          operation: "terminalSignIn",
          status,
        });
        finish(active, succeeded ? "succeeded" : "failed");
      });
      return state(login);
    },
    read(input: { loginId: string; cursor: number }): HarnessSignInState {
      return state(find(input.loginId), input.cursor);
    },
    write(input: { loginId: string; text: string }) {
      const login = find(input.loginId);
      // Opening the verification link acknowledges URL elicitation without sending a code.
      if (login.status === "running" && login.verification && input.text === "") {
        login.verify?.();
        return;
      }
      if (login.status !== "running" || !login.terminal)
        throw new HarnessError("process-write", "This sign-in does not take input.");
      login.terminal.write(input.text);
    },
    async cancel(input: { loginId: string }) {
      await stop(find(input.loginId));
    },
    async signOut(input: { harness: HarnessKind }) {
      const signal = AbortSignal.timeout(signOutTimeoutMs);
      await withPeer(input.harness, signal, async (peer) => {
        if (!peer.capabilities.logout)
          throw new HarnessError("unsupported-capability", "This agent cannot sign out.");
        await peer.logout(signal);
      });
    },
    async dispose() {
      disposed = true;
      await Promise.allSettled([...logins.values()].map(stop));
      logins.clear();
    },
  };
}

export type SignIns = ReturnType<typeof createSignIns>;
