import * as nativeProcess from "../../process/process.ts";
import type { AcpAuthMethod, AcpLaunch } from "../api.ts";
import {
  allowedLoginEnvironmentKey,
  loginEnvironment,
  startTerminalLogin,
  stripAnsi,
} from "./terminal-login.ts";
import { describe, expect, spyOn, test } from "bun:test";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { PassThrough } from "node:stream";

const script = `
const [mode, ...rest] = process.argv.slice(1);
if (mode === "argv") { console.log(JSON.stringify(rest)); process.exit(0); }
if (mode === "env") { console.log(process.env.LOGIN_REGION ?? "none"); process.exit(0); }
if (mode === "fail") { console.error("\\u001b[31mdenied\\u001b[0m"); process.exit(3); }
if (mode === "code") {
  console.log("Open https://example.com/device and paste the code:");
  for await (const line of console) { process.exit(line === "123-456" ? 0 : 1); }
}
if (mode === "hang") setInterval(() => {}, 1000);
`;
const launch: AcpLaunch = {
  harness: "claude",
  command: process.execPath,
  args: ["-e", script],
  version: "1.0.0",
};
const method = (args: string[], env?: Record<string, string>): AcpAuthMethod => ({
  id: "login",
  name: "Log in",
  type: "terminal",
  args,
  env,
});

function run(args: string[], env?: Record<string, string>) {
  const chunks: string[] = [];
  const waiters: { text: string; resolve(): void }[] = [];
  const output = () => chunks.join("");
  const login = startTerminalLogin(launch, method(args, env), {
    cwd: tmpdir(),
    onOutput: (text) => {
      chunks.push(text);
      for (const waiter of waiters.splice(0))
        if (output().includes(waiter.text)) waiter.resolve();
        else waiters.push(waiter);
    },
  });
  const printed = (text: string) =>
    output().includes(text)
      ? Promise.resolve()
      : new Promise<void>((resolve) => waiters.push({ text, resolve }));
  return { login, output, printed };
}

describe("terminal login environment", () => {
  test("refuses keys that change program lookup, loading, proxies, or TLS trust", () => {
    for (const key of [
      "PATH",
      "Path",
      "LD_PRELOAD",
      "DYLD_INSERT_LIBRARIES",
      "NODE_OPTIONS",
      "NODE_EXTRA_CA_CERTS",
      "HTTPS_PROXY",
      "all_proxy",
      "SSL_CERT_FILE",
      "ELECTRON_RUN_AS_NODE",
      "BAD-KEY",
    ])
      expect(allowedLoginEnvironmentKey(key)).toBe(false);
    expect(allowedLoginEnvironmentKey("CLAUDE_CONFIG_DIR")).toBe(true);
  });

  test("a method that sets a refused key does not start", () => {
    expect(() => loginEnvironment(method([], { NODE_OPTIONS: "--require x" }))).toThrow();
    expect(() => run(["argv"], { PATH: "/tmp" })).toThrow();
  });
});

describe("terminal output", () => {
  test("strips colour, cursor, and hyperlink escapes and keeps the text", () => {
    expect(
      stripAnsi(
        "\u001b[1;32mDone\u001b[0m\r\n\u001b]8;;https://a.test\u0007link\u001b]8;;\u0007\u001b[2K\rnext",
      ),
    ).toBe("Done\nlink\nnext");
  });

  test("strips other control characters but keeps tabs and newlines", () => {
    expect(stripAnsi("a\tb\u0000\u0008c\u007f\u0085d\n")).toBe("a\tbcd\n");
  });
});

describe("terminal login process", () => {
  test("a stdin pipe error after exit does not change the completed login", async () => {
    const child: Pick<nativeProcess.NativeProcess, "stdin" | "stdout" | "stderr"> & EventEmitter =
      Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
      });
    const spawn = spyOn(nativeProcess, "launch").mockImplementation(() => {
      // SAFETY: this fake supplies the streams and process events used by startTerminalLogin.
      return child as nativeProcess.NativeProcess;
    });
    try {
      const { login } = run(["argv"]);
      child.emit("close", 0, null);
      expect(await login.done).toBe(true);
      expect(() =>
        child.stdin.emit("error", Object.assign(new Error("closed pipe"), { code: "EPIPE" })),
      ).not.toThrow();
      expect(await login.done).toBe(true);
    } finally {
      spawn.mockRestore();
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
    }
  });

  test("passes each method argument as its own argv entry, without a shell", async () => {
    const { login, output } = run(["argv", "--flag", "two words", "$(echo no)"]);
    expect(await login.done).toBe(true);
    expect(JSON.parse(output())).toEqual(["--flag", "two words", "$(echo no)"]);
  });

  test("applies the method's allowed environment", async () => {
    const { login, output } = run(["env"], { LOGIN_REGION: "eu" });
    expect(await login.done).toBe(true);
    expect(output().trim()).toBe("eu");
  });

  test("a non-zero exit fails and stderr arrives without escapes", async () => {
    const { login, output } = run(["fail"]);
    expect(await login.done).toBe(false);
    const text = output();
    expect(text).toContain("denied");
    expect(text).not.toContain("\u001b");
  });

  test("an input line reaches the login command", async () => {
    const { login, printed } = run(["code"]);
    await printed("paste the code");
    login.write("123-456");
    expect(await login.done).toBe(true);
    expect(() => login.write("two\nlines")).toThrow();
  });

  test("cancel stops the login command and fails it", async () => {
    const { login } = run(["hang"]);
    await login.cancel();
    expect(await login.done).toBe(false);
  });
});
