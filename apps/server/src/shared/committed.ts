import type { RealtimeHint } from "@substrate/contracts/realtime";
import type { Committed } from "@substrate/database";

import type { Analytics } from "../integrations/posthog/analytics";
import { securityEvent } from "./security/events";
import { serviceResult } from "./service-result";

export function createCommittedPublisher(dependencies: {
  publish: (hints: RealtimeHint[], stored?: Committed<unknown>["outbox"]) => Promise<void>;
  sharingMail: { trigger: () => void };
  wakes?: { trigger: () => void };
  push: { trigger: () => void; queueAgentWork: (userIds: string[]) => void };
  routines: { wake: () => void };
  threadDecisions?: { wake: () => void };
  analytics: Pick<Analytics, "track">;
}) {
  return async <T>(committed: Committed<T>): Promise<T> => {
    for (const audit of committed.schemaAudits ?? [])
      securityEvent({
        event: "schema.field_availability",
        outcome: "success",
        operation: audit.action,
        actorEntityId: audit.actorEntityId,
        organizationId: audit.organizationId,
        objectKey: audit.objectKey,
        revision: audit.revision,
      });
    if (committed.analytics) dependencies.analytics.track(committed.analytics);
    await dependencies.publish(committed.hints, committed.outbox);
    if (committed.mail?.includes("sharing")) dependencies.sharingMail.trigger();
    if (committed.wakes) dependencies.wakes?.trigger();
    if (committed.push) dependencies.push.trigger();
    if (committed.routines) dependencies.routines.wake();
    if (committed.attentionDue) dependencies.threadDecisions?.wake();
    // Turn progress never changes what needs the owner, so activity hints queue nothing.
    const owners = new Set(
      committed.hints.flatMap((hint) =>
        hint.domain === "agent-work" && hint.scope !== "activity" && hint.audience[0] === "user"
          ? [hint.audience[1]]
          : [],
      ),
    );
    if (owners.size) dependencies.push.queueAgentWork([...owners]);
    return committed.result;
  };
}

export type CommittedPublisher = ReturnType<typeof createCommittedPublisher>;

export function committedMutation(publish: CommittedPublisher) {
  return <T>(work: () => Promise<Committed<T>>) => serviceResult(async () => publish(await work()));
}
