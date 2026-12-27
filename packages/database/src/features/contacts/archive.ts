import type { contactRecordTypes } from "@substrate/contracts/contacts/records";

import { setArchived } from "../../core/entities/archive";
import type { RepositoryContext } from "../../core/repository-context";
import { recordContactActivity } from "./activity";

export function archiveContactRecord(
  context: RepositoryContext,
  type: keyof typeof contactRecordTypes,
  id: string,
  archived: boolean,
) {
  return context.transaction(async (ctx) => {
    const access = await ctx.authorize(id, "archive", { type });
    const written = await setArchived(ctx, access, archived);
    if (written)
      await recordContactActivity(ctx, access.entity, {
        action: archived ? "archived" : "restored",
      });
    return { entityId: id };
  });
}
