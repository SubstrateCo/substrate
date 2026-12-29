import { hashKey } from "@tanstack/react-query";

import type { RealtimeQueryTarget } from "../domain-policy";

export interface BatchedChanges {
  targets: RealtimeQueryTarget[];
  route: boolean;
  /** The logical time of the latest change. Reads started after it already show the changes. */
  since: number | undefined;
}

function targetKey(target: RealtimeQueryTarget) {
  const { recordIds } = target;
  if (!recordIds) return hashKey([target]);
  return hashKey([{ ...target, recordIds: Array.from(recordIds, String).sort() }]);
}

export function createChangeBatch() {
  const targets = new Map<string, RealtimeQueryTarget>();
  let route = false;
  let since: number | undefined;
  return {
    get size() {
      return targets.size;
    },
    get hasPending() {
      return targets.size > 0 || route;
    },
    add(added: RealtimeQueryTarget[], at: number, revalidatesRoute = false) {
      for (const target of added) targets.set(targetKey(target), target);
      since = Math.max(since ?? 0, at);
      route ||= revalidatesRoute;
    },
    take(): BatchedChanges {
      const taken = { targets: [...targets.values()], route, since };
      targets.clear();
      route = false;
      since = undefined;
      return taken;
    },
  };
}
