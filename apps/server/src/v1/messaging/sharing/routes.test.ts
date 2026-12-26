import { publicFailure } from "@substrate/contracts/result";
import { AccessDeniedError, type Committed } from "@substrate/database";

import { createEndpoints } from "../../../shared/endpoint";
import { createTestScopes, scopeFixture } from "../../../test-support";
import { createSharingRoutes } from "./routes";
import { expect, test } from "bun:test";

test("a share the database denies maps to not found and publishes nothing", async () => {
  const scope = scopeFixture();
  const scopes = createTestScopes({
    repositories: {
      forSession: async () => ({
        ...scope.repositories,
        sharing: {
          ...scope.repositories.sharing,
          shareWithOrganization: async () => {
            throw new AccessDeniedError();
          },
        },
      }),
    },
  });
  const published: unknown[] = [];
  const routes = createSharingRoutes(
    createEndpoints(scopes, async <T>(committed: Committed<T>) => {
      published.push(committed);
      return committed.result;
    }),
  );
  const response = await routes.request("/organization", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      organizationId: scope.organizationId,
      conversationId: crypto.randomUUID(),
      partnerOrganizationId: "partner",
    }),
  });
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual(
    publicFailure("NOT_FOUND", "Item not found or access denied."),
  );
  expect(published).toEqual([]);
});
