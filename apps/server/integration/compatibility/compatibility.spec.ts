import {
  apiProtocol,
  apiProtocolHeader,
  compatibilityFailure,
  compatibilityPath,
  compatibilityPolicy,
} from "@substrate/contracts/compatibility";

import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("public compatibility policy and strict admission cover both product API aliases", async ({
  playwright,
  baseURL,
}) => {
  const request = await playwright.request.newContext({ baseURL, extraHTTPHeaders: {} });
  try {
    const policy = await request.get(compatibilityPath);
    expect(policy.status()).toBe(200);
    expect(await policy.json()).toEqual(compatibilityPolicy);
    expect(policy.headers()["cache-control"]).toBe("no-store");
    for (const prefix of ["/api/v1", "/api/mobile"]) {
      for (const protocol of [
        undefined,
        "0",
        String(apiProtocol + 1),
        `0${apiProtocol}`,
        "invalid",
      ]) {
        const headers = { origin: appOrigin };
        if (protocol !== undefined) Object.assign(headers, { [apiProtocolHeader]: protocol });
        const response = await request.patch(`${prefix}/organizations/apps`, {
          headers,
          data: {
            organizationId: "not-authorized",
            enabledApps: ["messages", "contacts", "interactions", "agents", "files"],
          },
        });
        expect(response.status()).toBe(409);
        expect(await response.json()).toEqual(compatibilityFailure());
        expect(response.headers()["cache-control"]).toBe("no-store");
        expect(response.headers()["access-control-allow-origin"]).toBe(appOrigin);
      }
      const supported = await request.get(`${prefix}/attention`, {
        headers: { [apiProtocolHeader]: String(apiProtocol) },
      });
      expect(supported.status()).toBe(401);
    }
  } finally {
    await request.dispose();
  }
});
