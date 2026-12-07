import { HarnessError, unsupported } from "../../errors.ts";
import { runtimeLimits } from "../../limits.ts";
import type { AcpLaunch, AcpPeer, OpenAcpPeer } from "../api.ts";
import type { AcpDriverHandlers } from "../driver.ts";
import { connectAcp, type AcpConnectDeps } from "./connection.ts";

const { closeTimeoutMs: cleanupTimeoutMs } = runtimeLimits.acp;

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
      if (capabilities.sessionOptions) return connection.sessionOptions(cwd, signal);
      const opened = await connection.newSession({ cwd, mcpServers: [] }, signal);
      try {
        return opened.configOptions;
      } finally {
        if (capabilities.close)
          await connection
            .closeSession(opened.sessionId, AbortSignal.timeout(cleanupTimeoutMs))
            .catch(() => {});
        if (capabilities.delete)
          await connection
            .deleteSession(opened.sessionId, AbortSignal.timeout(cleanupTimeoutMs))
            .catch(() => {});
      }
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
      await connection.authenticate(methodId, signal);
    },
    // RFD get-auth-state: clients MUST check the auth.status capability before the call.
    authStatus: async (signal) => {
      if (!capabilities.authStatus) unsupported("The agent does not report auth status.");
      return connection.authStatus(signal);
    },
    logout: async (signal) => {
      if (!capabilities.logout) unsupported("The agent does not support logout.");
      await connection.logout(signal);
    },
    close: () => live.close(),
  };
}
