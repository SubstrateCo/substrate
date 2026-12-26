import { queryOptions } from "@tanstack/react-query";

import { keepPageWhileTurning } from "../pagination/page-turn";
import { recordKeys } from "./keys";
import { listCompanies, listContacts } from "@/api/contacts/requests";

const lists = { companies: listCompanies, contacts: listContacts };
type View = keyof typeof lists;
type Collection = Awaited<ReturnType<(typeof lists)[View]>>;

export function collectionOptions(
  organizationId: string,
  view: View,
  search = "",
  archived = false,
  afterEntityId?: string,
) {
  const queryKey = [
    ...(view === "contacts"
      ? recordKeys.contact.list(organizationId)
      : recordKeys.company.list(organizationId)),
    search,
    archived,
    afterEntityId ?? "",
  ];
  return queryOptions<Collection>({
    queryKey,
    meta: { refreshError: `Couldn’t refresh ${view}` },
    queryFn: ({ signal }) =>
      lists[view]({
        data: {
          organizationId,
          search,
          sort: "name",
          archived: archived ? "archived" : "active",
          afterEntityId,
          limit: "100",
        },
        signal,
      }),
    placeholderData: keepPageWhileTurning<Collection>(queryKey),
    retry: false,
  });
}
