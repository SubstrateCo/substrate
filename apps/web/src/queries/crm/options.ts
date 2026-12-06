import { crmBoardLimit, type CrmTimelineMode } from "@substrate/contracts/crm/input";

import { queryOptions } from "@tanstack/react-query";

import { cachedQuery, startsInAnyOrganization } from "../cached-data";
import { queryKeys } from "../keys";
import {
  getBoardDeals,
  getDeal,
  getPipeline,
  listDeals,
  getFollowUps,
  getCrmSettings,
  getCrmTimeline,
} from "@/api/crm/requests";

export const dealsOptions = (
  organizationId: string,
  search = "",
  archived = false,
  afterEntityId?: string,
) =>
  queryOptions({
    queryKey: queryKeys.crmList(organizationId, "deals", search, archived, afterEntityId),
    meta: { refreshError: "Couldn’t refresh deals" },
    queryFn: ({ signal }) =>
      listDeals({
        data: { organizationId, search, archived: archived ? "archived" : "active", afterEntityId },
        signal,
      }),
    retry: false,
  });
export const pipelineDealLimit = crmBoardLimit;

/** The open deals of the pipeline board, in one read. */
export const pipelineDealsOptions = (organizationId: string, search = "") =>
  queryOptions({
    queryKey: [...queryKeys.crmList(organizationId, "deals", search, false), "pipeline"],
    meta: { refreshError: "Couldn’t refresh deals" },
    queryFn: ({ signal }) =>
      getBoardDeals({ data: { organizationId, search: search || undefined }, signal }),
    retry: false,
  });
export const dealOptions = (organizationId: string, entityId: string) =>
  queryOptions({
    queryKey: queryKeys.crmRecord(organizationId, "deals", entityId),
    meta: { refreshError: "Couldn’t refresh deal" },
    queryFn: ({ signal }) => getDeal({ data: { organizationId, entityId }, signal }),
    retry: false,
  });
export const pipelineOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.crmPipeline(organizationId),
    meta: { refreshError: "Couldn’t refresh pipeline" },
    queryFn: ({ signal }) => getPipeline({ data: { organizationId }, signal }),
    retry: false,
  });
export const followUpsOptions = (organizationId: string, entityId: string) =>
  queryOptions({
    queryKey: [...queryKeys.crm(organizationId), "follow-ups", entityId],
    meta: { refreshError: "Couldn’t refresh follow-ups" },
    queryFn: ({ signal }) => getFollowUps({ data: { organizationId, entityId }, signal }),
    retry: false,
  });
export const followUpsCache = cachedQuery<typeof followUpsOptions>({
  owns: (queryKey) => startsInAnyOrganization(queryKey, [...queryKeys.crm(""), "follow-ups"]),
});
export const crmSettingsOptions = (organizationId: string) =>
  queryOptions({
    queryKey: [...queryKeys.crm(organizationId), "settings"],
    meta: { refreshError: "Couldn’t refresh CRM settings" },
    queryFn: ({ signal }) => getCrmSettings({ data: { organizationId }, signal }),
    retry: false,
  });
export const crmTimelineOptions = (
  organizationId: string,
  entityId: string,
  mode: CrmTimelineMode,
  before: { beforeOccurredAt: string; beforeEntityId: string } | null,
) =>
  queryOptions({
    queryKey: [...queryKeys.crm(organizationId), "timeline", entityId, mode, before],
    meta: { refreshError: "Couldn’t refresh the timeline" },
    queryFn: ({ signal }) =>
      getCrmTimeline({ data: { organizationId, entityId, mode, ...before }, signal }),
    retry: false,
  });

/** A deal names its company and contacts, whose titles it shows. */
export const dealRecordCache = cachedQuery<typeof dealOptions>({
  owns: (queryKey) =>
    queryKey.length === queryKeys.crmRecord("", "deals", "").length &&
    startsInAnyOrganization(queryKey, [...queryKeys.crm(""), "deals"]) &&
    queryKey[4] !== "list",
  shows: (detail) => ({
    links: [
      ...(detail.company ? [detail.company.entityId] : []),
      ...detail.contacts.map(({ contact }) => contact.entityId),
    ],
  }),
});
