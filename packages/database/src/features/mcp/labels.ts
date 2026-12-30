import type { McpInput } from "@substrate/contracts/agent-tools/tools";

import type { RepositoryContext } from "../../core/repository-context";
import { labelRepository } from "../labels/repository";
import { pagination } from "./pagination";

export function mcpLabelTools(ctx: RepositoryContext) {
  return {
    async list(input: McpInput<"list_labels">) {
      const p = pagination(ctx.scope, "list_labels", input);
      return p.page(
        await labelRepository(ctx).list({
          query: input.query,
          archived: input.archived,
          offset: p.offset,
          take: p.take,
        }),
      );
    },
    create({ records }: McpInput<"create_labels">) {
      return ctx.transaction(async (tx) => {
        const labels = labelRepository(tx);
        const created = [];
        for (const record of records) {
          const detail = await labels.create(record);
          created.push({ recordId: detail.id, detail });
        }
        return { records: created };
      });
    },
    update({ updates }: McpInput<"update_labels">) {
      return ctx.transaction(async (tx) => {
        const labels = labelRepository(tx);
        const records = [];
        for (const { recordId, changes } of updates)
          records.push({ recordId, detail: await labels.update(recordId, changes) });
        return { records };
      });
    },
    assign({ updates }: McpInput<"update_record_labels">) {
      return ctx.transaction(async (tx) => {
        const labels = labelRepository(tx);
        const recordIds = [];
        for (const { recordId, changes } of updates)
          recordIds.push((await labels.assign(recordId, changes)).id);
        return { recordIds };
      });
    },
  };
}
