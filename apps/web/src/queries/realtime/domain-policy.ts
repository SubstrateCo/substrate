import type { RealtimeDomain, RealtimeEvent } from "@substrate/contracts/realtime";

import type { QueryFilters } from "@tanstack/react-query";

import { isPresencePreferencesKey, queryKeys } from "../keys";
import { fieldAvailabilityTargets } from "../objects/targets";
import { recordTargets } from "../records/targets";
import { tablePeopleKey } from "../tables/options";
import { domainTargets, searchTargets, tableLookupTargets, type QueryTarget } from "../targets";
import { platformOrigin } from "@/api/device/runtime";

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
  skipsRoute?: (event: Change) => boolean;
  lane: (event: Change, userId: string) => ChangeLane;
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

/**
 * Every read that shows a person's name or picture, or orders by it: a rename or a new picture
 * refreshes them. Other families carry actor ids and take names from these people reads.
 */
export function profileTargets(organizationId: string): RealtimeQueryTarget[] {
  return [
    { queryKey: queryKeys.inboxZero(organizationId) },
    { queryKey: queryKeys.messaging(organizationId) },
    { queryKey: queryKeys.context(organizationId) },
    { queryKey: queryKeys.tasks(organizationId) },
    { queryKey: queryKeys.organizationPeople(organizationId) },
    { queryKey: tablePeopleKey(organizationId) },
    { queryKey: [...queryKeys.tables(organizationId), "rows"] },
    { queryKey: queryKeys.fileLibraryAccess(organizationId) },
    { queryKey: queryKeys.meetings(organizationId) },
  ];
}

/** An organization's name, logo, apps or existence changed. */
function organizationTargets(organizationId: string | null): RealtimeQueryTarget[] {
  return [
    { queryKey: queryKeys.organizations },
    { queryKey: queryKeys.userInvitations },
    ...(organizationId
      ? [
          { queryKey: queryKeys.organizationDetail(organizationId) },
          { queryKey: queryKeys.organizationApps(organizationId) },
          { queryKey: queryKeys.inboxZero(organizationId) },
          ...tableLookupTargets(organizationId),
          { queryKey: queryKeys.invitations(organizationId) },
          ...searchTargets(organizationId),
        ]
      : []),
  ];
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
      ...(organizationId ? profileTargets(organizationId) : []),
    ],
    attention: notActivity,
    route: true,
    lane: batched,
  },
  agents: {
    targets: (_, userId) => [{ queryKey: queryKeys.agents(userId) }],
    attention: notActivity,
    route: false,
    lane: ({ organizationId }, userId) =>
      organizationId === null
        ? { kind: "immediate", filter: { queryKey: queryKeys.agents(userId) } }
        : batched(),
  },
  "notification-preferences": {
    targets: (_, userId) => [{ queryKey: queryKeys.notificationPreferences(userId) }],
    // The account time zone decides what is due today, and muting decides what is for you.
    attention: notActivity,
    route: false,
    lane: batched,
  },
  "record-sidebar": {
    targets: ({ organizationId }, userId) =>
      organizationId ? [{ queryKey: queryKeys.recordSidebar(organizationId, userId) }] : [],
    attention: quiet,
    route: false,
    lane: batched,
  },
  "inbox-zero": {
    targets: ({ organizationId }) =>
      organizationId ? [{ queryKey: queryKeys.inboxZero(organizationId) }] : [],
    attention: quiet,
    route: false,
    lane: batched,
  },
  "presence-preferences": {
    targets: ({ organizationId }) =>
      organizationId ? [{ queryKey: queryKeys.presencePreferences(organizationId) }] : [],
    attention: quiet,
    route: false,
    lane: ({ organizationId }) =>
      organizationId === null
        ? {
            kind: "immediate",
            filter: { predicate: (query) => isPresencePreferencesKey(query.queryKey) },
          }
        : batched(),
  },
  "agent-work": {
    targets: ({ organizationId, scope, workOrganizationId }, userId) => {
      // Activity includes owner-only device counts across workspaces.
      if (organizationId && workOrganizationId && workOrganizationId !== organizationId)
        return [{ queryKey: [...queryKeys.agentWork(userId, organizationId), "activity"] }];
      if ((scope === "activity" || scope === "host") && organizationId)
        return queryKeys
          .agentWorkActivityViews(userId, organizationId)
          .map((queryKey) => ({ queryKey }));
      const work = { queryKey: queryKeys.agentWork(userId, organizationId ?? undefined) };
      return scope === "devices"
        ? [
            work,
            { queryKey: queryKeys.agents(userId) },
            { queryKey: queryKeys.managedDevices(platformOrigin(), userId) },
          ]
        : [work];
    },
    attention: (event) => notActivity(event) && event.scope !== "host",
    route: false,
    lane: batched,
  },
  organization: {
    targets: ({ organizationId, scope }) => {
      if (scope === "feature-flags")
        return organizationId ? [{ queryKey: queryKeys.featureFlags(organizationId) }] : [];
      return scope === "invitations"
        ? [
            { queryKey: queryKeys.userInvitations },
            ...(organizationId ? [{ queryKey: queryKeys.invitations(organizationId) }] : []),
          ]
        : organizationTargets(organizationId);
    },
    attention: (event) => event.scope !== "feature-flags" && notActivity(event),
    route: true,
    skipsRoute: (event) => event.scope === "invitations" || event.scope === "feature-flags",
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
  messaging: {
    targets: (event, userId) => {
      if (event.scope !== "agent-presence") return inOrganization("messaging")(event);
      const { organizationId, conversationId } = event;
      return organizationId && conversationId
        ? [{ queryKey: queryKeys.agentWorkConversation(userId, organizationId, conversationId) }]
        : [];
    },
    // Attention counts unread direct notifications: a new message or a read changes it only
    // through the notifications hint that the write sends too.
    attention: (event) =>
      notActivity(event) &&
      event.scope !== "messages" &&
      event.scope !== "read" &&
      event.scope !== "reactions" &&
      event.scope !== "members" &&
      event.scope !== "settles" &&
      event.scope !== "sidebar" &&
      event.scope !== "agent-presence" &&
      // A deletion's notifications go with it, and their own hint refreshes attention.
      event.scope !== "removed",
    route: false,
    lane: batched,
  },
  meetings: {
    targets: ({ organizationId, conversationId, scope }) => {
      if (!organizationId) return [];
      if (!conversationId) return [{ queryKey: queryKeys.meetingRings(organizationId) }];
      const queryKey = queryKeys.meeting(organizationId, conversationId);
      // Views outside the call show only whether there is one; they read it again when they next load.
      return scope === "call"
        ? [
            { queryKey, refetchType: "none" },
            { queryKey, inCall: true },
          ]
        : [{ queryKey }, { queryKey: queryKeys.conversationCalls(organizationId) }];
    },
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
    targets: (
      {
        organizationId,
        availabilityObject,
        projectId,
        entityType,
        entityId,
        location,
        aspects,
        rowIds,
      },
      userId,
    ) => {
      if (organizationId && availabilityObject)
        return fieldAvailabilityTargets({
          organizationId,
          userId,
          objectKey: availabilityObject,
          projectEntityId: projectId,
        });
      return organizationId && entityType && entityId && aspects
        ? recordTargets(organizationId, {
            entityType,
            entityId,
            location: location ?? null,
            aspects,
            rowIds,
          })
        : [];
    },
    attention: quiet,
    route: false,
    lane: batched,
  },
  attention: {
    targets: ({ organizationId, workOrganizationId }, userId) => [
      workOrganizationId && workOrganizationId === organizationId
        ? { queryKey: queryKeys.attention(userId) }
        : { queryKey: queryKeys.attention(userId), exact: true },
    ],
    attention: quiet,
    route: false,
    lane: batched,
  },
} satisfies Record<RealtimeDomain, DomainPolicy>;

/** Whether route loaders read what this change touches. */
export function readsRoute(policy: DomainPolicy, event: Change) {
  return policy.route && !policy.skipsRoute?.(event);
}

export function changePolicy(event: Change): DomainPolicy {
  return domainPolicy[event.domain];
}
