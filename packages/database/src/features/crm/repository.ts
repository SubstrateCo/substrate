import { RepositoryContext } from "../../core/repository-context";
import { listRecordActivity } from "../activity/record-activity";
import { assignOwner } from "./access/ownership";
import { crmSharing } from "./access/sharing";
import { crmAccountsRepository } from "./accounts";
import { timeline } from "./activity/timeline";
import { crmAffiliationsRepository } from "./affiliations";
import { crmDealsRepository } from "./deals/deals";
import { crmExportAccess } from "./export-access";
import { createFollowUp, followUps } from "./follow-ups";
import { archiveCrmRecord } from "./lifecycle";
import { crmManagementRepository } from "./management";
import { crmPipelineRepository } from "./pipeline";
import { crmRecordLinks } from "./record-links";
import { report, reportDeals } from "./reporting/reports";
import { settingsRepository } from "./settings";

export function crmRepository(context: RepositoryContext) {
  return {
    ...crmAccountsRepository(context),
    ...crmAffiliationsRepository(context),
    ...crmDealsRepository(context),
    ...crmPipelineRepository(context),
    ...crmManagementRepository(context),
    ...crmRecordLinks(context),
    ...crmExportAccess(context),
    activity: (id: string, options?: Parameters<typeof listRecordActivity>[2]) =>
      listRecordActivity(context, id, options),
    assignOwner: (id: string, input: Parameters<typeof assignOwner>[2]) =>
      assignOwner(context, id, input),
    ...crmSharing(context),
    timeline: (id: string, options?: Parameters<typeof timeline>[2]) =>
      timeline(context, id, options),
    ...settingsRepository(context),
    createFollowUp: (input: Parameters<typeof createFollowUp>[1]) => createFollowUp(context, input),
    followUps: (id: string) => followUps(context, id),
    report: (from: Date, to: Date, options?: Parameters<typeof report>[3]) =>
      report(context, from, to, options),
    reportDeals: (input: Parameters<typeof reportDeals>[1]) => reportDeals(context, input),
    async archive(id: string, archived: boolean) {
      return context.transaction(async (ctx) => {
        const access = await ctx.requireAccess(id, "edit");
        await archiveCrmRecord(ctx, access.entity, archived);
      });
    },
  };
}
