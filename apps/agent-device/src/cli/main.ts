import { StorageError } from "../errors.ts";
import { serveDevice } from "../runtime/daemon.ts";
import { compiledExecutable } from "../runtime/executable.ts";
import { configuredPreviewCapture } from "../runtime/preview-capture.ts";
import { manageService, type ServiceAction } from "../service-manager/service.ts";
import { localBootstrap } from "./local-bootstrap.ts";
import { pairDevice } from "./pair.ts";
import { runSkillsCli } from "./skills-cli.ts";
import { unpairDevice } from "./unpair.ts";
import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Console, Effect, Option } from "effect";
import { Command, Flag } from "effect/cli";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";

const dataDir = Flag.String("data-dir").pipe(
  Flag.withDefault(join(homedir(), ".substrate", "agent-device")),
);
const apiUrl = Flag.String("api-url").pipe(
  Flag.withDefault(process.env.SUBSTRATE_API_URL ?? "https://api.substrateco.xyz"),
);
const io = <A>(task: () => Promise<A>) =>
  Effect.tryPromise({ try: task, catch: (cause) => new StorageError({ cause }) });
const serve = Command.make(
  "serve",
  {
    dataDir,
    apiUrl: Flag.String("api-url").pipe(Flag.optional),
    host: Flag.String("host").pipe(Flag.withDefault("127.0.0.1")),
    port: Flag.Int("port").pipe(Flag.withDefault(43121)),
    bootstrap: Flag.String("local-bootstrap-file").pipe(Flag.optional),
  },
  ({ dataDir, apiUrl, host, port, bootstrap }) =>
    Effect.scoped(
      serveDevice({
        dataDir: resolve(dataDir),
        host,
        port,
        apiUrl: Option.getOrUndefined(apiUrl),
        localBootstrapFile: Option.getOrUndefined(bootstrap),
        capturePreview: configuredPreviewCapture(process.env),
      }),
    ),
);
const pair = Command.make("pair", { dataDir, apiUrl }, ({ dataDir, apiUrl }) =>
  pairDevice(resolve(dataDir), apiUrl).pipe(Effect.scoped),
);
const bootstrap = Command.make(
  "local-bootstrap",
  { dataDir, pairingFile: Flag.String("pairing-file").pipe(Flag.optional) },
  ({ dataDir, pairingFile }) =>
    localBootstrap(resolve(dataDir), Option.getOrUndefined(pairingFile)).pipe(
      Effect.flatMap((identity) => Console.log(JSON.stringify(identity))),
    ),
);
const status = Command.make(
  "status",
  { dataDir },
  Effect.fn(function* ({ dataDir }) {
    const runtime = yield* io(async () =>
      z
        .object({ url: z.url(), deviceId: z.uuid(), pid: z.number() })
        .parse(JSON.parse(await readFile(join(resolve(dataDir), "runtime.json"), "utf8"))),
    );
    const response = yield* io(() =>
      fetch(`${runtime.url}/v1/descriptor`, {
        redirect: "error",
        signal: AbortSignal.timeout(3000),
      }),
    );
    yield* Console.log(yield* io(() => response.text()));
  }),
);
const unpair = Command.make("unpair", { dataDir }, ({ dataDir }) =>
  unpairDevice(resolve(dataDir)).pipe(Effect.scoped),
);
const executable = Flag.String("executable").pipe(Flag.withDefault(process.execPath));
const serviceCommand = (action: ServiceAction) =>
  Command.make(
    action,
    {
      dataDir,
      apiUrl: Flag.String("api-url").pipe(Flag.optional),
      executable,
      localBootstrapFile: Flag.String("local-bootstrap-file").pipe(Flag.optional),
    },
    Effect.fn(function* (options) {
      if (!isAbsolute(options.executable))
        throw new Error("Service executable must be an absolute compiled binary path.");
      if (
        (action === "install" || action === "create") &&
        options.executable === process.execPath &&
        !compiledExecutable
      )
        throw new Error(
          "Pass --executable with the compiled substrate-device binary when installing from source.",
        );
      yield* Console.log(
        yield* io(() =>
          manageService(action, {
            executable: options.executable,
            dataDir: resolve(options.dataDir),
            apiUrl: Option.getOrUndefined(options.apiUrl),
            localBootstrapFile: Option.getOrUndefined(options.localBootstrapFile),
          }),
        ),
      );
    }),
  );
const service = Command.make("service").pipe(
  Command.withSubcommands([
    serviceCommand("install"),
    serviceCommand("create"),
    serviceCommand("presence"),
    serviceCommand("uninstall"),
    serviceCommand("status"),
  ]),
);
export const command = Command.make("substrate-device").pipe(
  Command.withSubcommands([serve, pair, bootstrap, status, unpair, service]),
);

export async function runCli() {
  const skills = process.argv.indexOf("__skills-cli");
  if (skills >= 0) return runSkillsCli(skills);
  const adapter = process.argv.indexOf("__acp-adapter");
  if (adapter >= 0) {
    const script = process.argv[adapter + 1];
    if (!script || !isAbsolute(script))
      throw new Error("Adapter requires an absolute script path.");
    await import(pathToFileURL(script).href);
    return;
  }
  if (process.argv.includes("__harness-worker")) await import("../worker/harness-worker.ts");
  else if (process.argv.includes("__smoke-test")) await (await import("./smoke.ts")).smokeTest();
  else
    BunRuntime.runMain(
      command.pipe(Command.run({ version: "0.1.0" }), Effect.provide(BunServices.layer)),
    );
}
if (import.meta.main) await runCli();
