import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import type { TableAction, TableRule } from "@substrate/contracts/tables/automation";
import { updateTable, type UpdateTable } from "@substrate/contracts/tables/input";

import { requireOpenAccess } from "../../../core/entities/archive";
import type { RepositoryContext } from "../../../core/repository-context";
import { requestFingerprint } from "../../../core/requests/once";
import { AccessDeniedError, ConflictError } from "../../../errors";
import { tablesRepository } from "../../tables/repository";

function executableRules(rules: readonly TableRule[]) {
  return rules.map(({ id, filters }) => ({ id, filters })).sort((a, b) => a.id.localeCompare(b.id));
}
function executableActions(actions: readonly TableAction[]) {
  return actions
    .map(({ id, ruleId, set }) => ({ id, ruleId, set }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** Read-only risk check. The write repeats it inside the command's transaction. */
async function planOneTableConfiguration(ctx: RepositoryContext, input: UpdateTable) {
  const access = await ctx.requireAccess(input.tableId, "owner", { type: "table" });
  requireOpenAccess(access);
  const current = await tablesRepository(ctx).get(input.tableId);
  if (current.schemaVersion !== input.expectedSchemaVersion)
    throw new ConflictError("Table schema changed. Reload it and try again.");
  return {
    destructive:
      current.columns.some(
        (column) =>
          !column.retired && input.columns?.some((next) => next.id === column.id && next.retired),
      ) ||
      (input.rules !== undefined &&
        requestFingerprint(executableRules(input.rules)) !==
          requestFingerprint(executableRules(current.rules))) ||
      (input.actions !== undefined &&
        requestFingerprint(executableActions(input.actions)) !==
          requestFingerprint(executableActions(current.actions))),
  };
}

export function tableConfigurations(input: McpInput<"configure_custom_table">): UpdateTable[] {
  if (input.updates) return input.updates.map((item) => ({ ...item, requestId: input.requestId }));
  const { updates: _, returning: __, ...single } = input;
  return [updateTable.parse(single)];
}

export async function planTableConfiguration(
  ctx: RepositoryContext,
  input: McpInput<"configure_custom_table">,
) {
  let destructive = false;
  for (const item of tableConfigurations(input)) {
    const plan = await planOneTableConfiguration(ctx, item);
    destructive ||= plan.destructive;
  }
  return { destructive };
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
    const records = [];
    for (const item of tableConfigurations(input)) {
      const detail = await tablesRepository(tx).update(item);
      records.push({ recordId: detail.entityId, detail });
    }
    if (input.returning === "ids")
      return {
        records: [],
        recordIds: records.map((record) => record.recordId),
        versions: records.map(({ recordId, detail }) => ({
          recordId,
          schemaVersion: detail.schemaVersion,
        })),
      };
    return input.updates ? { records } : records[0]!.detail;
  });
}
