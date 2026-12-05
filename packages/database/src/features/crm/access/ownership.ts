import type { CrmWrite } from "@substrate/contracts/crm/input";

import { parseInput } from "../../../core/contacts/inputs";
import { requireUnarchived } from "../../../core/entities/archive";
import type { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { recordActivity } from "../../activity/activity";
import { notifyRecordUpdate, readAssignmentAlerts } from "../../notifications/effects";
import { crmDeals } from "../schema";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

type Input = Omit<
  Extract<CrmWrite, { action: "assignOwner" }>,
  "action" | "organizationId" | "entityId"
>;
export async function assignOwner(context: RepositoryContext, id: string, input: Input) {
  return context.transaction(async (ctx) => {
    const access = await ctx.requireStructuralAccess(id, "edit", { type: "deal" });
    const { entity } = access;
    const responsible = await ctx.requireActiveActor(input.ownerActorEntityId);
    if (responsible.type !== "human")
      throw new ValidationError("Responsibility requires an active organization human.");
    requireUnarchived(entity);
    if (entity.responsibleActorEntityId !== input.expectedOwnerActorEntityId)
      throw new ConflictError("Responsibility changed. Reload and try again.");
    const [deal] = await ctx.db
      .select({ version: crmDeals.version })
      .from(crmDeals)
      .where(and(eq(crmDeals.organizationId, ctx.scope.organizationId), eq(crmDeals.entityId, id)));
    if (!deal) throw new AccessDeniedError();
    if (input.expectedVersion === undefined)
      throw new ValidationError("Supply the deal's expectedVersion.");
    if (deal.version !== input.expectedVersion)
      throw new ConflictError("The deal changed. Supply its current version.");
    const previousVersion = deal.version;
    parseInput(z.enum(["keep_restricted", "require_existing_access"]), input.accessDecision);
    if (
      input.accessDecision === "require_existing_access" &&
      !(await ctx.actorCanAccess(responsible.entityId, id, "view"))
    )
      throw new ValidationError(
        "The responsible person cannot read this record. Share it separately or explicitly keep access restricted.",
      );
    if (entity.responsibleActorEntityId === responsible.entityId)
      return { entityId: id, ownerActorEntityId: responsible.entityId };
    const ownerActorEntityId = responsible.entityId;
    const [row] = await ctx.db
      .update(crmDeals)
      .set({ version: previousVersion + 1 })
      .where(
        and(
          eq(crmDeals.organizationId, ctx.scope.organizationId),
          eq(crmDeals.entityId, id),
          eq(crmDeals.version, previousVersion),
        ),
      )
      .returning({ entityId: crmDeals.entityId });
    if (!row) throw new ConflictError("The deal changed. Supply its current version.");
    await ctx.updateHeader(id, { responsibleActorEntityId: ownerActorEntityId });
    const event = await recordActivity(
      ctx,
      { entityId: id, action: "owner_changed", changedFields: ["owner"] },
      access,
    );
    if (entity.responsibleActorEntityId) {
      await readAssignmentAlerts(ctx, id, entity.responsibleActorEntityId);
      // The previous owner hears that the deal left them.
      await notifyRecordUpdate(ctx, id, event.id, [entity.responsibleActorEntityId]);
    }
    return { entityId: id, ownerActorEntityId };
  });
}
