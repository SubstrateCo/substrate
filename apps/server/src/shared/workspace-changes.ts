import type { RealtimeHint } from "@substrate/contracts/realtime";

const domains = new Set<RealtimeHint["domain"]>(["access", "organization", "session", "profile"]);
/** Domains whose hints change a person only when they name that person. */
const personal = new Set<RealtimeHint["domain"]>(["access", "profile"]);

type Hint = Pick<RealtimeHint, "domain"> & Partial<Pick<RealtimeHint, "audience" | "scope">>;

/**
 * Whether a hint can change a person's session or workspace: their sign-in, membership, role or
 * name, or the organization itself. A membership or role change always sends its person an access
 * hint, and a name change a profile hint, so an access or profile hint to anyone else (a
 * workspace, an actor, a record, a conversation) names a grant, a share or someone's label, which
 * changes neither. An invitation changes nobody's membership until it is accepted, which sends
 * access hints.
 */
export function changesIdentity(hint: Hint) {
  if (!domains.has(hint.domain) || hint.scope === "invitations") return false;
  return !personal.has(hint.domain) || !hint.audience || hint.audience[0] === "user";
}

export function changesWorkspace(
  hints: Hint[],
  forget?: (filter?: { userId?: string; organizationId?: string }) => void,
) {
  let changed = false;
  for (const hint of hints) {
    // The cached workspace says whether its person owns an external assistant, which decides
    // whether owner views read assistant requests. Every change to a person's assistants sends
    // them an agents hint, so it forgets their cached workspaces; the next request reads them
    // again. Agents hints come from settings changes, not from work, so this stays rare.
    if (hint.domain === "agents" && hint.audience?.[0] === "user") {
      forget?.({ userId: hint.audience[1] });
      continue;
    }
    if (!changesIdentity(hint)) continue;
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
