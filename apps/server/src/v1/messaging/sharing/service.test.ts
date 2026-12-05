import { publicFailure } from "@substrate/contracts/result";
import { AccessDeniedError, type Committed } from "@substrate/database";

import { scopeFixture } from "../../../test-support";
import { createSharingService } from "./service";
import { expect, test } from "bun:test";

test("a share the database denies maps to not found and publishes nothing", async () => {
  const scope = scopeFixture();
  scope.repositories = {
    ...scope.repositories,
    sharing: {
      ...scope.repositories.sharing,
      shareWithOrganization: async () => {
        throw new AccessDeniedError();
      },
    },
  };
  const published: unknown[] = [];
  const service = createSharingService({
    publish: async <T>(committed: Committed<T>) => {
      published.push(committed);
      return committed.result;
    },
  });
  expect(
    await service.shareOrganization(scope, {
      organizationId: scope.organizationId,
      conversationId: crypto.randomUUID(),
      partnerOrganizationId: "partner",
    }),
  ).toEqual(publicFailure("NOT_FOUND", "Item not found or access denied."));
  expect(published).toEqual([]);
});
