import { api, get, mutation } from "@/api/client";

export const listConnections = get(api.connections.$get);
export type Connections = Awaited<ReturnType<typeof listConnections>>;
export const inviteConnection = mutation(api.connections.invite.$post);
export const revokeConnection = mutation(api.connections.revoke.$post);
export const disconnectConnection = mutation(api.connections.disconnect.$post);
