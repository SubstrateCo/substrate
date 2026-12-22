import { queryOptions } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { keepPageWhileTurning } from "../pagination/page-turn";
import { listCompanies, listContacts } from "@/api/contacts/requests";

const lists = { companies: listCompanies, contacts: listContacts };
type View = keyof typeof lists;
type Collection = Awaited<ReturnType<(typeof lists)[keyof typeof lists]>>;

function collectionKey(
  organizationId: string,
  view: View,
  search: string,
  archived: boolean,
  afterEntityId?: string,
) {
  const section = view === "contacts" ? "list" : "companies";
  return [...queryKeys.contacts(organizationId), section, search, archived, afterEntityId ?? ""];
}

export function collectionOptions(
  organizationId: string,
  view: View,
  search = "",
  archived = false,
  afterEntityId?: string,
) {
  const queryKey = collectionKey(organizationId, view, search, archived, afterEntityId);
  return queryOptions<Collection>({
    queryKey,
    meta: { refreshError: `Couldn’t refresh ${view}` },
    queryFn: async ({ signal }) => {
      return lists[view]({
        data: { organizationId, search, archived: archived ? "archived" : "active", afterEntityId },
        signal,
      });
    },
    placeholderData: keepPageWhileTurning<Collection>(queryKey),
    retry: false,
  });
}
