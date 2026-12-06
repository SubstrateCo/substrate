import type { CrmWrite } from "@substrate/contracts/crm/input";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import { exportCrm } from "./export";

type List = Parameters<WorkspaceScope["repositories"]["crm"]["listDeals"]>[0];
export function createCrmService(deps: { publish: CommittedPublisher }) {
  return {
    people: (scope: WorkspaceScope) => serviceResult(() => scope.repositories.crm.people()),
    grants: (scope: WorkspaceScope, entityId: string) =>
      serviceResult(() => scope.repositories.crm.grants(entityId)),
    export: exportCrm,
    timeline: (
      scope: WorkspaceScope,
      id: string,
      input: Parameters<WorkspaceScope["repositories"]["crm"]["timeline"]>[1],
    ) => serviceResult(() => scope.repositories.crm.timeline(id, input)),
    settings: (scope: WorkspaceScope) => serviceResult(() => scope.repositories.crm.settings()),
    listDeals: (scope: WorkspaceScope, input: List) =>
      serviceResult(() => scope.repositories.crm.dealListPage(input)),
    boardDeals: (scope: WorkspaceScope, input: { search?: string }) =>
      serviceResult(() => scope.repositories.crm.boardDeals(input)),
    getDeal: (scope: WorkspaceScope, id: string) =>
      serviceResult(() => scope.repositories.crm.getDeal(id)),
    pipeline: (scope: WorkspaceScope) =>
      serviceResult(async () => {
        const stages = await scope.repositories.crm.pipeline();
        if (stages.length) return stages;
        return deps.publish(await scope.repositories.crm.ensurePipeline());
      }),
    followUps: (scope: WorkspaceScope, id: string) =>
      serviceResult(() => scope.repositories.crm.followUps(id)),
    ownedDeals: (scope: WorkspaceScope) => serviceResult(() => scope.repositories.crm.ownedDeals()),
    report: (
      scope: WorkspaceScope,
      from: string,
      to: string,
      options?: Parameters<WorkspaceScope["repositories"]["crm"]["report"]>[2],
    ) => serviceResult(() => scope.repositories.crm.report(new Date(from), new Date(to), options)),
    reportDeals: (
      scope: WorkspaceScope,
      input: Parameters<WorkspaceScope["repositories"]["crm"]["reportDeals"]>[0],
    ) => serviceResult(() => scope.repositories.crm.reportDeals(input)),
    mutate(scope: WorkspaceScope, input: CrmWrite) {
      return serviceResult(async () =>
        deps.publish(
          await scope.repositories.transaction(async (repos) => {
            switch (input.action) {
              case "assignOwner":
                return repos.crm.assignOwner(input.entityId, input);
              case "updateSettings":
                return repos.crm.updateSettings(input);
              case "createDeal":
                return repos.crm.createDeal(input);
              case "updateDeal":
                return repos.crm.updateDeal(input.entityId, input.expectedVersion, input);
              case "transitionDeal":
                return repos.crm.transitionDeal(input.entityId, input);
              case "archive":
                await repos.crm.archive(input.entityId, input.archived);
                return { entityId: input.entityId };
              case "createFollowUp":
                return repos.crm.createFollowUp(input);
              case "share":
                return repos.crm.share(input.entityId, input.actorEntityId, input.level);
              case "revoke":
                return repos.crm.revoke(input.entityId, input.actorEntityId);
              case "configureStages":
                return repos.crm.configureStages(input.stages);
            }
          }),
        ),
      );
    },
  };
}
export type CrmService = ReturnType<typeof createCrmService>;
