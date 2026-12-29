import { api, get, mutation } from "./client";

export const listInboxZero = get(api["inbox-zero"].$get);
export const configureInboxZero = mutation(api["inbox-zero"].$put);
