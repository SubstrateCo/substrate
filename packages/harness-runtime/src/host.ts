import {
  harnessKinds,
  harnessConfigurationSchema,
  type HarnessCommand,
  type HarnessCommandResult,
  type HarnessConfiguration,
} from "@substrate/contracts/harness-runtime";

import { inspectAgent, requireAgent } from "./acp/detect/detect.ts";
import { openAcpPeer } from "./acp/index.ts";
import { requireExecutionIsolation } from "./acp/isolation.ts";
import { materialize } from "./agent-folder/config.ts";
import { HarnessError } from "./errors.ts";
import { createHostEvents } from "./host/events.ts";
import { createHostFiles } from "./host/files.ts";
import { createHostSessions } from "./host/sessions.ts";
import type { HarnessHostOptions, HostClock, RuntimeHarnessHost } from "./host/types.ts";
import { inspectHarness } from "./install/inspection.ts";
import { createInstalls } from "./install/jobs.ts";
import { createUpdateChecks } from "./install/updates.ts";
import { discoverModels } from "./models/discover.ts";
import { resetSearchPath, searchPath } from "./process/shell-path.ts";
import { createSignIns } from "./sign-in.ts";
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
export async function createHarnessHost<Binding = unknown>(
  options: HarnessHostOptions<Binding>,
): Promise<RuntimeHarnessHost> {
  await mkdir(options.accountDirectory, { recursive: true });
  const accountDirectory = await realpath(options.accountDirectory);
  const configurations = new Map<string, HarnessConfiguration>();
  const clock = options.clock ?? systemClock;
  let disposed = false;
  let disposal: Promise<void> | undefined;
  const assertOpen = () => {
    if (disposed) throw new HarnessError("disposed", "Harness host is disposed.");
  };
  const events = createHostEvents(clock, options.log);
  const sessions = await createHostSessions({
    accountDirectory,
    configurations,
    clock,
    emit: events.emit,
    tools: options.tools,
    credentials: options.credentials,
    connect: options.connect,
    log: options.log,
    onAuthChange: options.onAuthChange,
    keepAliveMs: options.keepAliveMs,
    interruptGraceMs: options.interruptGraceMs,
    installing: (harness) => installs.running(harness),
  });
  const files = createHostFiles({ accountDirectory, configurations, clock, sessions, assertOpen });
  const modelDiscovery = new AbortController();
  const signIns = createSignIns({
    cwd: accountDirectory,
    openPeer: (launch, input) => openAcpPeer(launch, { ...input, log: options.log }),
    requireAgent,
    log: options.log,
    ...options.signIn,
  });
  const installs = createInstalls({
    cwd: accountDirectory,
    searchPath,
    resetSearchPath,
    inspect: (harness) => inspectAgent(harness),
    isBusy: (harness) => sessions.harnessBusy(harness),
    ...options.install,
  });
  const updateChecks = options.updates ?? createUpdateChecks({ signal: modelDiscovery.signal });

  return {
    ...files.methods,
    async listModels(scope) {
      assertOpen();
      return discoverModels(
        scope.harness,
        scope.agentId
          ? await files.directory({ ...scope, agentId: scope.agentId })
          : accountDirectory,
        modelDiscovery.signal,
        options.log,
      );
    },
    async configure(input) {
      assertOpen();
      const configuration = harnessConfigurationSchema.parse(input);
      // Store first: opens then use it, and a rejected configuration closes nothing.
      await materialize(accountDirectory, configuration);
      configurations.set(configuration.organizationId, configuration);
      await sessions.configure(configuration);
    },
    async inspect() {
      assertOpen();
      resetSearchPath();
      return Promise.all(
        harnessKinds.map((harness) =>
          inspectHarness(harness, {
            detect: (kind) =>
              inspectAgent(kind).catch(() => ({
                harness: kind,
                code: "broken" as const,
                reason: "Detection failed.",
              })),
            latest: (kind) => updateChecks.latest(kind),
            isBusy: (harness) => sessions.harnessBusy(harness),
          }),
        ),
      );
    },
    closeOrganization: (organizationId) => sessions.closeOrganization(organizationId),
    async signIn(input) {
      assertOpen();
      if (!harnessKinds.includes(input.harness))
        throw new HarnessError("invalid-harness", "Unknown harness.");
      requireExecutionIsolation(input.harness);
      return signIns.start(input);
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
      await signIns.cancel(input);
    },
    async signOut(input) {
      assertOpen();
      if (!harnessKinds.includes(input.harness))
        throw new HarnessError("invalid-harness", "Unknown harness.");
      requireExecutionIsolation(input.harness);
      await signIns.signOut(input);
    },
    async installHarness(input) {
      assertOpen();
      if (!harnessKinds.includes(input.harness))
        throw new HarnessError("invalid-harness", "Unknown harness.");
      return installs.start(input);
    },
    async readInstall(input) {
      assertOpen();
      return installs.read(input);
    },
    async cancelInstall(input) {
      assertOpen();
      await installs.cancel(input);
    },
    async execute<C extends HarnessCommand>(command: C): Promise<HarnessCommandResult<C>> {
      assertOpen();
      // SAFETY: the session controller returns the result of this command variant.
      return (await sessions.execute(command)) as HarnessCommandResult<C>;
    },
    subscribe(listener) {
      assertOpen();
      return events.subscribe(listener);
    },
    dispose() {
      if (disposal) return disposal;
      const completion = Promise.withResolvers<void>();
      disposal = completion.promise;
      disposed = true;
      modelDiscovery.abort();
      const cleanup = Promise.allSettled([
        sessions.dispose(),
        signIns.dispose(),
        installs.dispose(),
      ])
        .then((results) => {
          const failure = results.find((result) => result.status === "rejected");
          if (failure?.status === "rejected") throw failure.reason;
        })
        .finally(() => events.clear());
      void cleanup.then(completion.resolve, completion.reject);
      return disposal;
    },
  };
}
