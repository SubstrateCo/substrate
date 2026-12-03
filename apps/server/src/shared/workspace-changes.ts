import type { RealtimeHint } from "@substrate/contracts/realtime";

const domains = new Set<RealtimeHint["domain"]>(["access", "organization", "session", "profile"]);

export function changesWorkspace(
  hints: (Pick<RealtimeHint, "domain"> & Partial<Pick<RealtimeHint, "audience">>)[],
  forget?: (filter?: { userId?: string; organizationId?: string }) => void,
) {
  let changed = false;
  for (const hint of hints) {
    if (!domains.has(hint.domain)) continue;
    changed = true;
    const audience = hint.audience;
    if (!audience || audience[0] === "conversation") {
      forget?.();
      return true;
    }
    forget?.(audience[0] === "user" ? { userId: audience[1] } : { organizationId: audience[1] });
  }
  return changed;
}
