import { api, get } from "../client";

export const listConversationLinks = get(api.messaging.links.$get);
