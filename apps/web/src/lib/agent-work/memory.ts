import {
  memoryLimits,
  memoryScopeKey,
  type MemoryEntry,
  type MemoryScope,
  type SubscriptionView,
} from "@substrate/contracts/agent-work";

import { subscriptionTarget, subscriptionTargetText } from "./subscriptions/subscriptions";

export function groupMemories(
  entries: readonly MemoryEntry[],
  subscriptions: readonly SubscriptionView[],
  routines: readonly { id: string; name: string }[],
) {
  let subscriptionsById: Map<string, SubscriptionView> | undefined;
  let routinesById: Map<string, string> | undefined;
  const groups = [...Map.groupBy(entries, (entry) => memoryScopeKey(entry.scope))].map(
    ([key, entries]) => {
      const scope = entries[0]!.scope;
      let title: string;
      switch (scope.kind) {
        case "profile":
          title = "Profile";
          break;
        case "notes":
          title = "Notes";
          break;
        case "subscription": {
          subscriptionsById ??= new Map(subscriptions.map((item) => [item.id, item]));
          const subscription = subscriptionsById.get(scope.id);
          title = subscription
            ? `Subscription: ${subscriptionTargetText(subscriptionTarget(subscription))}`
            : "Subscription";
          break;
        }
        case "routine": {
          routinesById ??= new Map(routines.map((item) => [item.id, item.name]));
          const name = routinesById.get(scope.id);
          title = name ? `Routine: ${name}` : "Routine";
          break;
        }
      }
      return { key, kind: scope.kind, title, entries };
    },
  );
  const order: Record<MemoryScope["kind"], number> = {
    profile: 0,
    notes: 1,
    subscription: 2,
    routine: 3,
  };
  return groups.sort((a, b) => order[a.kind] - order[b.kind]);
}

export function memoryTextLimit(scope: MemoryScope) {
  return scope.kind === "profile" || scope.kind === "notes"
    ? memoryLimits.shortEntryChars
    : memoryLimits.scopedEntryChars;
}

export function memoryEditError(entry: MemoryEntry, text: string, entries: readonly MemoryEntry[]) {
  const value = text.trim();
  if (!value) return "Enter a memory.";
  const limit = memoryTextLimit(entry.scope);
  if (value.length > limit) return `Use ${limit.toLocaleString("en-US")} characters or fewer.`;
  if (entry.scope.kind === "notes") return undefined;
  const cap = entry.scope.kind === "profile" ? memoryLimits.profileChars : memoryLimits.scopedChars;
  const used = entries
    .filter(
      (item) => item.id !== entry.id && memoryScopeKey(item.scope) === memoryScopeKey(entry.scope),
    )
    .reduce((total, item) => total + item.text.length, 0);
  if (used + value.length > cap)
    return `This group can hold ${cap.toLocaleString("en-US")} characters. Shorten or delete other entries first.`;
  return undefined;
}
