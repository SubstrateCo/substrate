import type { tablesMutation } from "@substrate/contracts/tables/input";

import type { WorkspaceScope } from "../../shared/scope/types";
import type { z } from "zod";

export function mutateTables(scope: WorkspaceScope, input: z.output<typeof tablesMutation>) {
  return scope.repositories.transaction(async (repos) => {
    switch (input.action) {
      case "createTable": {
        const { action: _, organizationId: __, ...data } = input;
        return repos.tables.create(data);
      }
      case "updateTable": {
        const { action: _, organizationId: __, ...data } = input;
        return repos.tables.update(data);
      }
      case "mutateRows": {
        const { action: _, organizationId: __, ...data } = input;
        return repos.tables.mutate(data);
      }
      case "shareTable": {
        const { action: _, organizationId: __, ...data } = input;
        return repos.tables.share(data);
      }
      case "deleteTable":
        return repos.tables.delete(input.tableId);
    }
  });
}
