import { desktopInstallationHeader } from "@substrate/contracts/desktop/links";
import { AccessDeniedError } from "@substrate/database";

import { createTestEndpoints, createTestScopes, createTestServices } from "../../test-support";
import { createAgentWorkRoutes } from "./routes";
import { expect, mock, test } from "bun:test";

test("heartbeat rejects missing or mismatched installation headers and unregistered devices", async () => {
  const installationId = crypto.randomUUID();
  const touch = mock(async () => {
    throw new AccessDeniedError();
  });
  const scopes = createTestScopes({ repositories: { forOwnerDevices: () => ({ touch }) } });
  const services = createTestServices();
  const app = createAgentWorkRoutes(
    services.agentWork,
    services.devices,
    services.host,
    scopes,
    createTestEndpoints(scopes),
  );

  for (const header of [undefined, crypto.randomUUID(), installationId]) {
    const headers = new Headers({ "content-type": "application/json" });
    if (header) headers.set(desktopInstallationHeader, header);
    const response = await app.request("/device/heartbeat", {
      method: "POST",
      headers,
      body: JSON.stringify({ installationId }),
    });
    expect(response.status).toBe(header === installationId ? 404 : 403);
    expect(await response.json()).toMatchObject({
      success: false,
      error: {
        code: header === installationId ? "NOT_FOUND" : "FORBIDDEN",
      },
    });
  }
  expect(touch).toHaveBeenCalledTimes(1);
  expect(touch).toHaveBeenCalledWith(installationId);
});
