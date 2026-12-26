import { queryOptions } from "@tanstack/react-query";

import { cachedQuery, startsInAnyOrganization } from "../cached-data";
import { queryKeys } from "../keys";
import { recordKeys } from "../records/keys";
import { getContact, getCompany } from "@/api/contacts/requests";

export const contactOptions = (organizationId: string, entityId: string) =>
  queryOptions({
    queryKey: recordKeys.contact.detail(organizationId, entityId),
    meta: { refreshError: "Couldn’t refresh contact" },
    queryFn: ({ signal }) => getContact({ data: { organizationId, entityId }, signal }),
    retry: false,
  });
export const companyOptions = (organizationId: string, entityId: string) =>
  queryOptions({
    queryKey: recordKeys.company.detail(organizationId, entityId),
    meta: { refreshError: "Couldn’t refresh company" },
    queryFn: ({ signal }) => getCompany({ data: { organizationId, entityId }, signal }),
    retry: false,
  });

/** A contact names the companies it is affiliated with. */
export const contactRecordCache = cachedQuery<typeof contactOptions>({
  owns: (queryKey) => startsInAnyOrganization(queryKey, [...queryKeys.contacts(""), "record"]),
  shows: (detail) => ({ links: detail.affiliations.map(({ company }) => company.entityId) }),
});

/** A company names its people. */
export const companyRecordCache = cachedQuery<typeof companyOptions>({
  owns: (queryKey) => startsInAnyOrganization(queryKey, [...queryKeys.contacts(""), "company"]),
  shows: (detail) => ({ links: detail.contacts.map(({ contact }) => contact.entityId) }),
});
