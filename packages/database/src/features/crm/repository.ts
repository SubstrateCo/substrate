import { RepositoryContext } from "../../core/repository-context";
import { crmExportAccess } from "./access/export-access";
import { assignOwner } from "./access/ownership";
import { crmSharing } from "./access/sharing";
import { timeline } from "./activity/timeline";
import { crmDealsRepository } from "./deals/deals";
import { archiveDeal } from "./deals/lifecycle";
import { ownedDeals } from "./deals/owned";
import { createFollowUp, followUps } from "./follow-ups";
import { report, reportDeals } from "./reporting/reports";
import { crmManagementRepository } from "./settings/management";
import { crmPipelineRepository } from "./settings/pipeline";
import { settingsRepository } from "./settings/settings";

export function crmRepository(context: RepositoryContext) {
  return {
    ...crmDealsRepository(context),
    ...crmPipelineRepository(context),
    ...crmManagementRepository(context),
    ...crmExportAccess(context),
    assignOwner: (id: string, input: Parameters<typeof assignOwner>[2]) =>
      assignOwner(context, id, input),
    ...crmSharing(context),
    timeline: (id: string, options?: Parameters<typeof timeline>[2]) =>
      timeline(context, id, options),
    ...settingsRepository(context),
    createFollowUp: (input: Parameters<typeof createFollowUp>[1]) => createFollowUp(context, input),
    followUps: (id: string) => followUps(context, id),
    ownedDeals: () => ownedDeals(context),
    report: (from: Date, to: Date, options?: Parameters<typeof report>[3]) =>
      report(context, from, to, options),
    reportDeals: (input: Parameters<typeof reportDeals>[1]) => reportDeals(context, input),
    async archive(id: string, archived: boolean) {
      return context.transaction(async (ctx) => {
        const access = await ctx.requireAccess(id, "edit", { type: "deal" });
        await archiveDeal(ctx, access.entity, archived);
      });
    },
  };
}
