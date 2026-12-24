import { api, get, mutation } from "./client";

export const loadFieldAvailability = get(api.objects["field-availability"].$get);
export const loadFieldManagement = get(api.objects["field-management"].$get);
export const changeFieldAvailability = mutation(api.objects["field-management"].$post);
export const createWorkspaceField = mutation(api.objects["relation-fields"].$post);
