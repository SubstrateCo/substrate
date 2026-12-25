import type {
  OperatorIdentity,
  operatorUsersInput,
  operatorDestructiveInput,
} from "@substrate/contracts/operator";
import {
  banOperatorUser,
  operatorBanImpact,
  operatorOrganizationImpact,
  operatorUsers,
  type Database,
} from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../shared/committed";
import type { IdentityScope } from "../../shared/scope/types";
import { securityEvent } from "../../shared/security/events";
import { ServiceError, serviceResult } from "../../shared/service-result";
import type { OrganizationPurgeService } from "../organizations/purge-service";
import type { z } from "zod";

type Input = z.output<typeof operatorDestructiveInput>;

export function createOperatorManagement(
  deps: {
    db: Database;
    publish: CommittedPublisher;
    organizationPurge: Pick<OrganizationPurgeService, "purge">;
  },
  authorize: (scope: IdentityScope, fresh?: boolean) => Promise<OperatorIdentity>,
) {
  async function confirm(scope: IdentityScope, input: Input) {
    if (input.expectedUserId !== scope.userId)
      throw new ServiceError("FORBIDDEN", "The signed-in account changed.");
    return authorize(scope, true);
  }
  async function organizationImpact(organizationId: string) {
    const impact = await operatorOrganizationImpact(deps.db, organizationId);
    if (!impact) throw new ServiceError("NOT_FOUND", "Organization not found.");
    return impact;
  }
  return {
    users: (scope: IdentityScope, { query, offset, status }: z.output<typeof operatorUsersInput>) =>
      serviceResult(async () => {
        await authorize(scope);
        return operatorUsers(deps.db, query, offset, status);
      }),
    banImpact: (scope: IdentityScope, userId: string) =>
      serviceResult(async () => {
        await authorize(scope);
        const impact = await operatorBanImpact(deps.db, userId);
        if (!impact) throw new ServiceError("NOT_FOUND", "User not found.");
        if (userId === scope.userId) impact.blockers.unshift("You cannot ban yourself.");
        return impact;
      }),
    ban: (scope: IdentityScope, userId: string, input: Input) =>
      serviceResult(async () => {
        const operator = await confirm(scope, input);
        const committed = await banOperatorUser(deps.db, {
          ...input,
          userId,
          operatorUserId: operator.user.id,
        });
        securityEvent({
          event: "operator.action",
          outcome: "success",
          operation: "user.ban",
          userId: operator.user.id,
          targetUserId: userId,
          reason: input.reason,
        });
        await deps.publish(committed);
        return null;
      }),
    deletionImpact: (scope: IdentityScope, organizationId: string) =>
      serviceResult(async () => {
        await authorize(scope);
        return organizationImpact(organizationId);
      }),
    deleteOrganization: (scope: IdentityScope, organizationId: string, input: Input) =>
      serviceResult(async () => {
        const operator = await confirm(scope, input);
        const impact = await organizationImpact(organizationId);
        if (input.confirmation !== impact.slug)
          throw new ServiceError(
            "INVALID_INPUT",
            "The organization slug confirmation does not match.",
          );
        const audit = {
          event: "operator.action",
          operation: "organization.delete",
          userId: operator.user.id,
          organizationId,
        } as const;
        securityEvent({ ...audit, outcome: "accepted", reason: input.reason });
        try {
          const result = await deps.organizationPurge.purge(organizationId);
          securityEvent({ ...audit, outcome: "success" });
          return result;
        } catch (error) {
          securityEvent({ ...audit, outcome: "error" });
          throw error;
        }
      }),
  };
}
