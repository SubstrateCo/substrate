import { crmWrite } from "@substrate/contracts/crm/input";
import type { VariantCatalog } from "@substrate/contracts/objects/variants";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { requireAppEnabled } from "../../../core/apps/access";
import { parseInput } from "../../../core/contacts/inputs";
import { entities } from "../../../core/entities/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { ConflictError, ValidationError } from "../../../errors";
import { objectVariantCatalogs } from "../../objects/variants/schema";
import { crmStages, crmDeals } from "../schema";
import { requireCrmAdmin } from "./settings";
import { crmSettings } from "./settings.schema";
import { and, asc, eq, getTableColumns, inArray, isNull, sql } from "drizzle-orm";

/** Shared CAS for stage configuration and deal-catalog publication. Call before reading stages. */
export async function claimCrmPipeline(ctx: RepositoryContext) {
  const org = ctx.scope.organizationId;
  const [settings] = await ctx.db
    .select({ version: crmSettings.pipelineVersion })
    .from(crmSettings)
    .where(eq(crmSettings.organizationId, org));
  const [claimed] = await ctx.db
    .insert(crmSettings)
    .values({ organizationId: org, pipelineVersion: 1 })
    .onConflictDoUpdate({
      target: crmSettings.organizationId,
      set: { pipelineVersion: sql`${crmSettings.pipelineVersion} + 1` },
      setWhere: eq(crmSettings.pipelineVersion, settings?.version ?? 0),
    })
    .returning({ version: crmSettings.pipelineVersion });
  return !!claimed;
}

export function crmPipelineRepository(context: RepositoryContext) {
  const { db, scope } = context;
  const org = scope.organizationId;
  async function stages(ctx: RepositoryContext) {
    return ctx.db
      .select()
      .from(crmStages)
      .where(eq(crmStages.organizationId, org))
      .orderBy(asc(crmStages.position));
  }
  /** Stages show in the pipeline, the deal lists and every deal; readers refresh CRM views. */
  function pipelineChanged(ctx: RepositoryContext) {
    ctx.effects.hint({ audience: realtimeKeys.organization(org), domain: "context" });
  }
  return {
    async configureStages(stages: { id?: string; name: string }[]) {
      const value = parseInput(
        crmWrite.options.find((option) => option.shape.action.value === "configureStages")!,
        { organizationId: org, action: "configureStages", stages },
      );
      if (value.action !== "configureStages") throw new ValidationError("Invalid stages.");
      const ids = stages.flatMap((stage) => (stage.id ? [stage.id] : []));
      if (new Set(ids).size !== ids.length) throw new ValidationError("Stage IDs must be unique.");
      return context.transaction(async (ctx) => {
        await requireCrmAdmin(ctx);
        if (!(await claimCrmPipeline(ctx)))
          throw new ConflictError("The pipeline changed. Reload and try again.");
        const existing = await ctx.db
          .select({
            ...getTableColumns(crmStages),
            variantCatalog: sql<VariantCatalog | null>`(
              select ${objectVariantCatalogs.catalog} from ${objectVariantCatalogs}
              where ${objectVariantCatalogs.organizationId} = ${org}
                and ${objectVariantCatalogs.objectKey} = 'deal'
            )`,
          })
          .from(crmStages)
          .where(eq(crmStages.organizationId, org));
        if (ids.some((id) => !existing.some((stage) => stage.id === id)))
          throw new ValidationError("Unknown stage.");
        const removed = existing.flatMap((stage) => (ids.includes(stage.id) ? [] : [stage.id]));
        if (removed.length) {
          const catalog = existing[0]?.variantCatalog;
          const mapped = catalog?.lifecycles.some((lifecycle) =>
            lifecycle.states.some((state) => !state.retired && removed.includes(state.category)),
          );
          if (mapped)
            throw new ConflictError(
              "Retire the lifecycle states using this stage before retiring it.",
            );
          if (catalog) {
            const [claimed] = await ctx.db
              .update(objectVariantCatalogs)
              .set({ writeRevision: sql`${objectVariantCatalogs.writeRevision} + 1` })
              .where(
                and(
                  eq(objectVariantCatalogs.organizationId, org),
                  eq(objectVariantCatalogs.objectKey, "deal"),
                  eq(objectVariantCatalogs.catalog, catalog),
                ),
              )
              .returning({ revision: objectVariantCatalogs.revision });
            if (!claimed) throw new ConflictError("The variant catalog changed. Reload it.");
          }
          const [used] = await ctx.db
            .select({ id: crmDeals.entityId })
            .from(crmDeals)
            .innerJoin(
              entities,
              and(
                eq(entities.organizationId, crmDeals.organizationId),
                eq(entities.entityId, crmDeals.entityId),
                isNull(entities.deletedAt),
              ),
            )
            .where(
              and(
                eq(crmDeals.organizationId, org),
                inArray(crmDeals.stageId, removed),
                eq(crmDeals.outcome, "open"),
              ),
            )
            .limit(1);
          if (used) throw new ConflictError("Move open deals before retiring a stage.");
          await ctx.db
            .update(crmStages)
            .set({ retired: true })
            .where(and(eq(crmStages.organizationId, org), inArray(crmStages.id, removed)));
        }
        const positioned = stages.map((stage, position) => ({ ...stage, position }));
        const kept = positioned.filter((stage) => stage.id);
        if (kept.length)
          await ctx.db.execute(sql`update ${crmStages}
            set name = v.name, position = v.position, retired = false
            from (values ${sql.join(
              kept.map(
                (stage) =>
                  sql`(${stage.id}::uuid, ${stage.name}::text, ${stage.position}::integer)`,
              ),
              sql`, `,
            )}) as v(id, name, position)
            where ${crmStages.organizationId} = ${org} and ${crmStages.id} = v.id`);
        const added = positioned.filter((stage) => !stage.id);
        if (added.length)
          await ctx.db.insert(crmStages).values(
            added.map((stage) => ({
              organizationId: org,
              name: stage.name,
              position: stage.position,
            })),
          );
        pipelineChanged(ctx);
        return ctx.db
          .select()
          .from(crmStages)
          .where(eq(crmStages.organizationId, org))
          .orderBy(asc(crmStages.position));
      });
    },
    async pipeline() {
      await requireAppEnabled(context, "crm");
      return db
        .select()
        .from(crmStages)
        .where(eq(crmStages.organizationId, org))
        .orderBy(asc(crmStages.position), asc(crmStages.id));
    },
    async ensurePipeline() {
      return context.transaction(async (ctx) => {
        await requireAppEnabled(ctx, "crm");
        const existing = await stages(ctx);
        if (existing.length) return existing;
        const claimed = await claimCrmPipeline(ctx);
        const rows = await stages(ctx);
        if (rows.length) return rows;
        if (!claimed) throw new ConflictError("The pipeline changed. Reload and try again.");
        // No hint: nobody can hold stale CRM data. Every pipeline read creates the stages first,
        // no deal exists without a stage, and the settings read the same before the claim. A hint
        // would only make the reader re-read what it just read.
        return ctx.db
          .insert(crmStages)
          .values(
            ["Qualification", "Discovery", "Proposal", "Negotiation"].map((name, position) => ({
              organizationId: org,
              name,
              position,
            })),
          )
          .returning();
      });
    },
  };
}
