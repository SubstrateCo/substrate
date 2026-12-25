import type { FlagWrite } from "@substrate/contracts/feature-flags";
import type { OperatorIdentity } from "@substrate/contracts/operator";
import {
  changeFlag,
  flagDetail,
  flagMembers,
  listFlags,
  organizationFlagValues,
  type Database,
} from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../shared/committed";
import type { IdentityScope } from "../../shared/scope/types";
import { securityEvent } from "../../shared/security/events";
import { ServiceError, serviceResult } from "../../shared/service-result";

export function createFlagAdmin(
  { db, publish }: { db: Database; publish: CommittedPublisher },
  authorize: (scope: IdentityScope) => Promise<OperatorIdentity>,
) {
  const run = <A>(scope: IdentityScope, work: (operator: OperatorIdentity) => Promise<A>) =>
    serviceResult(async () => work(await authorize(scope)));
  return {
    list: (scope: IdentityScope) => run(scope, () => listFlags(db)),
    detail: (scope: IdentityScope, key: string) => run(scope, () => flagDetail(db, key)),
    organization: (scope: IdentityScope, id: string) =>
      run(scope, async () => ({
        values: await organizationFlagValues(db, id),
        members: await flagMembers(db, id),
      })),
    write: (scope: IdentityScope, key: string, input: FlagWrite) =>
      run(scope, async (operator) => {
        if (operator.user.id !== input.expectedUserId)
          throw new ServiceError("FORBIDDEN", "The signed-in account changed.");
        const committed = await changeFlag(db, key, input, operator.user);
        securityEvent({
          event: "operator.action",
          outcome: "success",
          operation: `feature_flag.${input.change.action}`,
          userId: operator.user.id,
          organizationId: input.change.action === "override" ? input.change.organizationId : null,
          targetUserId:
            input.change.action === "override" ? (input.change.userId ?? undefined) : undefined,
        });
        return publish(committed);
      }),
  };
}
