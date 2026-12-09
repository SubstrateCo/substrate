import { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import { sandboxRequest, type SandboxLaunch } from "./policy.ts";
import type { MxcProcess } from "@microsoft/mxc-sdk/v1";
import { Readable, Writable } from "node:stream";

export async function startSandbox(launch: SandboxLaunch) {
  // Keep the SDK external in Electron: its native FFI assets resolve from its package.
  const sdk = await import("@microsoft/mxc-sdk/v1");
  const support = sdk.getPlatformSupport();
  const backends = { win32: "processcontainer", darwin: "seatbelt", linux: "bubblewrap" } as const;
  const required =
    process.platform === "win32" || process.platform === "darwin"
      ? backends[process.platform]
      : backends.linux;
  if (!support.isSupported || !support.availableMethods.includes(required))
    throw new HarnessError(
      "unsupported-capability",
      "MXC process isolation is unavailable on this computer.",
    );
  const child = await sdk.spawn(sandboxRequest(launch));
  const stdin = child.standardInput;
  const stdout = child.standardOutput;
  const stderr = child.standardError;
  if (!stdin || !stdout || !stderr) {
    child.kill();
    await child.wait();
    throw new HarnessError(
      "unsupported-capability",
      "MXC did not provide agent input/output pipes.",
    );
  }
  // Own the streams before wait: MXC drains any untaken streams itself.
  const completion = child.wait();
  void completion.catch(() => {});
  let stopping: Promise<void> | undefined;
  return {
    // SAFETY: MXC's piped Node stdout emits Buffer (Uint8Array); only ambient
    // Node/DOM stream declarations differ at the ACP boundary.
    transport: {
      output: Writable.toWeb(stdin),
      input: Readable.toWeb(stdout) as ReadableStream<Uint8Array>,
    },
    completion,
    stderr,
    stop() {
      stopping ??= stopSandbox(child, stdin, completion);
      return stopping;
    },
  };
}

async function stopSandbox(child: MxcProcess, stdin: Writable, completion: Promise<unknown>) {
  // ACP agents exit on EOF. Let them close their private servers before killing
  // the whole scope. Never leave a native process behind after the grace period.
  stdin.on("error", () => {});
  stdin.end();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const exited = await Promise.race([
      completion.then(() => true),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), runtimeLimits.process.stopTimeoutMs);
      }),
    ]);
    if (!exited) {
      child.kill();
      await completion;
    }
  } catch (error) {
    child.kill();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
