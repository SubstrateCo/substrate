import type { AcpAuthMethod, AcpLaunch, AcpPeer, AcpUrlResponse, OpenAcpPeer } from "./acp/api.ts";
import type { TerminalLogin } from "./acp/auth/terminal-login.ts";
import { createSignIns } from "./sign-in.ts";
import { describe, expect, test } from "bun:test";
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
      additionalDirectories: false,
      systemPrompt: { append: false, override: false },
      mcp: { http: false, sse: false, stdio: false, acp: false },
      steering: "none",
      logout: options.logout ?? false,
      authStatus: false,
    },
    authMethods: methods,
    probeConfigOptions: async () => [],
    authStatus: async () => ({ state: "unknown" }),
    authenticate: async (methodId: string) => {
      calls.push(`authenticate:${methodId}`);
      await authenticated.promise;
    },
    logout: async () => {
      calls.push("logout");
    },
    close: async () => {
      calls.push("close");
      closed.resolve();
    },
  };
  const openPeer: OpenAcpPeer = async () => peer;
  return { openPeer, calls, authenticated, closed };
}

function manualTerminal() {
  let onOutput: (text: string) => void = () => {};
  const exit = Promise.withResolvers<boolean>();
  const lines: string[] = [];
  let cancelled = false;
  const login: TerminalLogin = {
    write: (line) => void lines.push(line),
    cancel: async () => {
      cancelled = true;
      exit.resolve(false);
    },
    done: exit.promise,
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

describe("native sign-in", () => {
  test("dispose closes a peer even when authentication ignores cancellation", async () => {
    const peer = fakePeer([agentMethod]);
    const signIns = createSignIns({
      cwd: ".",
      requireAgent: async () => launch,
      openPeer: peer.openPeer,
    });
    await signIns.start({ harness: "claude", methodId: "oauth" });
    await signIns.dispose();
    expect(peer.calls).toEqual(["authenticate:oauth", "close"]);
  });

  test.each(["http://example.com", "javascript:alert(1)", "https://user:secret@example.com"])(
    "URL login refuses unsafe verification URL %s",
    async (url) => {
      const peer = fakePeer([agentMethod]);
      const answer = Promise.withResolvers<AcpUrlResponse>();
      const signIns = createSignIns({
        cwd: ".",
        requireAgent: async () => launch,
        openPeer: async (_launch, options) => ({
          ...(await peer.openPeer(_launch, options)),
          authenticate: async () => {
            answer.resolve(
              await options.onUrl!(
                { elicitationId: "device", url, message: "Private code" },
                options.signal,
              ),
            );
          },
        }),
      });
      const { loginId } = await signIns.start({ harness: "codex", methodId: "oauth" });
      expect(await answer.promise).toEqual({ action: "decline" });
      expect(signIns.read({ loginId, cursor: 0 }).verification).toBeUndefined();
      await peer.closed.promise;
    },
  );

  test("URL login waits for the user to open the verification page and keeps it out of output", async () => {
    const peer = fakePeer([agentMethod]);
    const answer = Promise.withResolvers<AcpUrlResponse>();
    const shown = Promise.withResolvers<void>();
    const signIns = createSignIns({
      cwd: ".",
      requireAgent: async () => launch,
      openPeer: async (_launch, options) => ({
        ...(await peer.openPeer(_launch, options)),
        authenticate: async () => {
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
        },
      }),
    });
    const { loginId } = await signIns.start({ harness: "codex", methodId: "oauth" });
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
  });

  test("cancelling URL login releases the pending elicitation and clears its code", async () => {
    const peer = fakePeer([agentMethod]);
    const shown = Promise.withResolvers<void>();
    const result = Promise.withResolvers<{ action: string }>();
    const signIns = createSignIns({
      cwd: ".",
      requireAgent: async () => launch,
      openPeer: async (_launch, options) => ({
        ...(await peer.openPeer(_launch, options)),
        authenticate: async () => {
          const response = options.onUrl!(
            { elicitationId: "device", url: "https://example.com", message: "Private code" },
            options.signal,
          );
          shown.resolve();
          result.resolve(await response);
        },
      }),
    });
    const { loginId } = await signIns.start({ harness: "codex", methodId: "oauth" });
    await shown.promise;
    await signIns.cancel({ loginId });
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
      requireAgent: async () => launch,
    });
    const started = await signIns.start({ harness: "claude", methodId: "oauth" });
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
      requireAgent: async () => launch,
    });
    await rejects(signIns.start({ harness: "claude", methodId: "made-up" }));
  });

  test("terminal output reads from a cursor and input reaches the command", async () => {
    const terminal = manualTerminal();
    const signIns = createSignIns({
      cwd: ".",
      openPeer: fakePeer([terminalMethod]).openPeer,
      requireAgent: async () => launch,
      startTerminal: terminal.start,
    });
    const { loginId } = await signIns.start({ harness: "claude", methodId: "login" });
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
    const signIns = createSignIns({
      cwd: ".",
      openPeer: fakePeer([terminalMethod]).openPeer,
      requireAgent: async () => launch,
      startTerminal: terminal.start,
    });
    const { loginId } = await signIns.start({ harness: "claude", methodId: "login" });
    await signIns.cancel({ loginId });
    expect(signIns.read({ loginId, cursor: 0 }).status).toBe("cancelled");
  });

  test("overlapping sign-ins of one harness leave no login that dispose cannot stop", async () => {
    const terminals = [manualTerminal(), manualTerminal()];
    let next = 0;
    const signIns = createSignIns({
      cwd: ".",
      openPeer: fakePeer([terminalMethod]).openPeer,
      requireAgent: async () => launch,
      startTerminal: (agent, method, options) => terminals[next++]!.start!(agent, method, options),
    });
    await Promise.all([
      signIns.start({ harness: "claude", methodId: "login" }),
      signIns.start({ harness: "claude", methodId: "login" }),
    ]);
    await signIns.dispose();
    expect(terminals.map((terminal) => terminal.cancelled())).toEqual([true, true]);
  });

  test("a sign-in that finishes starting after dispose is cancelled at once", async () => {
    const terminal = manualTerminal();
    const peer = fakePeer([terminalMethod]);
    const opening = Promise.withResolvers<void>();
    const signIns = createSignIns({
      cwd: ".",
      openPeer: async (agent, options) => {
        await opening.promise;
        return peer.openPeer(agent, options);
      },
      requireAgent: async () => launch,
      startTerminal: terminal.start,
    });
    const started = signIns.start({ harness: "claude", methodId: "login" });
    await signIns.dispose();
    opening.resolve();
    expect((await started).status).toBe("cancelled");
    expect(terminal.cancelled()).toBe(true);
  });

  test("sign-out requires the agent's logout capability", async () => {
    const without = fakePeer([agentMethod]);
    const signIns = createSignIns({
      cwd: ".",
      openPeer: without.openPeer,
      requireAgent: async () => launch,
    });
    await rejects(signIns.signOut({ harness: "claude" }));
    const withLogout = fakePeer([agentMethod], { logout: true });
    await createSignIns({
      cwd: ".",
      openPeer: withLogout.openPeer,
      requireAgent: async () => launch,
    }).signOut({ harness: "claude" });
    expect(withLogout.calls).toEqual(["logout", "close"]);
  });
});
