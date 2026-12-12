import { api, get, jsonRequest } from "../client";

export const unreadCounts = get(api.messaging.unread.$get);
export const markConversationRead = jsonRequest(api.messaging.read.$post);
export const threadFollowing = get(api.messaging.threads.following.$get);
export const followThread = jsonRequest(api.messaging.threads.follow.$post);
