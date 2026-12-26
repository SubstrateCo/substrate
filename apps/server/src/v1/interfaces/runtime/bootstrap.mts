export const interfaceRuntimeLimits = {
  inputBytes: 1_000_000,
  scriptBytes: 64_000,
  outputBytes: 500_000,
  valueDepth: 64,
  inputDepth: 32,
  inputValues: 50_000,
  executionMs: 1_000,
  wallMs: 3_000,
  heapMb: 64,
  concurrentRuns: 2,
} as const;

/** Called only by the trusted subprocess entrypoint, before loading program input. */
export function confineRunnerProcess(): void {
  if (Number(process.versions.node.split(".")[0]) < 26) process.exit(78);
  const forbidden = ["net", "fs.write", "child", "worker", "addons", "wasi", "inspector"];
  if (forbidden.some((scope) => process.permission.has(scope))) process.exit(78);
  // Bun supplies a minimal Windows OS environment even for env: {}. Remove it
  // before evaluating a program, as well as withholding process from the guest.
  for (const name of Object.keys(process.env)) delete process.env[name];
}
