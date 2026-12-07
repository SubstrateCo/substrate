import type { CompanyWrite, ContactWrite } from "@substrate/contracts/contacts/input";
import type { InteractionDays } from "@substrate/contracts/context/interaction-filters";
import type {
  InteractionTimeline,
  InteractionWrite,
} from "@substrate/contracts/context/interactions";
import type { CrmWrite } from "@substrate/contracts/crm/input";
import type { TasksWrite } from "@substrate/contracts/tasks/input";

import {
  infiniteQueryOptions,
  queryOptions,
  skipToken,
  useMutation,
  useQueryClient,
  type QueryKey,
} from "@tanstack/react-query";

import { interactionPeriod } from "./interactions/interaction-filters";
import { refreshRecordWrite } from "./invalidation";
import { createRecord, recordRequests } from "./requests";
import { authClient } from "@/api/auth-client";
import { queryKeys, type QueryScope } from "@/queries/keys";

const pageLimit = 100;
const noCursor = <T>(): T | undefined => undefined;
type Archive = "active" | "archived";
type ListRead<Row> = (
  input: { organizationId: string; search: string; archived: Archive; afterEntityId?: string },
  options: { signal: AbortSignal },
) => Promise<Row[]>;

function searchPages<Row, Key extends QueryKey>(
  scope: QueryScope,
  queryKey: Key,
  { search, archived }: { search: string; archived: Archive },
  read: ListRead<Row>,
  entityIdOf: (row: Row) => string,
) {
  // oxlint-disable-next-line @tanstack/query/exhaustive-deps -- each caller builds the key from this scope, search and archive.
  return infiniteQueryOptions({
    queryKey,
    queryFn: ({ signal, pageParam }) =>
      read(
        { organizationId: scope.organizationId, search, archived, afterEntityId: pageParam },
        { signal },
      ),
    initialPageParam: noCursor<string>(),
    getNextPageParam: (page) => (page.length === pageLimit ? entityIdOf(page.at(-1)!) : undefined),
    retry: false,
  });
}

export function useRecordScope(organizationId: string): QueryScope {
  const { data } = authClient.useSession();
  return { userId: data?.user.id ?? "", organizationId };
}

const domain = (scope: QueryScope, name: "apps" | "tasks" | "crm" | "contacts" | "interactions") =>
  queryKeys.domain(scope, name);

export const recordQueries = {
  apps: (scope: QueryScope) =>
    queryOptions({
      queryKey: domain(scope, "apps"),
      queryFn: ({ signal }) =>
        recordRequests.apps({ organizationId: scope.organizationId }, { signal }),
      staleTime: 30_000,
      retry: false,
    }),
  projects: (scope: QueryScope, archived: Archive = "active") =>
    queryOptions({
      queryKey: queryKeys.list(scope, "tasks", { projects: archived }),
      queryFn: ({ signal }) =>
        recordRequests.projects({ organizationId: scope.organizationId, archived }, { signal }),
      retry: false,
    }),
  project: (scope: QueryScope, projectEntityId: string | undefined) =>
    queryOptions({
      queryKey: queryKeys.detail(scope, "tasks", projectEntityId ?? ""),
      queryFn: projectEntityId
        ? ({ signal }) =>
            recordRequests.project(
              { organizationId: scope.organizationId, projectEntityId },
              { signal },
            )
        : skipToken,
      retry: false,
    }),
  /** The project's archived tasks, a page at a time, for the Archived tab. */
  projectArchived: (scope: QueryScope, projectEntityId: string) =>
    infiniteQueryOptions({
      queryKey: [...queryKeys.detail(scope, "tasks", projectEntityId), "archived"],
      queryFn: ({ signal, pageParam }) =>
        recordRequests.projectArchived(
          { organizationId: scope.organizationId, projectEntityId, cursor: pageParam },
          { signal },
        ),
      initialPageParam: noCursor<string>(),
      getNextPageParam: (page) => page.nextCursor ?? undefined,
      retry: false,
    }),
  /** A record's own discussion conversation, or null before anyone opens it. */
  recordDiscussion: (scope: QueryScope, entityId: string) =>
    queryOptions({
      queryKey: [...queryKeys.domain(scope, "discussions"), entityId],
      queryFn: ({ signal }) =>
        recordRequests.recordDiscussion(
          { organizationId: scope.organizationId, entityId },
          { signal },
        ),
      retry: false,
    }),
  following: (scope: QueryScope, entityId: string) =>
    queryOptions({
      queryKey: [...queryKeys.domain(scope, "following"), entityId],
      queryFn: ({ signal }) =>
        recordRequests.following({ organizationId: scope.organizationId, entityId }, { signal }),
      retry: false,
    }),
  /** The task's description, which the project leaves out. Task hints refresh it with the task. */
  task: (scope: QueryScope, taskEntityId: string) =>
    queryOptions({
      queryKey: [...queryKeys.detail(scope, "tasks", taskEntityId), "task"],
      queryFn: ({ signal }) =>
        recordRequests.task({ organizationId: scope.organizationId, taskEntityId }, { signal }),
      retry: false,
    }),
  taskLocation: (scope: QueryScope, taskEntityId: string) =>
    queryOptions({
      queryKey: [...queryKeys.detail(scope, "tasks", taskEntityId), "location"],
      queryFn: ({ signal }) =>
        recordRequests.taskLocation(
          { organizationId: scope.organizationId, taskEntityId },
          { signal },
        ),
      staleTime: Infinity,
      retry: false,
    }),
  contacts: (scope: QueryScope, search: string, archived: Archive = "active") =>
    searchPages(
      scope,
      queryKeys.list(scope, "contacts", { search, archived }),
      { search, archived },
      recordRequests.contacts,
      (row) => row.contact.entityId,
    ),
  contact: (scope: QueryScope, entityId: string) =>
    queryOptions({
      queryKey: queryKeys.detail(scope, "contacts", entityId),
      queryFn: ({ signal }) =>
        recordRequests.contact({ organizationId: scope.organizationId, entityId }, { signal }),
      retry: false,
    }),
  companies: (scope: QueryScope, search: string, archived: Archive = "active") =>
    searchPages(
      scope,
      queryKeys.list(scope, "contacts", { companies: archived, search }),
      { search, archived },
      recordRequests.companies,
      (row) => row.entityId,
    ),
  company: (scope: QueryScope, entityId: string) =>
    queryOptions({
      queryKey: queryKeys.detail(scope, "contacts", entityId),
      queryFn: ({ signal }) =>
        recordRequests.company({ organizationId: scope.organizationId, entityId }, { signal }),
      retry: false,
    }),
  deals: (scope: QueryScope, search: string, archived: Archive = "active") =>
    searchPages(
      scope,
      queryKeys.list(scope, "crm", { deals: archived, search }),
      { search, archived },
      recordRequests.deals,
      (row) => row.entityId,
    ),
  deal: (scope: QueryScope, entityId: string) =>
    queryOptions({
      queryKey: queryKeys.detail(scope, "crm", entityId),
      queryFn: ({ signal }) =>
        recordRequests.deal({ organizationId: scope.organizationId, entityId }, { signal }),
      retry: false,
    }),
  /** The pipeline board's open deals, read at once as the web board does (docs/PERF.md). */
  board: (scope: QueryScope, search: string) =>
    queryOptions({
      queryKey: queryKeys.list(scope, "crm", { view: "board", search }),
      queryFn: ({ signal }) =>
        recordRequests.board(
          { organizationId: scope.organizationId, search: search || undefined },
          { signal },
        ),
      retry: false,
    }),
  pipeline: (scope: QueryScope) =>
    queryOptions({
      queryKey: queryKeys.list(scope, "crm", { view: "pipeline" }),
      queryFn: ({ signal }) =>
        recordRequests.pipeline({ organizationId: scope.organizationId }, { signal }),
      retry: false,
    }),
  crmSettings: (scope: QueryScope) =>
    queryOptions({
      queryKey: queryKeys.list(scope, "crm", { view: "settings" }),
      queryFn: ({ signal }) =>
        recordRequests.crmSettings({ organizationId: scope.organizationId }, { signal }),
      retry: false,
    }),
  followUps: (scope: QueryScope, entityId: string) =>
    queryOptions({
      queryKey: [...queryKeys.detail(scope, "crm", entityId), "follow-ups"],
      queryFn: ({ signal }) =>
        recordRequests.followUps({ organizationId: scope.organizationId, entityId }, { signal }),
      retry: false,
    }),
  activity: (scope: QueryScope, entityId: string) =>
    infiniteQueryOptions({
      queryKey: [...queryKeys.detail(scope, "crm", entityId), "activity"],
      queryFn: ({ signal, pageParam }) =>
        recordRequests.activity(
          { organizationId: scope.organizationId, entityId, before: pageParam },
          { signal },
        ),
      initialPageParam: noCursor<{ createdAt: string; id: string }>(),
      getNextPageParam: (page) => page.nextCursor ?? undefined,
      retry: false,
    }),
  contactInteractions: (scope: QueryScope, contactEntityId: string) =>
    queryOptions({
      queryKey: queryKeys.list(scope, "interactions", { contactEntityId }),
      queryFn: ({ signal }) =>
        recordRequests.contactInteractions(
          { organizationId: scope.organizationId, contactEntityId },
          { signal },
        ),
      retry: false,
    }),
  interactionTimeline: (
    scope: QueryScope,
    filters: {
      search: string;
      kind?: "email" | "meeting" | "call" | "message" | "note" | "other";
      companyEntityId?: string;
      contactEntityId?: string;
      days?: InteractionDays;
      origin?: InteractionTimeline["origin"];
    },
  ) =>
    infiniteQueryOptions({
      queryKey: queryKeys.list(scope, "interactions", { view: "timeline", ...filters }),
      queryFn: ({ signal, pageParam }) => {
        return recordRequests.interactionTimeline(
          {
            organizationId: scope.organizationId,
            ...interactionPeriod(filters.days ?? "all"),
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            search: filters.search || undefined,
            kind: filters.kind,
            companyEntityId: filters.companyEntityId,
            contactEntityId: filters.contactEntityId,
            origin: filters.origin,
            ...pageParam,
          },
          { signal },
        );
      },
      initialPageParam: noCursor<{ beforeOccurredAt: string; beforeEntityId: string }>(),
      getNextPageParam: (page) => page.nextCursor ?? undefined,
      retry: false,
    }),
  /** A filtered interactions timeline, as the web timeline and profile request it. */
  interactionList: (
    scope: QueryScope,
    input: Omit<InteractionTimeline, "beforeOccurredAt" | "beforeEntityId">,
  ) =>
    infiniteQueryOptions({
      queryKey: queryKeys.list(scope, "interactions", { view: "list", ...input }),
      queryFn: ({ signal, pageParam }) =>
        recordRequests.interactionTimeline({ ...input, ...pageParam }, { signal }),
      initialPageParam: noCursor<{ beforeOccurredAt: string; beforeEntityId: string }>(),
      getNextPageParam: (page) => page.nextCursor ?? undefined,
      retry: false,
    }),
  /** A contact's or company's interaction profile. */
  interactionProfile: (scope: QueryScope, entityId: string, type: "person" | "company") =>
    queryOptions({
      queryKey: [...queryKeys.detail(scope, "interactions", entityId), "profile", type],
      queryFn: ({ signal }) =>
        recordRequests.interactionProfile(
          { organizationId: scope.organizationId, entityId, type },
          { signal },
        ),
      retry: false,
    }),
  calendarSettings: (scope: QueryScope) =>
    queryOptions({
      queryKey: queryKeys.list(scope, "interactions", { view: "calendars" }),
      queryFn: ({ signal }) =>
        recordRequests.calendarSettings({ organizationId: scope.organizationId }, { signal }),
      staleTime: 60_000,
      retry: false,
    }),
  interaction: (scope: QueryScope, entityId: string) =>
    queryOptions({
      queryKey: queryKeys.detail(scope, "interactions", entityId),
      queryFn: ({ signal }) =>
        recordRequests.interaction({ organizationId: scope.organizationId, entityId }, { signal }),
      retry: false,
    }),
};

export function useTasksWrite(scope: QueryScope) {
  const client = useQueryClient();
  return useMutation({
    // SAFETY: adding organizationId back to one member of the union rebuilds that member.
    mutationFn: (data: DistributiveOmit<TasksWrite, "organizationId">) =>
      recordRequests.mutateTasks({ ...data, organizationId: scope.organizationId } as TasksWrite),
    onSuccess: (_result, input) =>
      refreshRecordWrite(client, scope, {
        family: "tasks",
        action: input.action,
        fields: Object.keys(input),
      }),
  });
}

export function useCrmWrite(scope: QueryScope) {
  const client = useQueryClient();
  return useMutation({
    // SAFETY: adding organizationId back to one member of the union rebuilds that member.
    mutationFn: (data: DistributiveOmit<CrmWrite, "organizationId">) =>
      recordRequests.mutateCrm({ ...data, organizationId: scope.organizationId } as CrmWrite),
    onSuccess: (_result, input) =>
      refreshRecordWrite(client, scope, { family: "crm", action: input.action }),
  });
}

export function useContactWrite(scope: QueryScope) {
  const client = useQueryClient();
  return useMutation({
    // SAFETY: adding organizationId back to one member of the union rebuilds that member.
    mutationFn: (data: DistributiveOmit<ContactWrite, "organizationId">) =>
      recordRequests.mutateContact({
        ...data,
        organizationId: scope.organizationId,
      } as ContactWrite),
    onSuccess: (_result, input) =>
      refreshRecordWrite(client, scope, { family: "contacts", action: input.action }),
  });
}

export function useCompanyWrite(scope: QueryScope) {
  const client = useQueryClient();
  return useMutation({
    // SAFETY: adding organizationId back to one member of the union rebuilds that member.
    mutationFn: (data: DistributiveOmit<CompanyWrite, "organizationId">) =>
      recordRequests.mutateCompany({
        ...data,
        organizationId: scope.organizationId,
      } as CompanyWrite),
    onSuccess: (_result, input) =>
      refreshRecordWrite(client, scope, { family: "contacts", action: input.action }),
  });
}

export function useInteractionWrite(scope: QueryScope) {
  const client = useQueryClient();
  return useMutation({
    // SAFETY: adding organizationId back to one member of the union rebuilds that member.
    mutationFn: (data: DistributiveOmit<InteractionWrite, "organizationId">) =>
      recordRequests.mutateInteraction({
        ...data,
        organizationId: scope.organizationId,
      } as InteractionWrite),
    onSuccess: (_result, input) =>
      refreshRecordWrite(client, scope, { family: "interactions", action: input.action }),
  });
}

export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

function useCreate<Data>(
  scope: QueryScope,
  family: "contacts" | "crm" | "interactions",
  create: (organizationId: string, data: Data) => Promise<string>,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (data: Data) => create(scope.organizationId, data),
    onSuccess: () => refreshRecordWrite(client, scope, { family, action: "create" }),
  });
}
export const useCreateContact = (scope: QueryScope) =>
  useCreate(scope, "contacts", createRecord.contact);
export const useCreateCompany = (scope: QueryScope) =>
  useCreate(scope, "contacts", createRecord.company);
export const useCreateDeal = (scope: QueryScope) => useCreate(scope, "crm", createRecord.deal);
export const useCreateInteraction = (scope: QueryScope) =>
  useCreate(scope, "interactions", createRecord.interaction);
