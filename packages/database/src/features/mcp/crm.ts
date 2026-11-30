import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import { crmFromMessage } from "@substrate/contracts/crm/from-message";
import type { CrmFromMessageResult } from "@substrate/contracts/crm/from-message";

import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { ValidationError } from "../../errors";
import { companiesRepository } from "../contacts/companies";
import { contactApplicationRepository } from "../contacts/repository";
import { requireDealRelations } from "../crm/deals/deal-relations";
import { createCrmFromMessageInContext } from "../crm/from-message";
import { crmRepository } from "../crm/repository";
import { requireCrmAdmin } from "../crm/settings";
import { form } from "./contacts";
import { supplied } from "./formatting";
import { linkSummary } from "./links";
import { mcpTaskQueries } from "./tasks";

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
  const readRecord = (result: CrmFromMessageResult) => {
    if (result.entityType === "deal") return readDeal(result.entityId);
    if (result.entityType === "company") return companies.getCompany(result.entityId);
    return contacts.getContact(result.entityId);
  };
  const fromMessageView = async (result: CrmFromMessageResult) => ({
    entityId: result.entityId,
    entityType: result.entityType,
    record: await readRecord(result),
  });
  return {
    fromMessageView,
    async createFromMessage(input: McpInput<"create_crm_from_message">) {
      const result = await createCrmFromMessageInContext(
        context,
        identity,
        form(crmFromMessage, { ...input, organizationId: context.scope.organizationId }),
      );
      return fromMessageView(result);
    },
    async settings() {
      return { settings: await crm.settings() };
    },
    async updateSettings(input: McpInput<"update_crm_settings">) {
      return { settings: await crm.updateSettings(input) };
    },
    async requireSettingsAdmin() {
      await requireCrmAdmin(context);
    },
    async createFollowUp(input: McpInput<"create_crm_follow_up">) {
      const task = await crm.createFollowUp(input);
      return mcpTaskQueries(context, identity).getTask(task.entityId);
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
    async list(input: McpInput<"list_crm_records">) {
      const limit = input.limit ?? 25;
      const dealsWithStage = async (options: typeof input) => {
        const deals = await crm.listDeals(options);
        const names = deals.length ? await stageNames() : new Map<string, string>();
        return deals.map((deal) => ({ ...deal, stageName: names.get(deal.stageId) ?? null }));
      };
      const { kind } = input;
      if (!kind) {
        const options = { ...input, afterEntityId: undefined, limit };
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
          nextAfterEntityId: null,
        };
      }
      const list = (options: typeof input) => {
        switch (kind) {
          case "company":
            return companies.listCompanies(options);
          case "contact":
            return contacts.listContacts(options);
          case "deal":
            return dealsWithStage(options);
        }
      };
      const rows = await list({ ...input, limit });
      const last = rows.at(-1);
      const lastId = last && ("contact" in last ? last.contact.entityId : last.entityId);
      const more =
        rows.length === limit &&
        lastId !== undefined &&
        (await list({ ...input, afterEntityId: lastId, limit: 1 })).length > 0;
      return { items: rows, nextAfterEntityId: more ? lastId : null };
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
    async pipeline() {
      return { stages: await crm.pipeline() };
    },
    async createDeal(input: McpInput<"create_crm_deal">) {
      return { record: await crm.createDeal(input) };
    },
    async updateDeal(input: McpInput<"update_crm_deal">) {
      const { entityId, expectedVersion, requestId: _request, ...changes } = input;
      const { deal, contacts: people } = await crm.getDeal(entityId);
      return {
        record: await crm.updateDeal(entityId, expectedVersion, {
          title: deal.title,
          companyEntityId: deal.companyEntityId,
          contactEntityIds: people.map((entry) => entry.contact.entityId),
          primaryContactEntityId: people.find((entry) => entry.isPrimary)?.contact.entityId ?? null,
          stageId: deal.stageId,
          amount: deal.amount,
          currency: deal.currency,
          expectedCloseDate: deal.expectedCloseDate,
          summary: deal.summary,
          ...supplied(changes),
        }),
      };
    },
    async transition(input: McpInput<"transition_crm_deal">) {
      const { entityId, ...change } = input;
      const stageId = change.stageId ?? (await crm.getDeal(entityId)).deal.stageId;
      return { record: await crm.transitionDeal(entityId, { ...change, stageId }) };
    },
    followUps: (entityId: string) => crm.followUps(entityId),
    async archiveRecord(input: McpInput<"archive_crm_record">) {
      await crm.getDeal(input.entityId);
      await crm.archive(input.entityId, input.archived);
      return { record: await readDeal(input.entityId) };
    },
    assignOwner: (input: McpInput<"assign_crm_owner">) => crm.assignOwner(input.entityId, input),
    async share(input: McpInput<"share_crm_record">) {
      return crm.share(input.entityId, input.actorEntityId, input.level);
    },
    async revoke(input: McpInput<"revoke_crm_access">) {
      return crm.revoke(input.entityId, input.actorEntityId);
    },
    async requireContact(entityId: string) {
      await contacts.getContact(entityId);
    },
  };
}
