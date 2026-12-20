import type { ActivityInput } from "@substrate/contracts/activity";
import type { ScalarExtensionWrite } from "@substrate/contracts/agent-tools/tools";
import { dealFields, crmBoardLimit, crmWrite } from "@substrate/contracts/crm/input";
import type { VariantWrite } from "@substrate/contracts/objects/variants";

import { requireAppEnabled } from "../../../core/apps/access";
import { companies } from "../../../core/contacts/companies.schema";
import { parseInput } from "../../../core/contacts/inputs";
import {
  companyHeader,
  companyHeaderOn,
  companyRecord,
  contactHeader,
  contactHeaderOn,
  contactRecord,
} from "../../../core/contacts/record";
import { contacts } from "../../../core/contacts/schema";
import { objectChanges } from "../../../core/objects/events";
import { RepositoryContext, pageSize } from "../../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../../core/requests/once";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { recordActivity } from "../../activity/activity";
import { notifyRecordUpdate, readAssignmentAlerts } from "../../notifications/effects";
import { dealVariantScope } from "../../objects/variants/catalog";
import { prepareVariant } from "../../objects/variants/records";
import { objectVariantCatalogs } from "../../objects/variants/schema";
import { crmRecordAccess, type ListOptions } from "../access/record-access";
import { crmStages, crmDeals, crmDealContacts } from "../schema";
import { createOnce } from "./creation";
import { requireDealRelations } from "./deal-relations";
import { dealObject, dealProjection, planDealScalars } from "./object";
import { dealHeader, dealHeaderOn, type DealRow } from "./record";
import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";
type DealInput = z.input<typeof dealFields>;
type Transition = Extract<z.output<typeof crmWrite>, { action: "transitionDeal" }>;
type VariantInput = { variant?: VariantWrite; variantExtensions?: ScalarExtensionWrite };

function requireVariantStage(category: string | undefined, stageId: string) {
  if (category !== undefined && category !== stageId)
    throw new ValidationError("Choose the stage of the deal's lifecycle state.");
}

export function crmDealsRepository(context: RepositoryContext) {
  const { db, scope } = context;
  const org = scope.organizationId;
  const dealRecord = dealProjection(org, "full");
  const hasVariantCatalog = () => sql<boolean>`exists (
    select 1 from ${objectVariantCatalogs}
    where ${objectVariantCatalogs.organizationId} = ${org}
      and ${objectVariantCatalogs.objectKey} = 'deal'
  )`;
  const { changed, target, requireDeal, owner, listWhere } = crmRecordAccess(context);
  const companyTarget = (id: string) =>
    and(eq(companies.organizationId, org), eq(companies.entityId, id));
  const readableCompany = (ctx: RepositoryContext) =>
    ctx.readable(companies.entityId, "view", "company");
  const dealListWhere = (options: ListOptions) =>
    and(
      listWhere(crmDeals, dealHeader, options),
      options.outcome ? eq(crmDeals.outcome, options.outcome) : undefined,
      options.stageId ? eq(crmDeals.stageId, options.stageId) : undefined,
      options.ownerActorEntityId
        ? eq(dealHeader.responsibleActorEntityId, options.ownerActorEntityId)
        : undefined,
      options.companyEntityId
        ? and(
            eq(crmDeals.companyEntityId, options.companyEntityId),
            context.readable(crmDeals.companyEntityId, "view", "company"),
          )
        : undefined,
      options.closeFrom ? gte(crmDeals.expectedCloseDate, options.closeFrom) : undefined,
      options.closeBefore ? lt(crmDeals.expectedCloseDate, options.closeBefore) : undefined,
    );
  async function validateDeal(
    ctx: RepositoryContext,
    value: z.output<typeof dealFields>,
    options: { hasRetainedRelationships?: boolean; requireActiveStage?: boolean } = {},
  ) {
    if (
      !value.companyEntityId &&
      !value.contactEntityIds.length &&
      !options.hasRetainedRelationships
    )
      throw new ValidationError("Choose a company or contact.");
    if ((value.amount === null) !== (value.currency === null))
      throw new ValidationError("Amount and currency must be supplied together.");
    if (value.currency && !Intl.supportedValuesOf("currency").includes(value.currency))
      throw new ValidationError("Choose a supported currency.");
    if (
      value.primaryContactEntityId &&
      !value.contactEntityIds.includes(value.primaryContactEntityId)
    )
      throw new ValidationError("The primary contact must be a participant.");
    if (new Set(value.contactEntityIds).size !== value.contactEntityIds.length)
      throw new ValidationError("Participant contacts must be unique.");
    await requireDealRelations(ctx, value);
    if (options.requireActiveStage !== false) return requireStage(ctx, value.stageId);
  }
  async function presentDeal(ctx: RepositoryContext, row: DealRow) {
    if (!row.companyEntityId) return row;
    const [company] = await ctx.db
      .select({ id: companies.entityId })
      .from(companies)
      .where(and(companyTarget(row.companyEntityId), readableCompany(ctx)));
    return { ...row, companyEntityId: company?.id ?? null };
  }
  async function requireStage(ctx: RepositoryContext, id: string) {
    const [stage] = await ctx.db
      .select({
        hasVariants: hasVariantCatalog(),
      })
      .from(crmStages)
      .where(
        and(eq(crmStages.organizationId, org), eq(crmStages.id, id), eq(crmStages.retired, false)),
      );
    if (!stage) throw new ValidationError("Choose an active stage.");
    return stage;
  }
  async function participants(
    ctx: RepositoryContext,
    id: string,
    value: z.output<typeof dealFields>,
    retained: { contactEntityId: string; isPrimary: boolean }[] = [],
    created = false,
  ) {
    if (!created)
      await ctx.db
        .delete(crmDealContacts)
        .where(and(eq(crmDealContacts.organizationId, org), eq(crmDealContacts.dealEntityId, id)));
    if (value.contactEntityIds.length || retained.length)
      await ctx.db.insert(crmDealContacts).values([
        ...[...new Set(value.contactEntityIds)].map((contactEntityId) => ({
          organizationId: org,
          dealEntityId: id,
          contactEntityId,
          isPrimary: contactEntityId === value.primaryContactEntityId,
        })),
        ...retained.map((row) => ({
          organizationId: org,
          dealEntityId: id,
          contactEntityId: row.contactEntityId,
          isPrimary: value.primaryContactEntityId ? false : row.isPrimary,
        })),
      ]);
  }
  async function currentDeal(ctx: RepositoryContext, id: string, version: number) {
    const [row] = await ctx.db
      .select({ ...dealRecord, hasVariants: hasVariantCatalog() })
      .from(crmDeals)
      .innerJoin(dealHeader, dealHeaderOn)
      .where(target(crmDeals, id));
    if (!row) throw new AccessDeniedError();
    const { hasVariants, ...deal } = row;
    if (deal.version !== version)
      throw new ConflictError("The deal changed. Reload and try again.");
    if (deal.archivedAt) throw new ValidationError("Restore the deal first.");
    return { deal, hasVariants };
  }
  const dealAt = (id: string, version: number) =>
    and(target(crmDeals, id), eq(crmDeals.version, version));
  const dealChanged = () => new ConflictError("The deal changed. Reload and try again.");
  return {
    async createDeal(input: DealInput & VariantInput & { requestId?: string }) {
      const value = parseInput(dealFields, input);
      return createOnce(
        context,
        "crm_deal",
        input.requestId,
        {
          ...value,
          contactEntityIds: [...value.contactEntityIds].sort(),
          variant: input.variant,
          variantExtensions: input.variantExtensions,
        },
        async (ctx) => {
          const ownerActorEntityId = await owner(ctx);
          const stage = await validateDeal(ctx, value);
          const scalarPlan = planDealScalars(org, value, value);
          const {
            contactEntityIds: _,
            primaryContactEntityId: __,
            title,
            ...fields
          } = {
            ...value,
            ...scalarPlan.normalized,
          };
          const entity = await ctx.createEntity("deal", {
            title,
            responsibleActorEntityId: ownerActorEntityId,
          });
          const prepared =
            stage?.hasVariants || input.variant || input.variantExtensions
              ? await prepareVariant(ctx, {
                  scope: dealVariantScope,
                  entityId: entity.entityId,
                  creating: true,
                  write: input.variant,
                  extensions: input.variantExtensions,
                })
              : undefined;
          requireVariantStage(prepared?.category, value.stageId);
          const [row] = await ctx.db
            .insert(crmDeals)
            .values({
              ...fields,
              entityType: "deal",
              organizationId: org,
              entityId: entity.entityId,
            })
            .returning();
          await prepared?.save();
          await participants(ctx, entity.entityId, value, [], true);
          changed(ctx, entity);
          await recordActivity(
            ctx,
            { entityId: entity.entityId, action: "created", variantChange: prepared?.change },
            entity,
          );
          const deal: DealRow = { ...row!, title, ownerActorEntityId, archivedAt: null };
          return deal;
        },
        async (ctx, id) => (await crmDealsRepository(ctx).getDeal(id)).deal,
      );
    },
    async updateDeal(id: string, expectedVersion: number, input: DealInput) {
      const value = parseInput(dealFields, input);
      return context.transaction(async (ctx) => {
        const access = await requireDeal(ctx, id, true);
        const { deal: previous, hasVariants } = await currentDeal(ctx, id, expectedVersion);
        if (previous.stageId !== value.stageId)
          throw new ValidationError("Use a stage transition to change stage.");
        const previousParticipants = await ctx.db
          .select({
            contactEntityId: crmDealContacts.contactEntityId,
            isPrimary: crmDealContacts.isPrimary,
            readable: sql<boolean>`${ctx.readable(crmDealContacts.contactEntityId, "view", "contact")}`,
          })
          .from(crmDealContacts)
          .where(
            and(eq(crmDealContacts.organizationId, org), eq(crmDealContacts.dealEntityId, id)),
          );
        const priorParticipants = previousParticipants.map(({ contactEntityId, isPrimary }) => ({
          contactEntityId,
          isPrimary,
        }));
        const retained = previousParticipants.flatMap(({ readable, ...row }) =>
          readable ? [] : [row],
        );
        const [visibleCompany] = previous.companyEntityId
          ? await ctx.db
              .select({ id: companies.entityId })
              .from(companies)
              .where(and(companyTarget(previous.companyEntityId), readableCompany(ctx)))
          : [];
        const retainedCompanyId =
          previous.companyEntityId && !visibleCompany && !value.companyEntityId
            ? previous.companyEntityId
            : null;
        await validateDeal(ctx, value, {
          hasRetainedRelationships: !!retainedCompanyId || retained.length > 0,
          requireActiveStage: false,
        });
        const { contactEntityIds: _, primaryContactEntityId: __, title, ...fields } = value;
        const nextParticipants = [
          ...value.contactEntityIds.map((contactEntityId) => ({
            contactEntityId,
            isPrimary: contactEntityId === value.primaryContactEntityId,
          })),
          ...retained.map((row) => ({
            ...row,
            isPrimary: value.primaryContactEntityId ? false : row.isPrimary,
          })),
        ];
        const scalarPlan = planDealScalars(org, previous, value);
        // SAFETY: planDealScalars accepts only the five descriptive CRM activity field IDs.
        const changedFields = scalarPlan.changes.map(
          ({ fieldId }) => fieldId as NonNullable<ActivityInput["changedFields"]>[number],
        );
        if (previous.companyEntityId !== (retainedCompanyId ?? fields.companyEntityId))
          changedFields.push("company");
        if (participantKey(priorParticipants) !== participantKey(nextParticipants))
          changedFields.push("contacts");
        if (!changedFields.length)
          return { ...previous, companyEntityId: value.companyEntityId ?? null };
        const prepared = hasVariants
          ? await prepareVariant(ctx, {
              scope: dealVariantScope,
              entityId: id,
              creating: false,
            })
          : undefined;
        await ctx.updateHeader(id, scalarPlan.partitions.get("header") ?? {});
        const [row] = await ctx.db
          .update(crmDeals)
          .set({
            ...scalarPlan.partitions.get("deal"),
            companyEntityId: retainedCompanyId ?? fields.companyEntityId,
            version: previous.version + 1,
          })
          .where(dealAt(id, previous.version))
          .returning();
        if (!row) throw dealChanged();
        await prepared?.save();
        if (changedFields.includes("contacts")) await participants(ctx, id, value, retained);
        changed(ctx, access.entity);
        if (changedFields.length)
          await recordActivity(
            ctx,
            {
              entityId: id,
              action: "updated",
              changedFields,
              variantChange: prepared?.selectionChange,
              objectChanges: objectChanges(
                dealObject(org),
                previous,
                Object.fromEntries(
                  scalarPlan.changes
                    .filter(({ fieldId }) => fieldId !== "amount")
                    .map(({ fieldId, after }) => [fieldId, after]),
                ),
              ),
            },
            access,
          );
        return { ...previous, ...row, title, companyEntityId: value.companyEntityId ?? null };
      });
    },
    async transitionDeal(
      id: string,
      input: Omit<Transition, "action" | "organizationId" | "entityId"> & VariantInput,
    ) {
      return context.transaction(async (ctx) => {
        const access = await requireDeal(ctx, id, true);
        const fingerprint = requestFingerprint([
          id,
          input.expectedVersion,
          input.stageId,
          input.outcome,
          input.lostReason ?? null,
          ...(input.variant !== undefined || input.variantExtensions !== undefined
            ? [input.variant, input.variantExtensions]
            : []),
        ]);
        if (await previousRequest(ctx, "deal_transition", input.requestId, fingerprint)) {
          const [row] = await ctx.db
            .select(dealRecord)
            .from(crmDeals)
            .innerJoin(dealHeader, dealHeaderOn)
            .where(target(crmDeals, id));
          return presentDeal(ctx, row!);
        }
        const { deal: previous } = await currentDeal(ctx, id, input.expectedVersion);
        const stage = await requireStage(ctx, input.stageId);
        const prepared =
          stage.hasVariants || input.variant || input.variantExtensions
            ? await prepareVariant(ctx, {
                scope: dealVariantScope,
                entityId: id,
                creating: false,
                write: input.variant,
                extensions: input.variantExtensions,
              })
            : undefined;
        requireVariantStage(prepared?.category, input.stageId);
        const lostReason = input.outcome === "lost" ? (input.lostReason ?? null) : null;
        const nativeUnchanged =
          previous.stageId === input.stageId &&
          previous.outcome === input.outcome &&
          previous.lostReason === lostReason;
        if (nativeUnchanged && !prepared?.change && !input.variantExtensions) {
          await recordRequest(ctx, "deal_transition", input.requestId, id);
          return presentDeal(ctx, previous);
        }
        const now = new Date();
        let closedAt = previous.outcome === input.outcome ? previous.closedAt : now;
        if (input.outcome === "open") closedAt = null;
        await ctx.touch(id);
        const [row] = await ctx.db
          .update(crmDeals)
          .set({
            stageId: input.stageId,
            outcome: input.outcome,
            lostReason: input.outcome === "lost" ? input.lostReason : null,
            version: previous.version + 1,
            closedAt,
          })
          .where(dealAt(id, previous.version))
          .returning();
        if (!row) throw dealChanged();
        await prepared?.save();
        await recordRequest(ctx, "deal_transition", input.requestId, id);
        changed(ctx, access.entity);
        const changedFields: NonNullable<ActivityInput["changedFields"]> = [];
        if (previous.stageId !== input.stageId) changedFields.push("stage");
        if (previous.outcome !== input.outcome) changedFields.push("outcome");
        if (previous.lostReason !== row.lostReason) changedFields.push("lostReason");
        const event =
          changedFields.length || prepared?.change
            ? await recordActivity(
                ctx,
                {
                  entityId: id,
                  action: "stage_changed",
                  changedFields,
                  variantChange: prepared?.change,
                  objectOnly: !changedFields.length,
                },
                access,
              )
            : null;
        if (previous.outcome !== input.outcome && input.outcome !== "open") {
          await readAssignmentAlerts(ctx, id);
          await notifyRecordUpdate(ctx, id, event!.id);
        }
        return presentDeal(ctx, { ...previous, ...row });
      });
    },
    async listDeals(options: ListOptions = {}) {
      await requireAppEnabled(context, "crm");
      const rows = await db
        .select(dealRecord)
        .from(crmDeals)
        .innerJoin(dealHeader, dealHeaderOn)
        .where(dealListWhere(options))
        .orderBy(asc(crmDeals.entityId))
        .limit(pageSize(options.limit));
      const companyIds = [
        ...new Set(rows.flatMap((row) => (row.companyEntityId ? [row.companyEntityId] : []))),
      ];
      const readable = companyIds.length
        ? await db
            .select({ id: companies.entityId })
            .from(companies)
            .where(
              and(
                eq(companies.organizationId, org),
                inArray(companies.entityId, companyIds),
                readableCompany(context),
              ),
            )
        : [];
      const readableCompanies = new Set(readable.map((company) => company.id));
      return rows.map((row) => ({
        ...row,
        companyEntityId:
          row.companyEntityId && readableCompanies.has(row.companyEntityId)
            ? row.companyEntityId
            : null,
      }));
    },
    /**
     * A page of the deal lists, with only what a list row shows. It names no company, so it needs
     * no company check.
     */
    async dealListPage(options: ListOptions = {}) {
      await requireAppEnabled(context, "crm");
      return db
        .select(dealProjection(org, "list"))
        .from(crmDeals)
        .innerJoin(dealHeader, dealHeaderOn)
        .where(dealListWhere(options))
        .orderBy(asc(crmDeals.entityId))
        .limit(pageSize(options.limit));
    },
    /**
     * The open deals of the pipeline board, with only the fields a card shows, in one read. One
     * more than the limit is read to tell whether the board is cut.
     */
    async boardDeals(options: { search?: string } = {}) {
      await requireAppEnabled(context, "crm");
      const rows = await db
        .select(dealProjection(org, "board"))
        .from(crmDeals)
        .innerJoin(dealHeader, dealHeaderOn)
        .where(
          and(
            listWhere(crmDeals, dealHeader, { search: options.search, archived: "active" }),
            eq(crmDeals.outcome, "open"),
          ),
        )
        .orderBy(asc(crmDeals.entityId))
        .limit(crmBoardLimit + 1);
      return { deals: rows.slice(0, crmBoardLimit), truncated: rows.length > crmBoardLimit };
    },
    async getDeal(id: string) {
      const access = await requireDeal(context, id);
      const [raw] = await db
        .select(dealRecord)
        .from(crmDeals)
        .innerJoin(dealHeader, dealHeaderOn)
        .where(target(crmDeals, id));
      if (!raw) throw new AccessDeniedError();
      const [companyRows, people] = await Promise.all([
        raw.companyEntityId
          ? db
              .select(companyRecord)
              .from(companies)
              .innerJoin(companyHeader, companyHeaderOn)
              .where(and(companyTarget(raw.companyEntityId), readableCompany(context)))
          : Promise.resolve([]),
        db
          .select({ contact: contactRecord, isPrimary: crmDealContacts.isPrimary })
          .from(crmDealContacts)
          .innerJoin(
            contacts,
            and(
              eq(contacts.organizationId, crmDealContacts.organizationId),
              eq(contacts.entityId, crmDealContacts.contactEntityId),
            ),
          )
          .innerJoin(contactHeader, contactHeaderOn)
          .where(
            and(
              eq(crmDealContacts.organizationId, org),
              eq(crmDealContacts.dealEntityId, id),
              context.readable(contacts.entityId, "view", "contact"),
            ),
          ),
      ]);
      const company = companyRows.at(0);
      return {
        deal: { ...raw, companyEntityId: company?.entityId ?? null },
        company: company ?? null,
        contacts: people,
        level: access.level,
      };
    },
  };
}
function participantKey(rows: { contactEntityId: string; isPrimary: boolean }[]) {
  return rows
    .map((row) => `${row.contactEntityId}:${row.isPrimary}`)
    .sort()
    .join(",");
}
