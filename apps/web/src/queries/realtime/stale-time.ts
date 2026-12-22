import type { Query, QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { realtimeHealth, type RealtimeHealthStore } from "./health";

const defaultStaleTime = 30_000;

/** Context reads that record, task and messaging hints name; labels and scoped pickers are left out. */
const hintedContext: ReadonlySet<unknown> = new Set([
  "notifications",
  "related",
  "activity",
  "discussion",
  "message-pages",
  "target",
  "search-pages",
  "contact-interactions",
]);

/**
 * Whether realtime hints for the workspace refresh every change to this query, as the domain
 * policy maps them. Families without a hint, or with doubtful coverage, are left out: agent work
 * and attention, which derive state on read; meetings, presence, link metadata, calendars (state
 * that follows the clock, and provider syncs), CRM timelines (interaction writes hint contacts, not
 * the deals and companies that list them), scoped search and record labels; user, harness and desktop
 * keys.
 */
function hintCovered(queryKey: QueryKey, organizationId: string) {
  const organization = queryKeys.organization(organizationId);
  if (queryKey[0] !== organization[0] || queryKey[1] !== organization[1]) return false;
  const [, , family, part, detail] = queryKey;
  switch (family) {
    case "messaging":
      if (part === "conversations")
        return (
          queryKey.length === 4 ||
          detail === "selected" ||
          detail === "sidebar-sections" ||
          detail === "members"
        );
      return (
        part === "unread" ||
        part === "messages" ||
        part === "links" ||
        part === "thread-following" ||
        part === "reactions"
      );
    case "context":
      return hintedContext.has(part);
    case "feature-flags":
    case "attachments":
    case "tasks":
    case "detail":
    case "apps":
    case "invitations":
    case "interfaces":
    case "tables":
    case "contacts":
    case "file-library":
      return true;
    case "crm":
    case "contact-records":
      return part !== "timeline";
    default:
      return false;
  }
}

/** Pages of message history and message excerpts: they grow with use, so they leave memory soon. */
function historyPages(queryKey: QueryKey) {
  const [, , family, part] = queryKey;
  if (family === "messaging") return part === "messages" || part === "links";
  return (
    family === "context" &&
    (part === "message-pages" ||
      part === "discussion" ||
      part === "target" ||
      part === "search-pages")
  );
}

/** How long a bounded, hint-covered view stays in memory unobserved (D22). */
const boundedGcTime = 30 * 60_000;

/**
 * The time an unobserved query stays cached, or `undefined` for TanStack's 5 minutes. Hints keep
 * bounded views (lists, details, settings) current while they are cached, so a return within 30
 * minutes needs no read. History pages and message excerpts keep 5 minutes.
 */
export function realtimeGcTime(queryKey: QueryKey) {
  const covered = hintCovered(queryKey, String(queryKey[1]));
  return covered && !historyPages(queryKey) ? boundedGcTime : undefined;
}

/**
 * The default stale time: queries that hints keep current stay fresh while realtime is live for
 * their workspace. Hints and resyncs still invalidate them, and they age normally once realtime
 * is not live.
 */
export function createRealtimeStaleTime(health: RealtimeHealthStore) {
  return (query: Pick<Query, "queryKey">) => {
    const organizationId = health.liveOrganization();
    return organizationId && hintCovered(query.queryKey, organizationId)
      ? Infinity
      : defaultStaleTime;
  };
}

export const realtimeStaleTime = createRealtimeStaleTime(realtimeHealth);
