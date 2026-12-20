import type { ScalarExtensionWrite } from "@substrate/contracts/agent-tools/tools";
import type { dealFields } from "@substrate/contracts/crm/input";
import type { VariantWrite } from "@substrate/contracts/objects/variants";
import { recordHint } from "@substrate/contracts/realtime";

import { parseInput } from "../../../core/contacts/inputs";
import type { RepositoryContext } from "../../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../../core/requests/once";
import { z } from "zod";

type CreatePayload = z.output<typeof dealFields> & {
  variant?: VariantWrite;
  variantExtensions?: ScalarExtensionWrite;
};

export async function createOnce<T extends { entityId: string }>(
  context: RepositoryContext,
  operation: "crm_deal",
  requestId: string | undefined,
  payload: CreatePayload,
  create: (ctx: RepositoryContext) => Promise<T>,
  read: (ctx: RepositoryContext, id: string) => Promise<T>,
) {
  if (requestId !== undefined) parseInput(z.uuid(), requestId);
  return context.transaction(async (ctx) => {
    if (!requestId) return create(ctx);
    const fingerprint = requestFingerprint(payload);
    const previous = await previousRequest(ctx, operation, requestId, fingerprint);
    if (previous) {
      const result = await read(ctx, previous);
      const { entity } = await ctx.requireAccess(previous, "view");
      ctx.effects.hint(
        recordHint(ctx.scope.organizationId, entity, ["detail", "activity", "related"]),
      );
      return result;
    }
    const result = await create(ctx);
    await recordRequest(ctx, operation, requestId, result.entityId);
    return result;
  });
}
