import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { effectsFor } from "../../core/effects";
import type { DatabaseExecutor } from "../../core/executor";
import type { SessionIdentity } from "../../core/session/identity";
import type { AgentOwner } from "./queue/sessions";

type AgentWorkHintScope = Extract<RealtimeHint, { domain: "agent-work" }>["scope"];

export function hintAgentWork(
  db: DatabaseExecutor,
  target: AgentOwner | Pick<SessionIdentity, "userId" | "organizationId">,
  scope?: AgentWorkHintScope,
) {
  const userId = "ownerUserId" in target ? target.ownerUserId : target.userId;
  effectsFor(db).hint({
    audience: realtimeKeys.user(userId),
    domain: "agent-work",
    ...(scope !== undefined && { scope }),
    workOrganizationId: target.organizationId,
  });
}
