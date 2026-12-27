import { deviceAuthHeaders, devicePrincipal } from "../../shared/scope/device-test-support";
import { createTestEndpoints, createTestScopes, createTestServices } from "../../test-support";
import { createAgentWorkRoutes } from "./routes";
import { expect, mock, test } from "bun:test";

test("device registration and heartbeat reject cookie-only callers and bind bearer installation", async () => {
  const installationId = crypto.randomUUID();
  const touch = mock(async () => ({ result: devicePrincipal(installationId), hints: [] }));
  const scopes = createTestScopes({
    repositories: {
      authenticateDevice: async () => devicePrincipal(installationId),
      forOwnerDevices: () => ({ touch }),
    },
  });
  const app = createAgentWorkRoutes(createTestServices().agentWork, createTestEndpoints(scopes));
  for (const path of ["register", "heartbeat"]) {
    const body =
      path === "register"
        ? { installationId, name: "Device", platform: "linux" }
        : { installationId };
    const call = (headers: Record<string, string>, data = body) =>
      app.request(`/device/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(data),
      });
    expect((await call({ "x-substrate-installation": installationId })).status).toBe(401);
    expect(
      (await call(deviceAuthHeaders, { ...body, installationId: crypto.randomUUID() })).status,
    ).toBe(403);
    expect((await call(deviceAuthHeaders)).status).toBe(200);
  }
  expect(touch).toHaveBeenCalledTimes(2);
  expect(touch).toHaveBeenCalledWith(installationId);
});
