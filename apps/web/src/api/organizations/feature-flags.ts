import { api, get } from "../client";
export const getFeatureFlags = get(api.organizations["feature-flags"].$get);
