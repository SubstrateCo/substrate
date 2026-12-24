import type {
  PatchRelationsInput,
  ReadRelationsInput,
  RelationItem,
  RelationValues,
  SearchRelationPeopleInput,
} from "@substrate/contracts/objects/relations";

import { api, get, mutation } from "./client";

type Workspace = { organizationId: string };
export const loadRelationValues = get<Workspace & ReadRelationsInput, RelationValues>(
  api.objects.relations.$get,
);
export const patchRelationValues = mutation<Workspace & PatchRelationsInput, RelationValues>(
  api.objects.relations.$patch,
);
export const searchRelationPeople = get<
  Workspace & SearchRelationPeopleInput,
  Pick<RelationItem, "entityId" | "title">[]
>(({ query }, options) =>
  api.objects["relation-people"].$get({ query: { ...query, limit: String(query.limit) } }, options),
);
