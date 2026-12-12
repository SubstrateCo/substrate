import { HarnessError, unsupported } from "../../errors.ts";
import { nativeCall, runLifecycle } from "../../native.ts";
import type { AcpLaunch, AcpPeer, OpenAcpPeer } from "../api.ts";
import type { AcpDriverHandlers } from "../driver.ts";
import { cancellableCall, cleanupCall, connectAcp, type AcpConnectDeps } from "./connection.ts";
import { Effect } from "effect";

const noAsk: AcpDriverHandlers = {
  update: () => {},
  request: async (request) => request.deny(),
};

export async function openAcpPeerWith(
  launch: AcpLaunch,
  options: Parameters<OpenAcpPeer>[1],
  deps: AcpConnectDeps = {},
): Promise<AcpPeer> {
  const live = await connectAcp(
    launch,
    options.cwd,
    {
      ...noAsk,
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
  return {
    launch,
    protocolVersion: connection.protocolVersion,
    agentInfo: connection.agentInfo,
    capabilities,
    authMethods: connection.authMethods,
    probeConfigOptions: async (cwd, signal) => {
      if (capabilities.sessionOptions)
        return runLifecycle(
          cancellableCall(signal, (request) => connection.sessionOptions(cwd, request)),
        );
      return runLifecycle(
        Effect.acquireUseRelease(
          nativeCall(() => connection.newSession({ cwd, mcpServers: [] }, signal)),
          (opened) => Effect.succeed(opened.configOptions),
          ({ sessionId }) =>
            Effect.gen(function* () {
              if (capabilities.close)
                yield* cleanupCall((request) => connection.closeSession(sessionId, request));
              if (capabilities.delete)
                yield* cleanupCall((request) => connection.deleteSession(sessionId, request));
            }),
        ),
      );
    },
    authenticate: async (methodId, signal) => {
      const method = connection.authMethods.find((entry) => entry.id === methodId);
      if (!method)
        throw new HarnessError(
          "invalid-command",
          `The agent offers no sign-in method ${methodId}.`,
        );
      // AuthMethodTerminal: the client MUST NOT pass it to authenticate
      // (dist/v1/unstable/schema/types.gen.d.ts:2148).
      if (method.type === "terminal")
        unsupported("Run terminal sign-in in a terminal with the method's launch args.");
      await runLifecycle(
        cancellableCall(signal, (request) => connection.authenticate(methodId, request)),
      );
    },
    // RFD get-auth-state: clients MUST check the auth.status capability before the call.
    authStatus: async (signal) => {
      if (!capabilities.authStatus) unsupported("The agent does not report auth status.");
      return runLifecycle(cancellableCall(signal, (request) => connection.authStatus(request)));
    },
    logout: async (signal) => {
      if (!capabilities.logout) unsupported("The agent does not support logout.");
      await runLifecycle(cancellableCall(signal, (request) => connection.logout(request)));
    },
    close: () => live.close(),
  };
}
