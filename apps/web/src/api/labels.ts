import { api, get, mutation } from "./client";

export const listLabels = get(api.labels.$get);
export const mutateLabel = mutation(api.labels.$post);
