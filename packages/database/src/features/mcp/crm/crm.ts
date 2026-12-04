import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import { crmFromMessage } from "@substrate/contracts/crm/from-message";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { ValidationError } from "../../../errors";
import { companiesRepository } from "../../contacts/companies";
import { contactApplicationRepository } from "../../contacts/repository";
import { requireDealRelations } from "../../crm/deals/deal-relations";
import { createCrmFromMessageInContext } from "../../crm/from-message";
import { crmRepository } from "../../crm/repository";
import { requireCrmAdmin } from "../../crm/settings/settings";
import { supplied } from "../formatting";
import { afterEntityCursor } from "../pagination";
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
    async list({ cursor, ...input }: McpInput<"list_crm_records">) {
      const limit = input.limit ?? 25;
      const position = afterEntityCursor(context, "list_crm_records", { ...input, cursor });
      type Options = typeof input & { afterEntityId?: string };
      const dealsWithStage = async (options: Options) => {
        const deals = await crm.listDeals(options);
        const names = deals.length ? await stageNames() : new Map<string, string>();
        return deals.map((deal) => ({ ...deal, stageName: names.get(deal.stageId) ?? null }));
      };
      const { kind } = input;
      if (!kind) {
        if (position.value) throw new ValidationError("Paging needs a kind.");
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
      const rows = await list({ ...input, afterEntityId: position.value, limit });
      const last = rows.at(-1);
      const lastId = last && ("contact" in last ? last.contact.entityId : last.entityId);
      const more =
        rows.length === limit &&
        lastId !== undefined &&
        (await list({ ...input, afterEntityId: lastId, limit: 1 })).length > 0;
      return { items: rows, nextCursor: position.next(more ? lastId : null) };
    },
    async get(input: { entityId: string }) {
      const { entity } = await context.requireAccess(input.entityId, "view");
      if (entity.entityType === "company" || entity.entityType === "contact")
        throw new ValidationError(
          `This is a ${entity.entityType}. Read it with get_${entity.entityType}.`,
        );
      const record = await readDeal(input.entityId);
      return { record, linked: await linkSummary(context, identity, input.entityId) };
    },
    async createDeal({ sourceMessageId, associate, ...input }: McpInput<"create_crm_deal">) {
      if (!sourceMessageId) return { record: await crm.createDeal(input) };
      const { requestId, ...fields } = input;
      const { entityId } = await createCrmFromMessageInContext(
        context,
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
      );
      return { record: (await crm.getDeal(entityId)).deal };
    },
    async updateDeal(input: McpInput<"update_crm_deal">) {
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
    assignOwner: (input: McpInput<"assign_crm_owner">) => crm.assignOwner(input.entityId, input),
    async requireContact(entityId: string) {
      await contacts.getContact(entityId);
    },
  };
}
