import {
  harnessKinds,
  harnessConfigurationSchema,
  type HarnessCommand,
  type HarnessCommandResult,
  type HarnessConfiguration,
  type HarnessKind,
} from "@substrate/contracts/harness-runtime";

import { inspectAgent, requireAgent } from "./acp/detect/detect.ts";
import { openAcpPeer } from "./acp/index.ts";
import { readQuota } from "./acp/read-quota.ts";
import { materialize } from "./agent-folder/config.ts";
import { HarnessError } from "./errors.ts";
import { createHostEvents } from "./host/events.ts";
import { createHostFiles } from "./host/files.ts";
import { createHostSessions } from "./host/sessions.ts";
import type { HarnessHostOptions, HostClock, RuntimeHarnessHost } from "./host/types.ts";
import { createInstalls } from "./install/jobs.ts";
import { createUpdateChecks } from "./install/updates.ts";
import { discoverModels } from "./models/discover.ts";
import { createHarnessReadiness } from "./models/readiness.ts";
import { closeFailures, nativeCall, runLifecycle, type NativeLifecycleError } from "./native.ts";
import { resetSearchPath, searchPath } from "./process/shell-path.ts";
import { createSignIns } from "./sign-in.ts";
import { Effect } from "effect";
import { mkdir, realpath } from "node:fs/promises";

const systemClock: HostClock = {
  now: () => Date.now(),
  later(callback, milliseconds) {
    const timer = setTimeout(callback, milliseconds);
    timer.unref();
    return () => clearTimeout(timer);
  },
};

/** Composes the runtime's session, file, authentication, and installation services. */
export function createHarnessHost<Binding = unknown>(
  options: HarnessHostOptions<Binding>,
): Promise<RuntimeHarnessHost> {
  return runLifecycle(
    Effect.gen(function* (): Effect.fn.Return<RuntimeHarnessHost, NativeLifecycleError> {
      yield* nativeCall(() => mkdir(options.accountDirectory, { recursive: true }));
      const accountDirectory = yield* nativeCall(() => realpath(options.accountDirectory));
      const configurations = new Map<string, HarnessConfiguration>();
      for (const input of options.resumeConfigurations ?? []) {
        const configuration = harnessConfigurationSchema.parse(input);
        configurations.set(configuration.organizationId, configuration);
      }
      const clock = options.clock ?? systemClock;
      let disposed = false;
      let disposal: Promise<void> | undefined;
      const assertOpen = () => {
        if (disposed) throw new HarnessError("disposed", "Harness host is disposed.");
      };
      const assertHarness = (input: { harness: HarnessKind }) => {
        assertOpen();
        if (!harnessKinds.includes(input.harness))
          throw new HarnessError("invalid-harness", "Unknown harness.");
      };
      const events = createHostEvents(clock, options.log);
      const authChanged = (harness: HarnessKind) => {
        readiness.invalidateModels(harness);
        options.onAuthChange?.(harness);
      };
      const sessions = yield* createHostSessions({
        accountDirectory,
        configurations,
        clock,
        emit: events.emit,
        tools: options.tools,
        credentials: options.credentials,
        connect: options.connect,
        detectionEnvironment: options.detectionEnvironment,
        executionProbe: options.executionProbe,
        log: options.log,
        onAuthChange: authChanged,
        keepAliveMs: options.keepAliveMs,
        interruptGraceMs: options.interruptGraceMs,
        installing: (harness) => installs.running(harness),
      });
      const files = createHostFiles({
        accountDirectory,
        log: options.log,
        configurations,
        clock,
        sessions,
        assertOpen,
      });
      const modelDiscovery = new AbortController();
      const signIns = createSignIns({
        cwd: accountDirectory,
        openPeer: (launch, input) => openAcpPeer(launch, { ...input, log: options.log }),
        requireAgent: (harness) => requireAgent(harness, options.detectionEnvironment),
        log: options.log,
        onComplete: authChanged,
        ...options.signIn,
      });
      const updateChecks = options.updates ?? createUpdateChecks({ signal: modelDiscovery.signal });
      const installs = createInstalls({
        cwd: accountDirectory,
        searchPath,
        resetSearchPath,
        inspect: (harness) => inspectAgent(harness, options.detectionEnvironment),
        latest: (harness) => updateChecks.latest(harness),
        isBusy: (harness) => sessions.harnessBusy(harness),
        onComplete: (harness) => {
          readiness.invalidate(harness);
          // Replaced CLIs may also change model inventory or authentication.
          options.onAuthChange?.(harness);
        },
        beforeStart: (harness) => readiness.stopProbes(harness),
        ...options.install,
      });
      const readiness = createHarnessReadiness({
        now: () => clock.now(),
        detect: (harness) => inspectAgent(harness, options.detectionEnvironment),
        discover: (launch, directory, signal) =>
          discoverModels(launch, directory, signal, options.log),
        latest: (harness) => updateChecks.latest(harness),
        isBusy: (harness) => sessions.harnessBusy(harness) || installs.running(harness),
        isUpdating: (harness) => installs.running(harness),
        onChange: (harness) => options.onStatusChange?.(harness),
      });

      return {
        ...files.methods,
        async readQuota(input) {
          assertHarness(input);
          const { harness } = input;
          if (installs.running(harness)) return null;
          return runLifecycle(
            readQuota(harness, accountDirectory, modelDiscovery.signal).pipe(
              Effect.orElseSucceed(() => null),
            ),
            modelDiscovery.signal,
          );
        },
        async listModels(scope) {
          assertOpen();
          return runLifecycle(
            Effect.gen(function* () {
              const directory = scope.agentId
                ? yield* files.directory({ ...scope, agentId: scope.agentId })
                : accountDirectory;
              return yield* readiness.models(scope.harness, directory);
            }),
          );
        },
        configure(input) {
          return runLifecycle(
            Effect.gen(function* () {
              assertOpen();
              const configuration = harnessConfigurationSchema.parse(input);
              const conflicts = yield* materialize(accountDirectory, configuration, options.log);
              configurations.set(configuration.organizationId, configuration);
              // Retire stale sessions. A new open checks the folder again, including after repair.
              yield* sessions.configure(configuration, conflicts);
            }),
          );
        },
        async inspect(input) {
          assertOpen();
          if (input?.refresh) resetSearchPath();
          return runLifecycle(readiness.inspect(input?.refresh));
        },
        closeOrganization: (organizationId) =>
          runLifecycle(sessions.closeOrganization(organizationId)),
        resetMcpConnection: (input) => runLifecycle(sessions.resetMcpConnection(input)),
        async signIn(input) {
          assertHarness(input);
          return runLifecycle(signIns.start(input));
        },
        async readSignIn(input) {
          assertOpen();
          return signIns.read(input);
        },
        async sendSignInInput(input) {
          assertOpen();
          signIns.write(input);
        },
        async cancelSignIn(input) {
          assertOpen();
          await runLifecycle(signIns.cancel(input));
        },
        async signOut(input) {
          assertHarness(input);
          return runLifecycle(
            signIns
              .signOut(input)
              .pipe(Effect.ensuring(Effect.sync(() => authChanged(input.harness)))),
          );
        },
        async installHarness(input) {
          assertHarness(input);
          return runLifecycle(installs.start(input));
        },
        async readInstall(input) {
          assertOpen();
          return installs.read(input);
        },
        async cancelInstall(input) {
          assertOpen();
          await runLifecycle(installs.cancel(input));
        },
        async execute<C extends HarnessCommand>(command: C): Promise<HarnessCommandResult<C>> {
          assertOpen();
          // SAFETY: the session controller returns the result of this command variant.
          return (await runLifecycle(sessions.execute(command))) as HarnessCommandResult<C>;
        },
        subscribe(listener) {
          assertOpen();
          return events.subscribe(listener);
        },
        dispose() {
          if (disposal) return disposal;
          disposed = true;
          disposal = runLifecycle(
            Effect.gen(function* () {
              modelDiscovery.abort();
              const failures = yield* closeFailures([
                readiness.dispose(),
                sessions.dispose(),
                signIns.dispose(),
                installs.dispose(),
              ]);
              const [failure] = failures;
              if (failure) return yield* failure;
            }).pipe(Effect.ensuring(Effect.sync(() => events.clear()))),
          );
          return disposal;
        },
      };
    }),
  );
}
