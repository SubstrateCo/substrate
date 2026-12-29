import type { DeviceService } from "../service";
import { oauthCallbackHeaders, oauthCallbackResponse } from "./http";
import { expect, test } from "bun:test";
import { Hono } from "hono";

function stagePayload(stage: number, deviceId: string) {
  if (stage === 0) {
    return {
      deviceId,
      protocolVersion: 1,
      runtimeVersion: "test",
      name: "Daemon",
      platform: "linux",
      deviceKind: "standalone_daemon",
      ready: true,
      capabilities: { harnesses: [], filesystemBrowse: true, interfacePreview: false },
    };
  }
  if (stage === 1) return { token: "session" };
  return {};
}

function expectedRequests(failedStage: 0 | 1 | 2 | "invalid-json" | "success") {
  if (failedStage === "invalid-json") return 1;
  if (failedStage === "success") return 3;
  return failedStage + 1;
}

for (const failedStage of [0, 1, 2, "invalid-json", "success"] as const) {
  test(`OAuth callback returns only platform documents: ${failedStage}`, async () => {
    const deviceId = crypto.randomUUID();
    let requests = 0;
    const proxy = async () => {
      const stage = requests++;
      if (stage === failedStage || (failedStage === "invalid-json" && stage === 0))
        return new Response("<script>window.opener.location='https://evil.example'</script>", {
          status: failedStage === "invalid-json" ? 200 : 400,
          headers: { "content-type": "text/html" },
        });
      return Response.json(stagePayload(stage, deviceId));
    };
    const partial: Pick<DeviceService, "relay" | "connectGrant"> & {
      relayHub: Pick<DeviceService["relayHub"], "proxy">;
    } = {
      relay: async () => ({ success: true, data: { runtimeEpoch: 1 } }),
      connectGrant: async () => ({
        success: true,
        data: { grant: "grant", expiresAt: new Date(Date.now() + 60_000).toISOString() },
      }),
      relayHub: { proxy },
    };
    // SAFETY: the callback uses only these narrowly implemented service methods.
    const service = partial as DeviceService;
    const app = new Hono().get("/", (c) =>
      oauthCallbackResponse(c, service, "alice", {
        deviceId,
        organizationId: "org-a",
        challengeId: crypto.randomUUID(),
        code: "code",
        state: "state",
      }),
    );
    const response = await app.request("/");
    const failureStatus = failedStage === 2 ? 400 : 502;
    expect(response.status).toBe(failedStage === "success" ? 200 : failureStatus);
    for (const [key, value] of Object.entries(oauthCallbackHeaders))
      expect(response.headers.get(key)).toBe(value);
    expect(await response.text()).not.toContain("<script>");
    expect(requests).toBe(expectedRequests(failedStage));
  });
}
