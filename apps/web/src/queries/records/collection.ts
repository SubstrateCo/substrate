import { queryOptions } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { keepPageWhileTurning } from "../pagination/page-turn";
import { listCompanies, listContacts } from "@/api/contacts/requests";
import { getBoardDeals, listDeals } from "@/api/crm/requests";

const lists = { companies: listCompanies, contacts: listContacts, deals: listDeals };
type View = keyof typeof lists | "pipeline";
type Collection = Awaited<ReturnType<(typeof lists)[keyof typeof lists] | typeof getBoardDeals>>;

function collectionKey(
  organizationId: string,
  view: View,
  search: string,
  archived: boolean,
  afterEntityId?: string,
) {
  if (view === "pipeline")
    return [...queryKeys.crmList(organizationId, "deals", search, false), "pipeline"];
  if (view === "deals")
    return queryKeys.crmList(organizationId, view, search, archived, afterEntityId);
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
    meta: { refreshError: `Couldn’t refresh ${view === "pipeline" ? "deals" : view}` },
    queryFn: async ({ signal }) => {
      if (view === "pipeline")
        return getBoardDeals({ data: { organizationId, search: search || undefined }, signal });
      return lists[view]({
        data: { organizationId, search, archived: archived ? "archived" : "active", afterEntityId },
        signal,
      });
    },
    placeholderData: view === "pipeline" ? undefined : keepPageWhileTurning<Collection>(queryKey),
    retry: false,
  });
}
