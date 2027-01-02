import { HarnessError } from "../../errors.ts";
import { type NativeLifecycleError } from "../../native.ts";
import type { AcpConfigOption, AcpLaunch, AcpPeer, OpenAcpPeer } from "../api.ts";
import type { AcpDriverHandlers, AcpSessionOpened, DriverCall } from "../driver.ts";
import { acpProfiles } from "../profiles.ts";
import { cancellableCall, cleanupCall, connectAcp, type AcpConnectDeps } from "./connection.ts";
import { Effect } from "effect";

const noAsk: AcpDriverHandlers = {
  update: () => {},
  request: async (request) => request.deny(),
};

export const openAcpPeerWith = Effect.fn("harness.openPeer")(function* (
  launch: AcpLaunch,
  options: Parameters<OpenAcpPeer>[1],
  deps: AcpConnectDeps = {},
): Effect.fn.Return<AcpPeer, NativeLifecycleError | HarnessError> {
  const discoveryUpdates = new Set<Map<string, AcpConfigOption[]>>();
  const live = yield* connectAcp(
    launch,
    options.cwd,
    {
      ...noAsk,
      update: (sessionId, update) => {
        if (update.type === "config")
          for (const pending of discoveryUpdates) pending.set(sessionId, update.options);
      },
      urlRequest: options.onUrl,
      urlComplete: options.onUrlComplete,
    },
    options.signal,
    {
      log: options.log,
      ...deps,
    },
  );
  const connection = live.connection;
  const capabilities = connection.capabilities;
  const authMethods = connection.authMethods.filter(acpProfiles[launch.harness].auth.allows);
  const temporarySession = <A>(
    cwd: string,
    signal: AbortSignal,
    read: (opened: AcpSessionOpened) => DriverCall<A>,
  ) =>
    Effect.acquireUseRelease(
      connection.newSession({ cwd, mcpServers: [] }, signal),
      read,
      ({ sessionId }) =>
        Effect.gen(function* () {
          if (capabilities.close)
            yield* cleanupCall((request) => connection.closeSession(sessionId, request));
          if (capabilities.delete)
            yield* cleanupCall((request) => connection.deleteSession(sessionId, request));
        }),
    );
  const quota = connection.quotaStatus?.bind(connection);
  return {
    launch,
    protocolVersion: connection.protocolVersion,
    agentInfo: connection.agentInfo,
    capabilities,
    authMethods,
    probeConfigOptions: Effect.fnUntraced(function* (cwd: string, signal: AbortSignal) {
      if (capabilities.sessionOptions)
        return yield* cancellableCall(signal, (request) => connection.sessionOptions(cwd, request));
      const pending = new Map<string, AcpConfigOption[]>();
      discoveryUpdates.add(pending);
      return yield* temporarySession(cwd, signal, (opened) =>
        Effect.succeed(
          opened.configOptions.some((option) => option.category === "model")
            ? opened.configOptions
            : pending.get(opened.sessionId) ?? opened.configOptions,
        ),
      ).pipe(Effect.ensuring(Effect.sync(() => discoveryUpdates.delete(pending))));
    }),
    // claude-agent-acp/dist/quota-status.js:148 reads get_usage via a live session.
    probeQuota:
      capabilities.quota && quota
        ? (cwd, signal) => {
            const read = () => cancellableCall(signal, quota);
            return launch.harness === "claude" ? temporarySession(cwd, signal, read) : read();
          }
        : undefined,
    authenticate: Effect.fnUntraced(function* (methodId: string, signal: AbortSignal) {
      const method = authMethods.find((entry) => entry.id === methodId);
      if (!method)
        return yield* Effect.fail(
          new HarnessError("invalid-command", `The agent offers no sign-in method ${methodId}.`),
        );
      // AuthMethodTerminal: the client MUST NOT pass it to authenticate
      // (dist/v1/unstable/schema/types.gen.d.ts:2148).
      if (method.type === "terminal")
        return yield* Effect.fail(
          new HarnessError(
            "unsupported-capability",
            "Run terminal sign-in in a terminal with the method's launch args.",
          ),
        );
      yield* cancellableCall(signal, (request) => connection.authenticate(methodId, request));
    }),
    // RFD get-auth-state: clients MUST check the auth.status capability before the call.
    authStatus: Effect.fnUntraced(function* (signal: AbortSignal) {
      if (!capabilities.authStatus)
        return yield* Effect.fail(
          new HarnessError("unsupported-capability", "The agent does not report auth status."),
        );
      return yield* cancellableCall(signal, (request) => connection.authStatus(request));
    }),
    sessionStatus: Effect.fnUntraced(function* (sessionId: string, signal: AbortSignal) {
      if (!capabilities.sessionStatus)
        return yield* Effect.fail(
          new HarnessError("unsupported-capability", "The agent does not report session status."),
        );
      return yield* cancellableCall(signal, (request) =>
        connection.sessionStatus(sessionId, request),
      );
    }),
    logout: Effect.fnUntraced(function* (signal: AbortSignal) {
      if (!capabilities.logout)
        return yield* Effect.fail(
          new HarnessError("unsupported-capability", "The agent does not support logout."),
        );
      return yield* cancellableCall(signal, (request) => connection.logout(request));
    }),
    close: () => live.close(),
  };
});
