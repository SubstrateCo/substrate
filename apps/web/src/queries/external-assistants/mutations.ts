import type { AgentCatalog } from "@substrate/contracts/agents";
import type {
  ExternalAssistantConfiguration,
  SetExternalWebhookInput,
} from "@substrate/contracts/external-assistants";
import { readResult } from "@substrate/contracts/http-result";

import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";
import { disconnectExternalAssistant } from "@/api/external-assistants/oauth-requests";
import { invalidateAgents } from "@/queries/agents/mutations";
import { queryKeys } from "@/queries/keys";

const routes = api["external-assistants"];

type Connection = ExternalAssistantConfiguration["connection"];

/**
 * Connection actions return what changed, so the agents' list shows it without a read. The
 * owner's `agents` hint still refreshes it; a failed action reads it again.
 */
function connectionWriter(client: QueryClient, userId: string) {
  const queryKey = queryKeys.agents(userId);
  return {
    patch: (id: string, change: (connection: Connection) => Connection) => {
      // A read started before the write could restore the old connection.
      const refreshing = client.getQueryState(queryKey)?.fetchStatus === "fetching";
      if (refreshing) void client.cancelQueries({ queryKey, exact: true });
      client.setQueryData<AgentCatalog>(
        queryKey,
        (catalog) =>
          catalog && {
            ...catalog,
            agents: catalog.agents.map((agent) =>
              agent.id === id && agent.kind === "external"
                ? { ...agent, connection: change(agent.connection) }
                : agent,
            ),
          },
      );
      if (refreshing) void client.invalidateQueries({ queryKey, exact: true });
    },
    refresh: () => invalidateAgents(client, userId),
  };
}

/** Ends a sign-in connection. The owner's `agents` hint refreshes every other client. */
export function useDisconnectExternalAssistant(userId: string) {
  const writer = connectionWriter(useQueryClient(), userId);
  return useMutation({
    mutationFn: disconnectExternalAssistant,
    onSuccess: (_, id) => writer.patch(id, (connection) => ({ ...connection, connectedAt: null })),
    onError: () => void writer.refresh(),
  });
}

/**
 * The owner's webhook. Saving is not a mutation: the mutation cache would keep the sender key in
 * its variables. Remove and test are mutations; the owner's `agents` hint refreshes the list.
 */
export function useExternalWebhook(userId: string) {
  const writer = connectionWriter(useQueryClient(), userId);
  const setWebhook = (id: string, webhook: Connection["webhook"]) =>
    writer.patch(id, (connection) => ({ ...connection, webhook }));
  const save = async (input: SetExternalWebhookInput) => {
    try {
      await readResult(routes.webhook.$post({ json: input }));
      setWebhook(input.id, {
        status: "active",
        endedReason: null,
        verifiedAt: null,
        lastDeliveryAt: null,
        lastStatus: null,
      });
    } catch (error) {
      void writer.refresh();
      throw error;
    }
  };
  const remove = useMutation({
    mutationFn: (id: string) => readResult(routes.webhook.delete.$post({ json: { id } })),
    onSuccess: (_, id) => setWebhook(id, null),
    onError: () => void writer.refresh(),
  });
  // The result changes the webhook's status: read the list again for it.
  const test = useMutation({
    mutationFn: (id: string) => readResult(routes.webhook.test.$post({ json: { id } })),
    onSettled: () => void writer.refresh(),
  });
  return { save, remove, test };
}

/**
 * Issues a new key. Not a mutation: the mutation cache would keep the whole key. The caller holds
 * it in local state only; the list learns just the new prefix.
 */
export function useIssueExternalKey(userId: string) {
  const writer = connectionWriter(useQueryClient(), userId);
  return async (id: string) => {
    try {
      const issued = await readResult(routes.key.$post({ json: { id } }));
      writer.patch(id, (connection) => ({
        ...connection,
        keyPrefix: issued.keyPrefix,
        keyCreatedAt: new Date().toISOString(),
        lastSeenAt: null,
      }));
      return issued;
    } catch (error) {
      void writer.refresh();
      throw error;
    }
  };
}
