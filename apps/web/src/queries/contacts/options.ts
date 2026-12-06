import { queryOptions } from "@tanstack/react-query";

import { cachedQuery, startsInAnyOrganization } from "../cached-data";
import { queryKeys } from "../keys";
import { listContacts, getContact, getCompany, listCompanies } from "@/api/contacts/requests";

export const contactsOptions = (
  organizationId: string,
  search = "",
  archived = false,
  afterEntityId?: string,
) =>
  queryOptions({
    queryKey: [
      ...queryKeys.contacts(organizationId),
      "list",
      search,
      archived,
      afterEntityId ?? "",
    ],
    meta: { refreshError: "Couldn’t refresh contacts" },
    queryFn: ({ signal }) =>
      listContacts({
        data: { organizationId, search, archived: archived ? "archived" : "active", afterEntityId },
        signal,
      }),
    retry: false,
  });
export const contactOptions = (organizationId: string, entityId: string) =>
  queryOptions({
    queryKey: [...queryKeys.contacts(organizationId), "record", entityId],
    meta: { refreshError: "Couldn’t refresh contact" },
    queryFn: ({ signal }) => getContact({ data: { organizationId, entityId }, signal }),
    retry: false,
  });
export const companiesOptions = (
  organizationId: string,
  search = "",
  archived = false,
  afterEntityId?: string,
) =>
  queryOptions({
    queryKey: [
      ...queryKeys.contacts(organizationId),
      "companies",
      search,
      archived,
      afterEntityId ?? "",
    ],
    meta: { refreshError: "Couldn’t refresh companies" },
    queryFn: ({ signal }) =>
      listCompanies({
        data: { organizationId, search, archived: archived ? "archived" : "active", afterEntityId },
        signal,
      }),
    retry: false,
  });
export const companyOptions = (organizationId: string, entityId: string) =>
  queryOptions({
    queryKey: [...queryKeys.contacts(organizationId), "company", entityId],
    meta: { refreshError: "Couldn’t refresh company" },
    queryFn: ({ signal }) => getCompany({ data: { organizationId, entityId }, signal }),
    retry: false,
  });

/** A contact names the companies it is affiliated with. */
export const contactRecordCache = cachedQuery<typeof contactOptions>({
  owns: (queryKey) => startsInAnyOrganization(queryKey, [...queryKeys.contacts(""), "record"]),
  shows: (detail) => ({ links: detail.affiliations.map(({ company }) => company.entityId) }),
});

/** A company names its people and its deals. */
export const companyRecordCache = cachedQuery<typeof companyOptions>({
  owns: (queryKey) => startsInAnyOrganization(queryKey, [...queryKeys.contacts(""), "company"]),
  shows: (detail) => ({
    links: [
      ...detail.contacts.map(({ contact }) => contact.entityId),
      ...detail.deals.map((deal) => deal.entityId),
    ],
  }),
});
