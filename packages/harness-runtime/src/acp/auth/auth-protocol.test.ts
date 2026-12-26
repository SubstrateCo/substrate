import { runLifecycle } from "../../native.ts";
import { startFakeAgent } from "../../testing/fake-agent.ts";
import type { AcpAuthStatus, AcpProtocolVersion, AcpUrlRequest } from "../api.ts";
import { openAcpPeerWith } from "../connection/peer.ts";
import { connectAcp } from "../test-support.ts";
import { v1Driver } from "../v1/driver.ts";
import { v2Driver } from "../v2/driver.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

test("Antigravity ACP exposes only the advertised terminal login", async () => {
  const agent = startFakeAgent({
    protocolVersions: [1],
    authMethods: [
      { id: "oauth-personal", name: "Log in with Google" },
      { id: "gemini-api-key", name: "Gemini API key" },
      { id: "terminal-login", name: "Log in with Google", type: "terminal", args: ["--login"] },
    ],
  });
  const signal = AbortSignal.timeout(5000);
  const peer = await runLifecycle(
    openAcpPeerWith(
      { harness: "antigravity", command: "fake", args: ["acp"], version: "1.6.0" },
      { cwd: "C:/agent", signal },
      { spawn: () => agent, drivers: [v1Driver], cache: new Map<string, AcpProtocolVersion>() },
    ),
  );
  try {
    expect(peer.authMethods).toEqual([
      { id: "terminal-login", name: "Log in with Google", type: "terminal", args: ["--login"] },
    ]);
    await rejects(runLifecycle(peer.authenticate("oauth-personal", signal)), {
      code: "invalid-command",
    });
    expect(agent.record.calls.map(({ method }) => method)).toEqual(["initialize"]);
  } finally {
    await runLifecycle(peer.close());
  }
});

test("standard ACP auth keeps both agent and terminal methods", async () => {
  const methods = [
    { id: "oauth", name: "Log in", type: "agent" as const },
    { id: "terminal", name: "Terminal login", type: "terminal" as const, args: ["/login"] },
  ];
  const agent = startFakeAgent({ protocolVersions: [1], authMethods: methods });
  const peer = await runLifecycle(
    openAcpPeerWith(
      { harness: "claude", command: "fake", args: [], version: "1" },
      { cwd: "C:/agent", signal: AbortSignal.timeout(5000) },
      { spawn: () => agent, drivers: [v1Driver], cache: new Map<string, AcpProtocolVersion>() },
    ),
  );
  try {
    expect(peer.authMethods).toEqual(methods);
  } finally {
    await runLifecycle(peer.close());
  }
});

for (const version of [1, 2] as const) {
  test(`v${version} login relays URL verification, completion, and account change notifications`, async () => {
    const url = {
      elicitationId: "device",
      url: "https://example.com/device",
      message: "Enter ABCD-EFGH",
    };
    const accounts = [{ label: "ChatGPT", email: "me@example.com" }];
    const requests: AcpUrlRequest[] = [];
    const completed: string[] = [];
    const updates: AcpAuthStatus[] = [];
    const agent = startFakeAgent({
      protocolVersions: [version],
      authAccounts: accounts,
      authUrl: url,
    });
    const live = await connectAcp(
      { harness: "codex", command: "fake", args: [], version: "1" },
      "C:/agent",
      {
        update: () => {},
        request: async (request) => request.deny(),
        authStatus: (status) => updates.push(status),
        urlRequest: async (request) => {
          requests.push(request);
          return { action: "accept" };
        },
        urlComplete: (id) => completed.push(id),
      },
      AbortSignal.timeout(5000),
      {
        spawn: () => agent,
        drivers: [version === 1 ? v1Driver : v2Driver],
        cache: new Map<string, AcpProtocolVersion>(),
      },
    );
    try {
      await runLifecycle(live.connection.authenticate("device", AbortSignal.timeout(5000)));
      expect(requests).toEqual([expect.objectContaining(url)]);
      expect(completed).toEqual(["device"]);
      expect(updates).toEqual([{ state: "authenticated", accounts }]);
      expect(agent.record.elicitations).toEqual([{ action: "accept" }]);
    } finally {
      await live.close();
    }
  });
}
