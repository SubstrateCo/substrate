import { StorageError } from "../errors.ts";
import { daemonLayer } from "../runtime/daemon.ts";
import { compiledExecutable } from "../runtime/executable.ts";
import { manageService, type ServiceAction } from "../service-manager/service.ts";
import { acquireDataLock } from "../storage/lock.ts";
import { readPairing } from "../storage/state.ts";
import { openFileVault } from "../vault/cipher.ts";
import { localBootstrap } from "./local-bootstrap.ts";
import { pairDevice } from "./pair.ts";
import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Console, Effect, Layer, Option } from "effect";
import { Command, Flag } from "effect/cli";
import { readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";

const dataDir = Flag.String("data-dir").pipe(
  Flag.withDefault(join(homedir(), ".substrate", "agent-device")),
);
const apiUrl = Flag.String("api-url").pipe(Flag.optional);
const io = <A>(task: () => Promise<A>) =>
  Effect.tryPromise({ try: task, catch: (cause) => new StorageError({ cause }) });
const serve = Command.make(
  "serve",
  {
    dataDir,
    apiUrl,
    host: Flag.String("host").pipe(Flag.withDefault("127.0.0.1")),
    port: Flag.Int("port").pipe(Flag.withDefault(43121)),
    bootstrap: Flag.String("local-bootstrap-file").pipe(Flag.optional),
  },
  ({ dataDir, apiUrl, host, port, bootstrap }) =>
    Layer.launch(
      daemonLayer({
        dataDir: resolve(dataDir),
        host,
        port,
        apiUrl: Option.getOrUndefined(apiUrl),
        localBootstrapFile: Option.getOrUndefined(bootstrap),
      }),
    ),
);
const pair = Command.make(
  "pair",
  { dataDir, apiUrl: Flag.String("api-url") },
  ({ dataDir, apiUrl }) => pairDevice(resolve(dataDir), apiUrl).pipe(Effect.scoped),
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
const unpair = Command.make(
  "unpair",
  { dataDir },
  Effect.fn(function* ({ dataDir }) {
    const directory = resolve(dataDir);
    yield* acquireDataLock(directory);
    const cipher = yield* io(() => openFileVault(directory));
    const state = yield* io(() => readPairing(directory, cipher));
    // Device credentials intentionally cannot invoke owner revoke. Remove local authority only.
    yield* io(() => rm(join(directory, "pairing.json")));
    yield* Console.log(
      `Unpaired device ${state.credentials.deviceId}. Revoke it in workspace device settings to end platform access.`,
    );
  }, Effect.scoped),
);
const executable = Flag.String("executable").pipe(Flag.withDefault(process.execPath));
const serviceCommand = (action: ServiceAction) =>
  Command.make(
    action,
    {
      dataDir,
      apiUrl,
      executable,
      localBootstrapFile: Flag.String("local-bootstrap-file").pipe(Flag.optional),
    },
    Effect.fn(function* (options) {
      if (!isAbsolute(options.executable))
        throw new Error("Service executable must be an absolute compiled binary path.");
      if (action === "install" && options.executable === process.execPath && !compiledExecutable)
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
    serviceCommand("uninstall"),
    serviceCommand("status"),
  ]),
);
export const command = Command.make("substrate-device").pipe(
  Command.withSubcommands([serve, pair, bootstrap, status, unpair, service]),
);

export async function runCli() {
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
