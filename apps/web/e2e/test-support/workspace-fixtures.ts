import type { ServiceResult } from "@substrate/contracts/result";

import { testClientHeaders } from "../../../server/integration/test-support/client-ip";
import { test as base } from "./fixtures";
import { protocolRequest } from "./protocol-request";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

export const test = base.extend({
  account: async ({ playwright, workspaceIdentity }, use) => {
    const request = protocolRequest(
      await playwright.request.newContext({
        baseURL: process.env.PLAYWRIGHT_API_URL,
        storageState: workspaceIdentity.state,
        extraHTTPHeaders: { origin: process.env.PLAYWRIGHT_BASE_URL!, ...testClientHeaders() },
      }),
    );
    try {
      const id = randomUUID();
      const name = `Workspace ${id}`;
      const response = await request.post("/api/e2e/seed/workspace", {
        data: { name, slug: `workspace-${id}`, enableOptionalApps: true },
      });
      expect(response.ok(), `E2E workspace seed failed (${response.status()})`).toBe(true);
      const result: ServiceResult<{ id: string }> = await response.json();
      if (!result.success) throw new Error(result.error.message);
      const organization = result.data;
      await use({
        ...workspaceIdentity,
        request,
        organizationId: organization.id,
        organizationName: name,
        state: await request.storageState(),
      });
    } finally {
      await request.dispose();
    }
  },
});
