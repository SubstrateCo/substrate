import type {
  HarnessKind,
  HarnessSignInState,
  HarnessRunStatus,
} from "@substrate/contracts/harness-runtime";

import type { AcpLaunch, OpenAcpPeer } from "./acp/api.ts";
import { isAntigravityTerminalLogin } from "./acp/auth/auth.ts";
import { startTerminalLogin, type TerminalLogin } from "./acp/auth/terminal-login.ts";
import {
  diagnosticError,
  diagnosticLog,
  type AcpDiagnosticLog,
} from "./acp/connection/diagnostics.ts";
import { HarnessError } from "./errors.ts";
import { readJob } from "./host/job-history.ts";
import { runtimeLimits } from "./limits.ts";
import { NativeLifecycleError, type Lifecycle } from "./native.ts";
import { Effect, Exit, Fiber, Scope } from "effect";
import { randomUUID } from "node:crypto";

const { outputMaxCharacters, agentTimeoutMs, signOutTimeoutMs, verificationMessageMaxCharacters } =
  runtimeLimits.auth;

const antigravitySignInHint =
  "Run `agy acp --login` in a terminal on this desktop, then refresh Antigravity.";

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
  task?: Fiber.Fiber<void>;
}

export interface SignInOptions {
  log?: AcpDiagnosticLog;
  cwd: string;
  openPeer: OpenAcpPeer;
  requireAgent: (harness: HarnessKind) => Lifecycle<AcpLaunch>;
  startTerminal?: typeof startTerminalLogin;
  onComplete?(harness: HarnessKind): void;
  onJobChange?(job: HarnessSignInState): void;
}

export function createSignIns(options: SignInOptions) {
  const logins = new Map<HarnessKind, Login>();
  let disposed = false;
  const scope = Scope.makeUnsafe();
  const startTerminal = options.startTerminal ?? startTerminalLogin;

  function snapshot(login: Login): HarnessSignInState {
    const result: HarnessSignInState = {
      loginId: login.id,
      harness: login.harness,
      type: login.type,
      status: login.status,
      output: login.output,
      cursor: login.dropped + login.output.length,
    };
    return result;
  }

  function state(login: Login, cursor = 0) {
    const result = readJob(snapshot(login), cursor);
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

  function settle(login: Login, status: HarnessRunStatus) {
    if (login.status !== "running") return false;
    login.status = status;
    login.verification = undefined;
    login.verify = undefined;
    options.onComplete?.(login.harness);
    return true;
  }

  function finish(login: Login, status: HarnessRunStatus) {
    if (settle(login, status)) options.onJobChange?.(snapshot(login));
  }

  const unknownSignInError = () =>
    new HarnessError("unknown-request", "That sign-in is not known.");

  function lookup(loginId: string) {
    for (const login of logins.values()) if (login.id === loginId) return login;
    return undefined;
  }

  function find(loginId: string) {
    const login = lookup(loginId);
    if (!login) throw unknownSignInError();
    return login;
  }

  const stop = Effect.fnUntraced(function* (login: Login) {
    const cancelled = settle(login, "cancelled");
    login.abort.abort();
    const { terminal, task } = login;
    yield* (terminal ? terminal.cancel() : Effect.void).pipe(
      Effect.ensuring(task ? Fiber.interrupt(task) : Effect.void),
      // The terminal can emit final output while cancellation drains the process.
      Effect.ensuring(
        Effect.sync(() => {
          if (cancelled) options.onJobChange?.(snapshot(login));
        }),
      ),
    );
  });

  /**
   * Makes the login the harness's only reachable one. Starts that overlap, or that end after
   * dispose, would otherwise leave a login nothing can cancel.
   */
  const register = Effect.fnUntraced(function* (login: Login) {
    const replaced = logins.get(login.harness);
    logins.set(login.harness, login);
    options.onJobChange?.(snapshot(login));
    if (replaced && replaced !== login) yield* stop(replaced);
    if (disposed) yield* stop(login);
  });

  const signOut = Effect.fn("harness.signOut")(function* (harness: HarnessKind) {
    const signal = AbortSignal.timeout(signOutTimeoutMs);
    const launch = yield* options.requireAgent(harness);
    const peer = yield* Effect.acquireRelease(
      options.openPeer(launch, { cwd: options.cwd, signal }),
      (peer) => peer.close(),
    );
    if (!peer.capabilities.logout)
      return yield* Effect.fail(
        new HarnessError("unsupported-capability", "This agent cannot sign out."),
      );
    yield* peer.logout(signal);
  }, Effect.scoped);

  const start = Effect.fn("harness.signIn")(function* (input: {
    harness: HarnessKind;
    methodId: string;
  }) {
    const previous = logins.get(input.harness);
    if (previous) yield* stop(previous);
    const abort = new AbortController();
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(agentTimeoutMs)]);
    const launch = yield* options.requireAgent(input.harness);
    const antigravity = input.harness === "antigravity";
    let login: Login | undefined;
    const peer = yield* options.openPeer(launch, {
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
    const close = peer.close();
    const method = peer.authMethods.find((entry) => entry.id === input.methodId);
    if (!method || (antigravity && !isAntigravityTerminalLogin(method))) {
      yield* close;
      return yield* Effect.fail(
        new HarnessError(
          "unsupported-capability",
          antigravity
            ? `This Antigravity CLI does not offer that sign-in here. ${antigravitySignInHint}`
            : "The agent does not offer that sign-in.",
        ),
      );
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
      yield* register(login).pipe(Effect.onError(() => close));
      if (signal.aborted) {
        finish(active, "cancelled");
        yield* close;
      } else {
        active.task = yield* Effect.forkIn(
          peer.authenticate(method.id, signal).pipe(
            Effect.match({
              onSuccess: () => finish(active, "succeeded"),
              onFailure: () => finish(active, signal.aborted ? "cancelled" : "failed"),
            }),
            Effect.ensuring(close),
          ),
          scope,
          { startImmediately: true },
        );
      }
      return state(login);
    }
    yield* close;
    const log = diagnosticLog(options.log, { harness: input.harness });
    log("acp.operation.started", { level: "info", operation: "terminalSignIn" });
    login.terminal = yield* Effect.try({
      try: () =>
        startTerminal(launch, method, {
          cwd: options.cwd,
          onOutput: (text) => append(active, text),
        }),
      catch: (cause) => {
        log("acp.operation.failed", {
          level: "error",
          operation: "terminalSignIn",
          ...diagnosticError(cause),
        });
        return cause instanceof HarnessError ? cause : new NativeLifecycleError({ cause });
      },
    });
    yield* register(login);
    const terminal = login.terminal;
    if (active.status === "running")
      active.task = yield* Effect.forkIn(
        terminal.done.pipe(
          Effect.map((succeeded) => {
            const cancelled = active.status === "cancelled";
            let status = succeeded ? "succeeded" : "failed";
            if (cancelled) status = "cancelled";
            log(succeeded || cancelled ? "acp.operation.completed" : "acp.operation.failed", {
              level: succeeded || cancelled ? "info" : "error",
              operation: "terminalSignIn",
              status,
            });
            if (antigravity && !succeeded && !cancelled)
              append(active, `\nAntigravity could not finish sign-in. ${antigravitySignInHint}\n`);
            finish(active, succeeded ? "succeeded" : "failed");
          }),
        ),
        scope,
        { startImmediately: true },
      );
    return state(login);
  });
  return {
    start,
    read(input: { loginId: string; cursor: number }): HarnessSignInState {
      return state(find(input.loginId), input.cursor);
    },
    write(input: { loginId: string; text: string }) {
      const login = find(input.loginId);
      if (login.status === "running" && login.verification && input.text === "") {
        login.verify?.();
        return;
      }
      if (login.status !== "running" || !login.terminal)
        throw new HarnessError("process-write", "This sign-in does not take input.");
      login.terminal.write(input.text);
    },
    cancel: Effect.fnUntraced(function* (input: { loginId: string }) {
      const login = lookup(input.loginId);
      if (!login) return yield* Effect.fail(unknownSignInError());
      yield* stop(login);
    }),
    signOut: (input: { harness: HarnessKind }) => signOut(input.harness),
    dispose: Effect.fnUntraced(
      function* () {
        disposed = true;
        yield* Effect.forEach([...logins.values()], (login) => stop(login).pipe(Effect.ignore), {
          concurrency: "unbounded",
          discard: true,
        });
        logins.clear();
      },
      Effect.ensuring(Scope.close(scope, Exit.void)),
    ),
  };
}

export type SignIns = ReturnType<typeof createSignIns>;
