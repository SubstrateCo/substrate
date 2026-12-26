import type { McpInput } from "@substrate/contracts/agent-tools/tools";

import { requireOpenAccess } from "../../../core/entities/archive";
import type { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError } from "../../../errors";
import { tablesRepository } from "../../tables/repository";

/** Read-only risk check. The write repeats it inside the command's transaction. */
export async function planTableConfiguration(
  ctx: RepositoryContext,
  input: McpInput<"configure_custom_table">,
) {
  const access = await ctx.requireAccess(input.tableId, "owner", { type: "table" });
  requireOpenAccess(access);
  const current = await tablesRepository(ctx).get(input.tableId);
  if (current.schemaVersion !== input.expectedSchemaVersion)
    throw new ConflictError("Table schema changed. Reload it and try again.");
  return {
    destructive: current.columns.some(
      (column) =>
        !column.retired && input.columns?.some((next) => next.id === column.id && next.retired),
    ),
  };
}

/** Approval is verified server context, never a field in the tool input. */
export async function configureTable(
  ctx: RepositoryContext,
  input: McpInput<"configure_custom_table">,
  approved: boolean,
) {
  return ctx.transaction(async (tx) => {
    const plan = await planTableConfiguration(tx, input);
    if (plan.destructive && !approved) throw new AccessDeniedError();
    return tablesRepository(tx).update(input);
  });
}
