import { api, get, jsonRequest } from "../client";

export const getPresencePreferences = get(api.presence.preferences.$get);
export const updatePresencePreferences = jsonRequest(api.presence.preferences.$patch);
