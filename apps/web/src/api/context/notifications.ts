import { api, get, jsonRequest } from "../client";

export const getNotificationGroups = get(api.context.notifications.groups.$get);
export const getNotificationGroupEvents = get(api.context.notifications.events.$get);
export const getNotificationUnread = get(api.context.notifications.unread.$get);
export const markGroupRead = jsonRequest(api.context.notifications["read-group"].$post);
export const markAllRead = jsonRequest(api.context.notifications["read-all"].$post);
export const markEntityRead = jsonRequest(api.context.notifications["read-entity"].$post);
