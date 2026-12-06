import type { DealOutcome, RecordArchiveFilter } from "@substrate/contracts/crm/input";
import { recordHint } from "@substrate/contracts/realtime";
import type { EntityType } from "@substrate/contracts/records";

import {
  activeActorCondition,
  permissionActorEntityId,
  viewerActorJoins,
} from "../../../core/actors/access";
import { actors } from "../../../core/actors/schema";
import { archiveFilter } from "../../../core/entities/archive";
import { entities } from "../../../core/entities/schema";
import { RepositoryContext, entityCursor } from "../../../core/repository-context";
import { containsText } from "../../../core/search/matching";
import { AccessDeniedError, ValidationError } from "../../../errors";
import type { dealHeader } from "../deals/record";
import type { crmDeals } from "../schema";
import { and, eq, gt, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

export type ListOptions = {
  limit?: number;
  afterEntityId?: string;
  search?: string;
  archived?: RecordArchiveFilter;
  /** Deals only. */
  outcome?: DealOutcome;
  /** Deals only. */
  stageId?: string;
  /** Deals only: the deal's owner. */
  ownerActorEntityId?: string;
  /** Deals only. */
  companyEntityId?: string;
  /** Deals only: expected close date on or after this day (YYYY-MM-DD). */
  closeFrom?: string;
  /** Deals only: expected close date before this day (YYYY-MM-DD). */
  closeBefore?: string;
};

export function crmRecordAccess(context: RepositoryContext) {
  const { scope } = context;
  const org = scope.organizationId;
  function changed(
    ctx: RepositoryContext,
    record: { entityId: string; entityType: EntityType; accessEntityId?: string },
  ) {
    ctx.effects.hint(recordHint(org, record, ["detail", "activity", "related"]));
  }
  const target = (table: typeof crmDeals, id: string) =>
    and(eq(table.organizationId, org), eq(table.entityId, id));
  function requireDeal(ctx: RepositoryContext, id: string, edit = false) {
    return ctx.requireAccess(id, edit ? "edit" : "view", { type: "deal" });
  }
  async function owner(ctx: RepositoryContext) {
    const viewer = viewerActorJoins(ctx.scope, "crm_creator_entity");
    const responsible = alias(actors, "crm_responsible_actor");
    const responsibleEntity = alias(entities, "crm_responsible_entity");
    const [actor] = await ctx.db
      .select({ entityId: responsible.entityId, type: responsible.type })
      .from(actors)
      .innerJoin(viewer.entity, viewer.entityOn)
      .innerJoin(
        responsible,
        and(
          eq(responsible.organizationId, org),
          eq(responsible.entityId, permissionActorEntityId(ctx.scope)),
          activeActorCondition(responsible),
        ),
      )
      .innerJoin(
        responsibleEntity,
        and(
          eq(responsibleEntity.organizationId, responsible.organizationId),
          eq(responsibleEntity.entityId, responsible.entityId),
          isNull(responsibleEntity.deletedAt),
        ),
      )
      .where(and(viewer.actorOn, activeActorCondition()));
    if (!actor) throw new AccessDeniedError();
    if (actor.type !== "human")
      throw new ValidationError("CRM records require a human responsible owner.");
    return actor.entityId;
  }
  /** Filters deals joined to `header`, their header alias. */
  function listWhere(table: typeof crmDeals, header: typeof dealHeader, options: ListOptions) {
    const afterEntityId = entityCursor(options.afterEntityId);
    return and(
      eq(table.organizationId, org),
      context.readable(table.entityId),
      afterEntityId ? gt(table.entityId, afterEntityId) : undefined,
      archiveFilter(header, options.archived),
      options.search ? containsText(header.title, options.search) : undefined,
    );
  }
  return { changed, target, requireDeal, owner, listWhere };
}
