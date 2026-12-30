import { billingAccess } from "@substrate/contracts/billing";
import type {
  OperatorBillingAction,
  OperatorIdentity,
  OperatorOrganizationDetail,
} from "@substrate/contracts/operator";
import {
  billedSeats,
  ensureOrganizationBilling,
  findOrganization,
  readOrganizationBilling,
  readOperatorSession,
  type Database,
  changeOperatorBilling,
  readOperatorBillingAudit,
  operatorOrganizations,
} from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../shared/committed";
import type { IdentityScope } from "../../shared/scope/types";
import { securityEvent } from "../../shared/security/events";
import { ServiceError, serviceResult } from "../../shared/service-result";
import type { OrganizationPurgeService } from "../organizations/purge-service";
import { createFlagAdmin } from "./feature-flags";
import { createOperatorManagement } from "./management";

export function createOperatorService(deps: {
  db: Database;
  publish: CommittedPublisher;
  organizationPurge: Pick<OrganizationPurgeService, "purge">;
}) {
  async function authorize(
    scope: IdentityScope,
    requireMfa = true,
    fresh = false,
  ): Promise<OperatorIdentity> {
    const row = await readOperatorSession(deps.db, scope.session.session.token);
    if (!row) throw new ServiceError("FORBIDDEN", "Operator access is required.");
    const verifiedUser = row.userId === scope.userId && row.emailVerified;
    if (!verifiedUser || row.banned || row.role !== "operator")
      throw new ServiceError("FORBIDDEN", "Operator access is required.");
    const mfaVerified = Boolean(row.twoFactorEnabled && row.mfaVerifiedAt);
    if (requireMfa && !mfaVerified)
      throw new ServiceError("FORBIDDEN", "Verify a second factor to continue.");
    if (fresh && (!row.mfaVerifiedAt || Date.now() - row.mfaVerifiedAt.getTime() > 10 * 60_000))
      throw new ServiceError(
        "FORBIDDEN",
        "Sign out and verify a second factor again before this action.",
      );
    return {
      user: { id: row.userId, name: row.name, email: row.email },
      role: "operator",
      twoFactorEnabled: Boolean(row.twoFactorEnabled),
      mfaVerified,
    };
  }
  async function detail(organizationId: string): Promise<OperatorOrganizationDetail> {
    const organization = await findOrganization(deps.db, organizationId);
    if (!organization || organization.id !== organizationId)
      throw new ServiceError("NOT_FOUND", "Workspace not found.");
    let row = await readOrganizationBilling(deps.db, organizationId);
    if (!row) {
      await ensureOrganizationBilling(deps.db, organizationId);
      row = await readOrganizationBilling(deps.db, organizationId);
    }
    if (!row) throw new ServiceError("NOT_FOUND", "Workspace not found.");
    const access = billingAccess(row, new Date());
    const iso = (value: Date | null) => value?.toISOString() ?? null;
    return {
      organization,
      billing: {
        complimentary: row.complimentary,
        state: access.state,
        trialEndsAt: iso(access.trialEndsAt),
        complimentaryUntil: iso(access.complimentaryUntil),
        complimentaryNote: row.complimentaryNote,
        lockedAt: iso(access.lockedAt),
        deletionDueAt: iso(access.deletionDueAt),
        subscriptionStatus: row.subscriptionStatus,
        currentPeriodEnd: iso(row.currentPeriodEnd),
        everPaid: row.everPaid,
        seats: await billedSeats(deps.db, organizationId),
      },
      history: (await readOperatorBillingAudit(deps.db, organizationId)).map((row) => ({
        id: row.id,
        operatorEmail: row.operatorEmail,
        action: row.action,
        reason: row.reason,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }
  return {
    flags: createFlagAdmin(deps, authorize),
    management: createOperatorManagement(deps, (scope, fresh) => authorize(scope, true, fresh)),
    me: (scope: IdentityScope) => serviceResult(() => authorize(scope, false)),
    lookup: (scope: IdentityScope, query: string, offset = 0) =>
      serviceResult(async () => {
        await authorize(scope);
        return operatorOrganizations(deps.db, query, offset);
      }),
    detail: (scope: IdentityScope, organizationId: string) =>
      serviceResult(async () => {
        await authorize(scope);
        return detail(organizationId);
      }),
    change: (
      scope: IdentityScope,
      organizationId: string,
      input: {
        expectedUserId: string;
        action: OperatorBillingAction;
        note: string;
        until: string | null;
      },
    ) =>
      serviceResult(async () => {
        if (input.expectedUserId !== scope.userId)
          throw new ServiceError("FORBIDDEN", "The signed-in account changed.");
        const operator = await authorize(scope);
        const until = input.until ? new Date(input.until) : null;
        if (until && until.getTime() <= Date.now())
          throw new ServiceError(
            "INVALID_INPUT",
            "The complimentary expiry must be in the future.",
          );
        const organization = await findOrganization(deps.db, organizationId);
        if (!organization || organization.id !== organizationId)
          throw new ServiceError("NOT_FOUND", "Workspace not found.");
        const committed = await changeOperatorBilling(deps.db, {
          organizationId,
          operatorUserId: operator.user.id,
          operatorEmail: operator.user.email,
          action: input.action,
          reason: input.note,
          until,
        });
        securityEvent({
          event: "operator.action",
          outcome: "success",
          operation: `billing.${input.action}`,
          userId: operator.user.id,
          organizationId,
        });
        await deps.publish(committed);
        return detail(organizationId);
      }),
  };
}
export type OperatorService = ReturnType<typeof createOperatorService>;
