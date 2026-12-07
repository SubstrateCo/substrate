import type { InteractionWrite } from "@substrate/contracts/context/interactions";
import type { CrmTimelineMode, CrmWrite } from "@substrate/contracts/crm/input";

import {
  infiniteQueryOptions,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { refreshRecordWrite } from "../invalidation";
import { recordRequests } from "../requests";
import { messageRecordInput, recordPeople, type MessageRecordDraft } from "./crm-management";
import { timelineCursor } from "./crm-timeline";
import { queryKeys, type QueryScope } from "@/queries/keys";

const firstRelatedPage = (): string | undefined => undefined;
const firstTimelinePage = (): { beforeOccurredAt: string; beforeEntityId: string } | undefined =>
  undefined;

export const crmQueries = {
  /** One related group of a record, 20 at a time, as the web related panel pages it. */
  related: (scope: QueryScope, entityId: string, group: "structure" | "links") =>
    infiniteQueryOptions({
      queryKey: [...queryKeys.detail(scope, "crm", entityId), "related", group],
      queryFn: async ({ signal, pageParam }) => {
        const result = await recordRequests.related(
          { organizationId: scope.organizationId, entityId, group, cursor: pageParam, limit: 20 },
          { signal },
        );
        return result[group] ?? { items: [], nextCursor: null };
      },
      initialPageParam: firstRelatedPage(),
      getNextPageParam: (page) => page.nextCursor ?? undefined,
      retry: false,
    }),
  linkTargets: (scope: QueryScope, search: string) =>
    queryOptions({
      queryKey: queryKeys.list(scope, "crm", { view: "link-targets", search }),
      queryFn: ({ signal }) =>
        recordRequests.linkTargets(
          { organizationId: scope.organizationId, query: search },
          { signal },
        ),
      retry: false,
    }),
  timeline: (scope: QueryScope, entityId: string, mode: CrmTimelineMode) =>
    infiniteQueryOptions({
      queryKey: [...queryKeys.detail(scope, "crm", entityId), "timeline", mode],
      queryFn: ({ signal, pageParam }) =>
        recordRequests.crmTimeline(
          { organizationId: scope.organizationId, entityId, mode, ...pageParam },
          { signal },
        ),
      initialPageParam: firstTimelinePage(),
      getNextPageParam: timelineCursor,
      retry: false,
    }),
  organizationPeople: (scope: QueryScope) =>
    queryOptions({
      queryKey: queryKeys.list(scope, "people", { view: "members" }),
      queryFn: ({ signal }) =>
        recordRequests.organizationPeople({ organizationId: scope.organizationId }, { signal }),
      staleTime: 30_000,
      retry: false,
    }),
  crmPeople: (scope: QueryScope) =>
    queryOptions({
      queryKey: queryKeys.list(scope, "crm", { view: "people" }),
      queryFn: ({ signal }) =>
        recordRequests.crmPeople({ organizationId: scope.organizationId }, { signal }),
      staleTime: 30_000,
      retry: false,
    }),
  grants: (scope: QueryScope, entityId: string) =>
    queryOptions({
      queryKey: [...queryKeys.detail(scope, "crm", entityId), "grants"],
      queryFn: ({ signal }) =>
        recordRequests.crmGrants({ organizationId: scope.organizationId, entityId }, { signal }),
      retry: false,
    }),
  relatedMessages: (scope: QueryScope, entityId: string) =>
    queryOptions({
      queryKey: [...queryKeys.detail(scope, "contacts", entityId), "related-messages"],
      queryFn: ({ signal }) =>
        recordRequests.relatedMessages(
          { organizationId: scope.organizationId, entityId },
          { signal },
        ),
      retry: false,
    }),
};

export function useRecordPeople(scope: QueryScope) {
  const actors = useQuery(crmQueries.crmPeople(scope));
  const members = useQuery(crmQueries.organizationPeople(scope));
  const error = actors.error ?? members.error;
  return {
    people: error ? [] : recordPeople(actors.data ?? [], members.data ?? []),
    pending: actors.isPending || members.isPending,
    error,
  };
}

export function useCrmAccessWrite(scope: QueryScope) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (data: Extract<CrmWrite, { action: "assignOwner" | "share" | "revoke" }>) =>
      recordRequests.mutateCrm(data),
    onSuccess: (_result, input) =>
      refreshRecordWrite(client, scope, { family: "crm", action: input.action }),
  });
}

export function useCrmFromMessage(scope: QueryScope) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      messageId,
      requestId,
      draft,
      consentToRecordAudience,
    }: {
      messageId: string;
      requestId: string;
      draft: MessageRecordDraft;
      consentToRecordAudience: true;
    }) =>
      recordRequests.crmFromMessage(
        messageRecordInput(
          scope.organizationId,
          messageId,
          requestId,
          draft,
          consentToRecordAudience,
        ),
      ),
    // A contact, company or deal from a message: the record families and that message's context.
    onSuccess: () =>
      Promise.all([
        refreshRecordWrite(client, scope, { family: "source", domain: "contacts" }),
        refreshRecordWrite(client, scope, { family: "source", domain: "crm" }),
      ]),
  });
}

export function usePublishInteraction(scope: QueryScope) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (
      data: Omit<
        Extract<InteractionWrite, { action: "publishInteraction" }>,
        "action" | "organizationId"
      >,
    ) =>
      recordRequests.mutateInteraction({
        ...data,
        action: "publishInteraction",
        organizationId: scope.organizationId,
      }),
    onSuccess: () =>
      refreshRecordWrite(client, scope, { family: "source", domain: "interactions" }),
  });
}
