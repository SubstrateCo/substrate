import type { RealtimeHint } from "@substrate/contracts/realtime";
import type { Committed } from "@substrate/database";

export function createCommittedPublisher(dependencies: {
  publish: (hints: RealtimeHint[], stored?: Committed<unknown>["outbox"]) => Promise<void>;
  sharingMail: { trigger: () => void };
  push?: { trigger: () => void };
}) {
  return async <T>(committed: Committed<T>): Promise<T> => {
    await dependencies.publish(committed.hints, committed.outbox);
    if (committed.mail?.includes("sharing")) dependencies.sharingMail.trigger();
    if (committed.push) dependencies.push?.trigger();
    return committed.result;
  };
}

export type CommittedPublisher = ReturnType<typeof createCommittedPublisher>;
