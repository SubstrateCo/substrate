import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import { crmFromMessage } from "@substrate/contracts/crm/from-message";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { ValidationError } from "../../../errors";
import { resolveActor } from "../../agent-work/actor-alias";
import { companiesRepository } from "../../contacts/companies";
import { contactApplicationRepository } from "../../contacts/repository";
import { requireDealRelations } from "../../crm/deals/deal-relations";
import { createCrmFromMessageInContext } from "../../crm/from-message";
import { crmRepository } from "../../crm/repository";
import { requireCrmAdmin } from "../../crm/settings/settings";
import { supplied } from "../formatting";
import { afterEntityCursor, pageAfterEntity } from "../pagination";
import { readScalarExtensions, withRecordExtensions } from "../record-extensions";
import { linkSummary } from "../records/links";
import { form } from "./contacts";

export function mcpCrmTools(context: RepositoryContext, identity: SessionIdentity) {
  const crm = crmRepository(context);
  const contacts = contactApplicationRepository(context);
  const companies = companiesRepository(context);
  const stageNames = async () =>
    new Map((await crm.pipeline()).map((stage) => [stage.id, stage.name]));
  const readDeal = async (entityId: string) => {
    const found = await crm.getDeal(entityId);
    const stageName = (await stageNames()).get(found.deal.stageId) ?? null;
    return { ...found, deal: { ...found.deal, stageName } };
  };
  return {
    async setup() {
      return { stages: await crm.pipeline(), settings: await crm.settings() };
    },
    async updateSettings(input: McpInput<"update_crm_settings">) {
      return { settings: await crm.updateSettings(input) };
    },
    async requireSettingsAdmin() {
      await requireCrmAdmin(context);
    },
    async requireDealRelations(input: {
      companyEntityId?: string | null;
      contactEntityIds?: string[];
    }) {
      await requireDealRelations(
        context,
        { companyEntityId: input.companyEntityId, contactEntityIds: input.contactEntityIds ?? [] },
        { active: false },
      );
    },
    async list(raw: McpInput<"list_crm_records">) {
      const { cursor: _, kind: requested, ownerActorId, ...rest } = raw;
      const { stageId, outcome, companyEntityId, closeFrom, closeBefore, ...input } = rest;
      const dealFilters = supplied({
        stageId,
        outcome,
        companyEntityId,
        closeFrom,
        closeBefore,
        ownerActorEntityId: await resolveActor(context, identity, ownerActorId),
      });
      // A deal filter names deals, so the call needs no kind.
      const dealsOnly = Object.keys(dealFilters).length > 0;
      if (dealsOnly && requested && requested !== "deal")
        throw new ValidationError(
          `stageId, outcome, ownerActorId, companyEntityId, closeFrom and closeBefore filter deals. Leave them out to list a ${requested}, or set kind to deal.`,
        );
      const kind = dealsOnly ? "deal" : requested;
      const limit = input.limit ?? 25;
      const position = afterEntityCursor(context, "list_crm_records", raw);
      type Options = typeof input & { afterEntityId?: string };
      const dealsWithStage = async (options: Options) => {
        const deals = await crm.listDeals({ ...options, ...dealFilters });
        const names = deals.length ? await stageNames() : new Map<string, string>();
        return deals.map((deal) => ({ ...deal, stageName: names.get(deal.stageId) ?? null }));
      };
      if (!kind) {
        if (position.value) throw new ValidationError("Paging needs a kind or a deal filter.");
        const options = { ...input, limit };
        const [found, people, deals] = await Promise.all([
          companies.listCompanies(options),
          contacts.listContacts(options),
          dealsWithStage(options),
        ]);
        return {
          items: [
            ...found.map((row) => ({ kind: "company" as const, ...row })),
            ...people.map((row) => ({ kind: "contact" as const, ...row })),
            ...deals.map((row) => ({ kind: "deal" as const, ...row })),
          ],
          nextCursor: null,
        };
      }
      const list = (options: Options) => {
        switch (kind) {
          case "company":
            return companies.listCompanies(options);
          case "contact":
            return contacts.listContacts(options);
          case "deal":
            return dealsWithStage(options);
        }
      };
      const page = await pageAfterEntity<Awaited<ReturnType<typeof list>>[number]>(
        limit,
        (take) => list({ ...input, afterEntityId: position.value, limit: take }),
        async (last) => (await list({ ...input, afterEntityId: last, limit: 1 })).length > 0,
        (row) => ("contact" in row ? row.contact.entityId : row.entityId),
      );
      return { items: page.items, nextCursor: position.next(page.next) };
    },
    /** A deal for get_record, which has already resolved the record's type. */
    async get(input: { entityId: string }) {
      // getDeal checks access to the deal.
      const record = await readDeal(input.entityId);
      return { record, linked: await linkSummary(context, identity, input.entityId) };
    },
    async createDeal({
      sourceMessageId,
      associate,
      extensions,
      ...input
    }: McpInput<"create_crm_deal">) {
      return context.transaction(async (tx) => {
        const crm = crmRepository(tx);
        let record;
        if (!sourceMessageId)
          record = await crm.createDeal({ ...input, variantExtensions: extensions });
        else {
          const { requestId, ...fields } = input;
          const { entityId } = await createCrmFromMessageInContext(
            tx,
            identity,
            form(crmFromMessage, {
              organizationId: context.scope.organizationId,
              kind: "deal",
              messageId: sourceMessageId,
              requestId,
              associate,
              // Asking for this deal is the owner's approval of its fields for the deal's readers.
              consentToRecordAudience: true,
              fields,
            }),
            { variantExtensions: extensions },
          );
          record = (await crm.getDeal(entityId)).deal;
        }
        return {
          record,
          ...(extensions && {
            extensions: await readScalarExtensions(tx, "deal", record.entityId),
          }),
        };
      });
    },
    updateDeal: withRecordExtensions(
      context,
      "deal",
      async (input: McpInput<"update_crm_deal">) => {
        const { entityId, expectedVersion, requestId, stageId, outcome, lostReason, ...changes } =
          input;
        const { deal, contacts: people } = await crm.getDeal(entityId);
        const fields = supplied(changes);
        let record =
          Object.keys(fields).length > 0
            ? await crm.updateDeal(entityId, expectedVersion, {
                title: deal.title,
                companyEntityId: deal.companyEntityId,
                contactEntityIds: people.map((entry) => entry.contact.entityId),
                primaryContactEntityId:
                  people.find((entry) => entry.isPrimary)?.contact.entityId ?? null,
                stageId: deal.stageId,
                amount: deal.amount,
                currency: deal.currency,
                expectedCloseDate: deal.expectedCloseDate,
                summary: deal.summary,
                ...fields,
              })
            : undefined;
        if (stageId === undefined && outcome === undefined && lostReason === undefined)
          return { record: record ?? deal };
        // Stage and outcome change through a transition, which keeps the pipeline history.
        record = await crm.transitionDeal(entityId, {
          expectedVersion: record ? record.version : expectedVersion,
          requestId,
          stageId: stageId ?? deal.stageId,
          outcome: outcome ?? deal.outcome,
          lostReason: lostReason ?? null,
        });
        return { record };
      },
    ),
    assignOwner: (input: McpInput<"assign_crm_owner">) => crm.assignOwner(input.entityId, input),
    async requireContact(entityId: string) {
      await contacts.getContact(entityId);
    },
  };
}
