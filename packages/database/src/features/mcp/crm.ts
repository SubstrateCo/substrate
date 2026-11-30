import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import { crmFromMessage } from "@substrate/contracts/crm/from-message";
import type { CrmFromMessageResult } from "@substrate/contracts/crm/from-message";
import type { JsonValue } from "@substrate/contracts/harness-runtime";

import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { contactApplicationRepository } from "../contacts/repository";
import { requireDealRelations } from "../crm/deals/deal-relations";
import { createCrmFromMessageInContext } from "../crm/from-message";
import { crmRepository } from "../crm/repository";
import { requireCrmAdmin } from "../crm/settings";
import { contactExtras, form, mcpContactTools, requireDialable } from "./contacts";
import { linkSummary } from "./links";
import { mcpTaskQueries } from "./tasks";

function supplied<T extends { [field: string]: JsonValue | undefined }>(changes: T) {
  // SAFETY: removing undefined values leaves a subset of the same fields.
  return Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}

export function mcpCrmTools(context: RepositoryContext, identity: SessionIdentity) {
  const crm = crmRepository(context);
  const contacts = contactApplicationRepository(context);
  const { addContactDetails } = mcpContactTools(context, identity);
  const stageNames = async () =>
    new Map((await crm.pipeline()).map((stage) => [stage.id, stage.name]));
  const read = async (input: { kind: "account" | "contact" | "deal"; entityId: string }) => {
    switch (input.kind) {
      case "account":
        return crm.getAccount(input.entityId);
      case "contact":
        return contacts.getContact(input.entityId);
      case "deal": {
        const found = await crm.getDeal(input.entityId);
        const stageName = (await stageNames()).get(found.deal.stageId) ?? null;
        return { ...found, deal: { ...found.deal, stageName } };
      }
    }
  };
  const fromMessageView = async (result: CrmFromMessageResult) => ({
    entityId: result.entityId,
    entityType: result.entityType,
    record: await read({ kind: result.entityType, entityId: result.entityId }),
  });
  return {
    fromMessageView,
    async createFromMessage(input: McpInput<"create_crm_from_message">) {
      const extras = input.kind === "contact" ? contactExtras.parse(input.fields) : {};
      const fields = Object.fromEntries(
        Object.entries(input.fields).filter(([field]) => !(field in contactExtras.shape)),
      );
      if (extras.phone) requireDialable(extras.phone, extras.phoneCountryCode);
      const result = await createCrmFromMessageInContext(
        context,
        identity,
        form(crmFromMessage, {
          ...input,
          fields: input.kind === "contact" ? fields : input.fields,
          organizationId: context.scope.organizationId,
        }),
      );
      if (input.kind === "contact") await addContactDetails(result.entityId, extras);
      return fromMessageView(result);
    },
    async activity(input: McpInput<"list_crm_activity">) {
      return crm.activity(input.entityId, { limit: input.limit, before: input.before });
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
      accountEntityId?: string | null;
      contactEntityIds?: string[];
    }) {
      await requireDealRelations(
        context,
        { accountEntityId: input.accountEntityId, contactEntityIds: input.contactEntityIds ?? [] },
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
        const [accounts, people, deals] = await Promise.all([
          crm.listAccounts(options),
          contacts.listContacts(options),
          dealsWithStage(options),
        ]);
        return {
          items: [
            ...accounts.map((row) => ({ kind: "account" as const, ...row })),
            ...people.map((row) => ({ kind: "contact" as const, ...row })),
            ...deals.map((row) => ({ kind: "deal" as const, ...row })),
          ],
          nextAfterEntityId: null,
        };
      }
      const list = (options: typeof input) => {
        switch (kind) {
          case "account":
            return crm.listAccounts(options);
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
    async get(input: McpInput<"get_crm_record">) {
      const record = await read(input);
      return { record, linked: await linkSummary(context, identity, input.entityId) };
    },
    async pipeline() {
      return { stages: await crm.pipeline() };
    },
    async createAccount(input: McpInput<"create_crm_account">) {
      return { record: await crm.createAccount(input) };
    },
    async updateAccount(input: McpInput<"update_crm_account">) {
      const { entityId, requestId: _request, ...changes } = input;
      const { account } = await crm.getAccount(entityId);
      const { name, website, domain, summary } = account;
      return {
        record: await crm.updateAccount(entityId, {
          name,
          website,
          domain,
          summary,
          ...supplied(changes),
        }),
      };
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
          accountEntityId: deal.accountEntityId,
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
    async setAffiliation(input: McpInput<"set_crm_affiliation">) {
      await crm.setAffiliation(input);
      return { record: await contacts.getContact(input.contactEntityId) };
    },
    async removeAffiliation(input: McpInput<"remove_crm_affiliation">) {
      await crm.removeAffiliation(input.contactEntityId, input.accountEntityId);
      return { record: await contacts.getContact(input.contactEntityId) };
    },
    followUps: (entityId: string) => crm.followUps(entityId),
    async archiveRecord(input: McpInput<"archive_crm_record">) {
      await read({ kind: input.kind, entityId: input.entityId });
      await crm.archive(input.entityId, input.archived);
      return { record: await read(input) };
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
