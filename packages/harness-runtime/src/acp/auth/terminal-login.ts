import { HarnessError } from "../../errors.ts";
import { runtimeLimits } from "../../limits.ts";
import {
  launch,
  overrideEnvironment,
  stopProcess,
  type NativeProcess,
} from "../../process/process.ts";
import type { AcpAuthMethod, AcpLaunch } from "../api.ts";
import { isAntigravityTerminalLogin } from "./auth.ts";
import { Deferred, Effect } from "effect";

const { terminalTimeoutMs: loginTimeoutMs } = runtimeLimits.auth;

const blockedEnvironment = [
  /^PATH$/,
  /^PATHEXT$/,
  /^COMSPEC$/,
  /^SYSTEMROOT$/,
  /^LD_/,
  /^DYLD_/,
  /^NODE_OPTIONS$/,
  /^NODE_PATH$/,
  /^NODE_EXTRA_CA_CERTS$/,
  /^NODE_TLS_REJECT_UNAUTHORIZED$/,
  /^ELECTRON_/,
  /_PROXY$/,
  /^SSL_/,
  /^CURL_CA_BUNDLE$/,
  /^REQUESTS_CA_BUNDLE$/,
];

export function allowedLoginEnvironmentKey(key: string): boolean {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return false;
  const upper = key.toUpperCase();
  return !blockedEnvironment.some((pattern) => pattern.test(upper));
}

export function loginEnvironment(method: Pick<AcpAuthMethod, "env">) {
  const env = method.env ?? {};
  for (const key of Object.keys(env))
    if (!allowedLoginEnvironmentKey(key))
      throw new HarnessError(
        "invalid-config",
        "The sign-in method sets an environment variable Substrate does not allow.",
      );
  return { ...env };
}

// oxlint-disable-next-line no-control-regex -- terminal escapes are control characters.
const ansiPattern = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;
// Other control characters except tab and newline.
const controlPattern = /(?![\t\n])\p{Cc}/gu;

export function stripAnsi(text: string): string {
  return text.replace(ansiPattern, "").replace(/\r\n?/g, "\n").replace(controlPattern, "");
}

export interface TerminalLogin {
  write(line: string): void;
  cancel(): Effect.Effect<void>;
  done: Effect.Effect<boolean>;
}

export function startTerminalLogin(
  agent: AcpLaunch,
  method: AcpAuthMethod,
  options: {
    cwd: string;
    onOutput: (text: string) => void;
    timeoutMs?: number;
  },
): TerminalLogin {
  if (method.type !== "terminal")
    throw new HarnessError(
      "unsupported-capability",
      "This sign-in method is not a terminal login.",
    );
  const args = method.args ?? [];
  if (args.some((arg) => arg.includes("\0")))
    throw new HarnessError("invalid-config", "The sign-in method has invalid arguments.");
  // Like T3Code, run Antigravity without display variables to get the link
  // and code prompt. Keep the same profile as the ACP connection.
  const env =
    agent.harness === "antigravity" && isAntigravityTerminalLogin(method)
      ? overrideEnvironment(agent.env ?? {}, { DISPLAY: undefined, WAYLAND_DISPLAY: undefined })
      : { ...loginEnvironment(method), ...agent.env };
  let child: NativeProcess;
  try {
    child = launch(agent.command, [...agent.args, ...args], options.cwd, env);
  } catch (cause) {
    throw new HarnessError("process-spawn", "Cannot start the sign-in command.", { cause });
  }
  let cancelled = false;
  const decoders = [new TextDecoder(), new TextDecoder()];
  const forward = (index: number) => (chunk: Buffer) => {
    const text = stripAnsi(decoders[index]!.decode(chunk, { stream: true }));
    if (text) options.onOutput(text);
  };
  child.stdout.on("data", forward(0));
  child.stderr.on("data", forward(1));
  child.stdin.on("error", () => {});
  const exited = Deferred.makeUnsafe<boolean>();
  child.once("error", () => Deferred.doneUnsafe(exited, Effect.succeed(false)));
  child.once("close", (code) =>
    Deferred.doneUnsafe(exited, Effect.succeed(!cancelled && code === 0)),
  );
  const done = Deferred.await(exited).pipe(
    Effect.timeoutOrElse({
      duration: options.timeoutMs ?? loginTimeoutMs,
      orElse: () => stopProcess(child).pipe(Effect.as(false)),
    }),
  );
  return {
    write(line) {
      if (/[\r\n\0]/.test(line))
        throw new HarnessError("INVALID_INPUT", "Send one line at a time.");
      if (!child.stdin.writable)
        throw new HarnessError("process-write", "The sign-in command is not reading input.");
      child.stdin.write(`${line}\n`);
    },
    cancel: Effect.fnUntraced(function* () {
      cancelled = true;
      yield* stopProcess(child);
    }),
    done,
  };
}
