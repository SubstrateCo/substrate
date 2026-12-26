import { readResult } from "@substrate/contracts/http-result";
import type { PickerPerson } from "@substrate/contracts/people/picker";

import { queryOptions } from "@tanstack/react-query";

import { api } from "@/api/client";
import { queryKeys } from "@/queries/keys";

export const workspacePeopleQueryOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.organizationPeople(organizationId),
    queryFn: ({ signal }) =>
      readResult(
        api.organizations.people.$get({ query: { organizationId } }, { init: { signal } }),
      ),
    staleTime: 30_000,
    retry: false,
    select: (people): PickerPerson[] =>
      people
        .map((person) => ({
          id: person.userId,
          name: person.name,
          email: person.email,
          image: person.image,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
  });
