import type { RealtimeDomain, RealtimeEvent } from "@substrate/contracts/realtime";

import type { QueryFilters } from "@tanstack/react-query";

import { isPresencePreferencesKey, queryKeys } from "../keys";
import { recordTargets } from "../records/targets";
import { domainTargets, type QueryTarget } from "../targets";

export type Change = Extract<RealtimeEvent, { type: "change" }>;

export interface RealtimeQueryTarget extends QueryTarget {
  exceptHarness?: true;
}

/**
 * Batched changes share one delayed refresh. An access change rechecks private data at once.
 * An immediate change invalidates its filter at once, across workspaces.
 */
type ChangeLane =
  | { kind: "batched" }
  | { kind: "access" }
  | { kind: "immediate"; filter: QueryFilters };

export interface DomainPolicy {
  targets: (event: Change, userId: string) => RealtimeQueryTarget[];
  /** Whether the change can alter what needs the user's attention. */
  attention: (event: Change) => boolean;
  /** Whether route loaders read what the change touches. */
  route: boolean;
  lane: (event: Change) => ChangeLane;
}

const batched = (): ChangeLane => ({ kind: "batched" });
const quiet = () => false;
const notActivity = (event: Change) => event.scope !== "activity";

function inOrganization(domain: Parameters<typeof domainTargets>[0]) {
  return (event: Change) =>
    event.organizationId
      ? domainTargets(domain, event.organizationId, event.conversationId, event.scope, event)
      : [];
}

const domainPolicy = {
  session: {
    targets: () => [{ queryKey: queryKeys.session }],
    attention: notActivity,
    route: true,
    lane: batched,
  },
  profile: {
    targets: ({ organizationId }) => [
      { queryKey: queryKeys.session },
      ...(organizationId
        ? [
            { queryKey: queryKeys.messaging(organizationId) },
            { queryKey: queryKeys.context(organizationId) },
            { queryKey: queryKeys.tasks(organizationId) },
          ]
        : []),
    ],
    attention: notActivity,
    route: true,
    lane: batched,
  },
  agents: {
    targets: (_, userId) => [{ queryKey: queryKeys.agents(userId) }],
    attention: notActivity,
    route: false,
    lane: batched,
  },
  "notification-preferences": {
    targets: (_, userId) => [{ queryKey: queryKeys.notificationPreferences(userId) }],
    // The account time zone decides what is due today, and muting decides what is for you.
    attention: notActivity,
    route: false,
    lane: batched,
  },
  "presence-preferences": {
    targets: ({ organizationId }) =>
      organizationId ? [{ queryKey: queryKeys.presencePreferences(organizationId) }] : [],
    attention: quiet,
    route: false,
    // A private global availability change reaches the preferences of every workspace.
    lane: ({ organizationId }) =>
      organizationId === null
        ? {
            kind: "immediate",
            filter: { predicate: (query) => isPresencePreferencesKey(query.queryKey) },
          }
        : batched(),
  },
  "agent-work": {
    targets: ({ organizationId, scope }, userId) =>
      scope === "activity" && organizationId
        ? queryKeys.agentWorkActivityViews(userId, organizationId).map((queryKey) => ({ queryKey }))
        : [{ queryKey: queryKeys.agentWork(userId, organizationId ?? undefined) }],
    attention: notActivity,
    route: false,
    lane: batched,
  },
  organization: {
    targets: ({ organizationId }) => [
      { queryKey: queryKeys.organizations },
      { queryKey: queryKeys.userInvitations },
      ...(organizationId
        ? [
            { queryKey: queryKeys.organizationDetail(organizationId) },
            { queryKey: queryKeys.organizationApps(organizationId) },
            { queryKey: queryKeys.invitations(organizationId) },
          ]
        : []),
    ],
    attention: notActivity,
    route: true,
    lane: batched,
  },
  access: {
    targets: ({ organizationId }) => [
      { queryKey: queryKeys.sharingInvitations },
      { queryKey: queryKeys.organizations },
      { queryKey: queryKeys.userInvitations },
      ...(organizationId ? [{ queryKey: queryKeys.organization(organizationId) }] : []),
    ],
    attention: notActivity,
    route: true,
    lane: ({ organizationId }) => (organizationId === null ? batched() : { kind: "access" }),
  },
  interfaces: {
    targets: ({ organizationId }) =>
      organizationId ? [{ queryKey: queryKeys.interfaces(organizationId) }] : [],
    attention: notActivity,
    route: false,
    lane: batched,
  },
  messaging: {
    targets: inOrganization("messaging"),
    attention: (event) => notActivity(event) && event.scope !== "reactions",
    route: false,
    lane: batched,
  },
  meetings: {
    targets: ({ organizationId, conversationId }) =>
      organizationId
        ? [
            {
              queryKey: conversationId
                ? queryKeys.meeting(organizationId, conversationId)
                : queryKeys.meetingRings(organizationId),
            },
          ]
        : [],
    attention: quiet,
    route: false,
    lane: batched,
  },
  tasks: { targets: inOrganization("tasks"), attention: notActivity, route: false, lane: batched },
  context: {
    targets: inOrganization("context"),
    attention: notActivity,
    route: false,
    lane: batched,
  },
  notifications: {
    targets: inOrganization("notifications"),
    attention: notActivity,
    route: false,
    lane: batched,
  },
  records: {
    targets: ({ organizationId, entityType, entityId, location, aspects }) =>
      organizationId && entityType && entityId && aspects
        ? recordTargets(organizationId, {
            entityType,
            entityId,
            location: location ?? null,
            aspects,
          })
        : [],
    // A deal's owner, expected close and outcome decide whether it is overdue for its owner.
    attention: (event) => event.entityType === "deal",
    route: false,
    lane: batched,
  },
} satisfies Record<RealtimeDomain, DomainPolicy>;

export function changePolicy(event: Change): DomainPolicy {
  return domainPolicy[event.domain];
}
