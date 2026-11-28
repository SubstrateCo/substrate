import {
  createTable,
  updateTable,
  mutateRows,
  shareTable,
  type tablesMutation,
  type tablesQuery,
  type tableRequest,
  type tableRowRequest,
} from "@substrate/contracts/tables/input";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope-types";
import { serviceResult } from "../../shared/service-result";
import type { z } from "zod";

export function createTablesService(deps: { publish: CommittedPublisher }) {
  return {
    list: (scope: WorkspaceScope) => serviceResult(() => scope.repositories.tables.list()),
    get: (scope: WorkspaceScope, input: z.output<typeof tableRequest>) =>
      serviceResult(async () => ({
        table: await scope.repositories.tables.get(input.tableId),
        actors: await scope.repositories.tables.availableActors(input.tableId),
      })),
    query: (scope: WorkspaceScope, input: z.output<typeof tablesQuery>) =>
      serviceResult(() =>
        scope.repositories.tables.query({
          tableId: input.tableId,
          filters: input.filters,
          sort: input.sort,
          cursor: input.cursor,
          limit: input.limit,
          columnIds: input.columnIds,
        }),
      ),
    row: (scope: WorkspaceScope, input: z.output<typeof tableRowRequest>) =>
      serviceResult(async () => {
        const { tableId } = await scope.repositories.tables.rowLocation(input.rowId);
        return scope.repositories.tables.getRow(tableId, input.rowId);
      }),
    mutate: (scope: WorkspaceScope, input: z.output<typeof tablesMutation>) =>
      serviceResult(async () =>
        deps.publish(
          await scope.repositories.transaction(async (repos) => {
            switch (input.action) {
              case "createTable": {
                const { action: _, organizationId: __, ...data } = input;
                return repos.tables.create(createTable.parse(data));
              }
              case "updateTable": {
                const { action: _, organizationId: __, ...data } = input;
                return repos.tables.update(updateTable.parse(data));
              }
              case "mutateRows": {
                const { action: _, organizationId: __, ...data } = input;
                return repos.tables.mutate(mutateRows.parse(data));
              }
              case "shareTable": {
                const { action: _, organizationId: __, ...data } = input;
                return repos.tables.share(shareTable.parse(data));
              }
            }
          }),
        ),
      ),
  };
}
export type TablesService = ReturnType<typeof createTablesService>;
