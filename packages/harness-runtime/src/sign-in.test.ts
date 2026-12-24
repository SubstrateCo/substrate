import type { AcpAuthMethod, AcpLaunch, AcpPeer, AcpUrlResponse, OpenAcpPeer } from "./acp/api.ts";
import type { TerminalLogin } from "./acp/auth/terminal-login.ts";
import { runLifecycle } from "./native.ts";
import { createSignIns } from "./sign-in.ts";
import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { rejects } from "node:assert/strict";

const launch: AcpLaunch = { harness: "claude", command: "agent", args: [], version: "1.0.0" };

function fakePeer(methods: AcpAuthMethod[], options: { logout?: boolean } = {}) {
  const authenticated = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const calls: string[] = [];
  const peer: AcpPeer = {
    launch,
    protocolVersion: 1,
    capabilities: {
      loadSession: false,
      resume: false,
      close: false,
      delete: false,
      sessionOptions: false,
      sessionStatus: false,
      sessionTitle: false,
      additionalDirectories: false,
      systemPrompt: { append: false, override: false },
      mcp: { http: false, sse: false, stdio: false, acp: false },
      steering: "none",
      logout: options.logout ?? false,
      authStatus: false,
    },
    authMethods: methods,
    sessionStatus: () => expect.unreachable("session/status is not advertised"),
    probeConfigOptions: () => Effect.succeed([]),
    authStatus: () => Effect.succeed({ state: "unknown" as const }),
    authenticate: (methodId: string) =>
      Effect.promise(async () => {
        calls.push(`authenticate:${methodId}`);
        await authenticated.promise;
      }),
    logout: () =>
      Effect.sync(() => {
        calls.push("logout");
      }),
    close: () =>
      Effect.sync(() => {
        calls.push("close");
        closed.resolve();
      }),
  };
  const openPeer: OpenAcpPeer = () => Effect.succeed(peer);
  return { openPeer, calls, authenticated, closed };
}

function manualTerminal() {
  let onOutput: (text: string) => void = () => {};
  const exit = Promise.withResolvers<boolean>();
  const lines: string[] = [];
  let cancelled = false;
  const login: TerminalLogin = {
    write: (line) => void lines.push(line),
    cancel: () =>
      Effect.sync(() => {
        cancelled = true;
        onOutput("Closing terminal");
        exit.resolve(false);
      }),
    done: Effect.promise(() => exit.promise),
  };
  return {
    // SAFETY: the fake honours the parameters sign-in passes; it never spawns a process.
    start: ((_launch, _method, options) => {
      onOutput = options.onOutput;
      return login;
    }) as Parameters<typeof createSignIns>[0]["startTerminal"],
    print: (text: string) => onOutput(text),
    exit,
    lines,
    cancelled: () => cancelled,
  };
}

const agentMethod: AcpAuthMethod = { id: "oauth", name: "Claude account", type: "agent" };
const terminalMethod: AcpAuthMethod = {
  id: "login",
  name: "Log in",
  type: "terminal",
  args: ["/login"],
};
const antigravityLaunch: AcpLaunch = { ...launch, harness: "antigravity", args: ["acp"] };
const antigravityMethod: AcpAuthMethod = {
  id: "terminal-login",
  name: "Log in with Google",
  type: "terminal",
  args: ["--login"],
};

describe("native sign-in", () => {
  test("dispose closes a peer even when authentication ignores cancellation", async () => {
    const peer = fakePeer([agentMethod]);
    const signIns = createSignIns({
      cwd: ".",
      requireAgent: () => Effect.succeed(launch),
      openPeer: peer.openPeer,
    });
    await runLifecycle(signIns.start({ harness: "claude", methodId: "oauth" }));
    await runLifecycle(signIns.dispose());
    expect(peer.calls).toEqual(["authenticate:oauth", "close"]);
  });

  test.each(["http://example.com", "javascript:alert(1)", "https://user:secret@example.com"])(
    "URL login refuses unsafe verification URL %s",
    async (url) => {
      const peer = fakePeer([agentMethod]);
      const answer = Promise.withResolvers<AcpUrlResponse>();
      const signIns = createSignIns({
        cwd: ".",
        requireAgent: () => Effect.succeed(launch),
        openPeer: (_launch, options) =>
          peer.openPeer(_launch, options).pipe(
            Effect.map((value) => ({
              ...value,
              authenticate: () =>
                Effect.promise(async () => {
                  answer.resolve(
                    await options.onUrl!(
                      { elicitationId: "device", url, message: "Private code" },
                      options.signal,
                    ),
                  );
                }),
            })),
          ),
      });
      const { loginId } = await runLifecycle(
        signIns.start({ harness: "codex", methodId: "oauth" }),
      );
      expect(await answer.promise).toEqual({ action: "decline" });
      expect(signIns.read({ loginId, cursor: 0 }).verification).toBeUndefined();
      await peer.closed.promise;
    },
  );

  test("URL login waits for the user to open the verification page and keeps it out of output", async () => {
    const changes: object[] = [];
    const peer = fakePeer([agentMethod]);
    const answer = Promise.withResolvers<AcpUrlResponse>();
    const shown = Promise.withResolvers<void>();
    const signIns = createSignIns({
      onJobChange: (state) => changes.push(state),
      cwd: ".",
      requireAgent: () => Effect.succeed(launch),
      openPeer: (_launch, options) =>
        peer.openPeer(_launch, options).pipe(
          Effect.map((value) => ({
            ...value,
            authenticate: () =>
              Effect.promise(async () => {
                const response = options.onUrl!(
                  {
                    elicitationId: "device",
                    url: "https://example.com/device",
                    message: "Enter ABCD-EFGH",
                  },
                  options.signal,
                );
                shown.resolve();
                answer.resolve(await response);
              }),
          })),
        ),
    });
    const { loginId } = await runLifecycle(signIns.start({ harness: "codex", methodId: "oauth" }));
    await shown.promise;
    expect(signIns.read({ loginId, cursor: 0 })).toMatchObject({
      status: "running",
      output: "",
      verification: { url: "https://example.com/device", message: "Enter ABCD-EFGH" },
    });
    signIns.write({ loginId, text: "" });
    expect(await answer.promise).toEqual({ action: "accept" });
    await peer.closed.promise;
    expect(signIns.read({ loginId, cursor: 0 }).verification).toBeUndefined();
    const completed = signIns.read({ loginId, cursor: 0 });
    expect(changes).toEqual([
      { ...completed, status: "running" },
      { ...completed, status: "succeeded" },
    ]);
  });

  test("cancelling URL login releases the pending elicitation and clears its code", async () => {
    const peer = fakePeer([agentMethod]);
    const shown = Promise.withResolvers<void>();
    const result = Promise.withResolvers<{ action: string }>();
    const signIns = createSignIns({
      cwd: ".",
      requireAgent: () => Effect.succeed(launch),
      openPeer: (_launch, options) =>
        peer.openPeer(_launch, options).pipe(
          Effect.map((value) => ({
            ...value,
            authenticate: () =>
              Effect.promise(async () => {
                const response = options.onUrl!(
                  { elicitationId: "device", url: "https://example.com", message: "Private code" },
                  options.signal,
                );
                shown.resolve();
                result.resolve(await response);
              }),
          })),
        ),
    });
    const { loginId } = await runLifecycle(signIns.start({ harness: "codex", methodId: "oauth" }));
    await shown.promise;
    await runLifecycle(signIns.cancel({ loginId }));
    expect(await result.promise).toEqual({ action: "cancel" });
    expect(signIns.read({ loginId, cursor: 0 })).toMatchObject({ status: "cancelled" });
    expect(signIns.read({ loginId, cursor: 0 }).verification).toBeUndefined();
    await peer.closed.promise;
  });

  test("an agent method runs authenticate and reports success", async () => {
    const peer = fakePeer([agentMethod]);
    const signIns = createSignIns({
      cwd: ".",
      openPeer: peer.openPeer,
      requireAgent: () => Effect.succeed(launch),
    });
    const started = await runLifecycle(signIns.start({ harness: "claude", methodId: "oauth" }));
    expect(started).toMatchObject({ type: "agent", status: "running" });
    peer.authenticated.resolve();
    await peer.closed.promise;
    expect(signIns.read({ loginId: started.loginId, cursor: 0 }).status).toBe("succeeded");
    expect(peer.calls).toEqual(["authenticate:oauth", "close"]);
  });

  test("rejects a method the agent does not advertise", async () => {
    const peer = fakePeer([agentMethod]);
    const signIns = createSignIns({
      cwd: ".",
      openPeer: peer.openPeer,
      requireAgent: () => Effect.succeed(launch),
    });
    await rejects(runLifecycle(signIns.start({ harness: "claude", methodId: "made-up" })));
  });

  test.each([
    { id: "oauth-personal", name: "Log in with Google", type: "agent" },
    { ...antigravityMethod, args: undefined },
    { ...antigravityMethod, args: ["--login", "--gemini-dir", "other-profile"] },
  ] satisfies AcpAuthMethod[])(
    "blocks an unsupported Antigravity method: $id $args",
    async (method) => {
      const peer = fakePeer([method]);
      const signIns = createSignIns({
        cwd: ".",
        openPeer: peer.openPeer,
        requireAgent: () => Effect.succeed(antigravityLaunch),
        startTerminal: () => expect.unreachable("unsupported sign-in must not start a terminal"),
      });
      await rejects(
        runLifecycle(signIns.start({ harness: "antigravity", methodId: method.id })),
        /agy acp --login/,
      );
      expect(peer.calls).toEqual(["close"]);
      await runLifecycle(signIns.dispose());
    },
  );

  test("runs the advertised Antigravity terminal method and gives guidance if it fails", async () => {
    const terminal = manualTerminal();
    const peer = fakePeer([antigravityMethod]);
    const complete = Promise.withResolvers<void>();
    const signIns = createSignIns({
      cwd: ".",
      openPeer: peer.openPeer,
      requireAgent: () => Effect.succeed(antigravityLaunch),
      startTerminal: (agent, method, options) => {
        expect(agent).toEqual(antigravityLaunch);
        expect(method).toEqual(antigravityMethod);
        expect(peer.calls).toEqual(["close"]);
        return terminal.start!(agent, method, options);
      },
      onComplete: () => complete.resolve(),
    });
    const { loginId, type } = await runLifecycle(
      signIns.start({ harness: "antigravity", methodId: antigravityMethod.id }),
    );
    expect(type).toBe("terminal");
    terminal.exit.resolve(false);
    await complete.promise;
    const state = signIns.read({ loginId, cursor: 0 });
    expect(state.status).toBe("failed");
    expect(state.output).toContain("agy acp --login");
    await runLifecycle(signIns.dispose());
  });

  test("terminal output reads from a cursor and input reaches the command", async () => {
    const terminal = manualTerminal();
    const signIns = createSignIns({
      cwd: ".",
      openPeer: fakePeer([terminalMethod]).openPeer,
      requireAgent: () => Effect.succeed(launch),
      startTerminal: terminal.start,
    });
    const { loginId } = await runLifecycle(signIns.start({ harness: "claude", methodId: "login" }));
    terminal.print("Open https://claude.ai/x\n");
    const first = signIns.read({ loginId, cursor: 0 });
    terminal.print("Code: ");
    expect(signIns.read({ loginId, cursor: first.cursor }).output).toBe("Code: ");
    signIns.write({ loginId, text: "123-456" });
    expect(terminal.lines).toEqual(["123-456"]);
    terminal.exit.resolve(true);
    await terminal.exit.promise;
    expect(signIns.read({ loginId, cursor: 0 }).status).toBe("succeeded");
    expect(() => signIns.write({ loginId, text: "late" })).toThrow();
  });

  test("cancel ends a running sign-in as cancelled", async () => {
    const terminal = manualTerminal();
    const changes: object[] = [];
    const signIns = createSignIns({
      onJobChange: (job) => changes.push(job),
      cwd: ".",
      openPeer: fakePeer([terminalMethod]).openPeer,
      requireAgent: () => Effect.succeed(launch),
      startTerminal: terminal.start,
    });
    const { loginId } = await runLifecycle(signIns.start({ harness: "claude", methodId: "login" }));
    await runLifecycle(signIns.cancel({ loginId }));
    expect(signIns.read({ loginId, cursor: 0 }).status).toBe("cancelled");
    expect(changes.at(-1)).toMatchObject({ status: "cancelled", output: "Closing terminal" });
  });

  test("overlapping sign-ins of one harness leave no login that dispose cannot stop", async () => {
    const terminals = [manualTerminal(), manualTerminal()];
    let next = 0;
    const signIns = createSignIns({
      cwd: ".",
      openPeer: fakePeer([terminalMethod]).openPeer,
      requireAgent: () => Effect.succeed(launch),
      startTerminal: (agent, method, options) => terminals[next++]!.start!(agent, method, options),
    });
    await Promise.all([
      runLifecycle(signIns.start({ harness: "claude", methodId: "login" })),
      runLifecycle(signIns.start({ harness: "claude", methodId: "login" })),
    ]);
    await runLifecycle(signIns.dispose());
    expect(terminals.map((terminal) => terminal.cancelled())).toEqual([true, true]);
  });

  test("a sign-in that finishes starting after dispose is cancelled at once", async () => {
    const terminal = manualTerminal();
    const peer = fakePeer([terminalMethod]);
    const opening = Promise.withResolvers<void>();
    const signIns = createSignIns({
      cwd: ".",
      openPeer: (agent, options) =>
        Effect.promise(() => opening.promise).pipe(Effect.andThen(peer.openPeer(agent, options))),
      requireAgent: () => Effect.succeed(launch),
      startTerminal: terminal.start,
    });
    const started = runLifecycle(signIns.start({ harness: "claude", methodId: "login" }));
    await runLifecycle(signIns.dispose());
    opening.resolve();
    expect((await started).status).toBe("cancelled");
    expect(terminal.cancelled()).toBe(true);
  });

  test("sign-out requires the agent's logout capability", async () => {
    const without = fakePeer([agentMethod]);
    const signIns = createSignIns({
      cwd: ".",
      openPeer: without.openPeer,
      requireAgent: () => Effect.succeed(launch),
    });
    await rejects(runLifecycle(signIns.signOut({ harness: "claude" })));
    const withLogout = fakePeer([agentMethod], { logout: true });
    await runLifecycle(
      createSignIns({
        cwd: ".",
        openPeer: withLogout.openPeer,
        requireAgent: () => Effect.succeed(launch),
      }).signOut({ harness: "claude" }),
    );
    expect(withLogout.calls).toEqual(["logout", "close"]);
  });
});
