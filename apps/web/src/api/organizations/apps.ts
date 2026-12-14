import { api, get, jsonRequest } from "../client";

export const getOrganizationApps = get(api.organizations.apps.$get);

export const updateOrganizationApps = jsonRequest(api.organizations.apps.$patch);
