import type {
  ExternalAssistantCatalog,
  ExternalAssistantConfiguration,
  SetExternalWebhookInput,
} from "@substrate/contracts/external-assistants";

import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { disconnectExternalAssistant } from "@/api/external-assistants/oauth-requests";
import {
  createExternalAssistant,
  deleteExternalAssistant,
  deleteExternalWebhook,
  issueExternalAssistantKey,
  setExternalWebhook,
  testExternalWebhook,
  updateExternalAssistant,
} from "@/api/external-assistants/requests";
import { queryKeys } from "@/queries/keys";
import { invalidateTargets } from "@/queries/targets";

type Patch = (assistants: ExternalAssistantConfiguration[]) => ExternalAssistantConfiguration[];

/**
 * Writes return what changed, so the list shows it without a read. The owner's `agents` hint
 * still refreshes it; a failed write reads it again.
 */
function catalogWriter(client: QueryClient, userId: string, organizationId: string) {
  const queryKey = queryKeys.externalAssistants(userId, organizationId);
  return {
    patch: (change: Patch) =>
      client.setQueryData<ExternalAssistantCatalog>(
        queryKey,
        (catalog) => catalog && { ...catalog, assistants: change(catalog.assistants) },
      ),
    refresh: () => invalidateTargets(client, [{ queryKey, exact: true }]),
  };
}

const replaced =
  (saved: ExternalAssistantConfiguration): Patch =>
  (assistants) =>
    assistants.map((assistant) => (assistant.id === saved.id ? saved : assistant));

/** One change to an assistant. Each settings card uses its own, so errors stay with their card. */
export function useUpdateExternalAssistant(userId: string, organizationId: string) {
  const writer = catalogWriter(useQueryClient(), userId, organizationId);
  return useMutation({
    mutationFn: updateExternalAssistant,
    onSuccess: (saved) => writer.patch(replaced(saved)),
    onError: () => void writer.refresh(),
  });
}

export function useExternalAssistantMutations(userId: string, organizationId: string) {
  const writer = catalogWriter(useQueryClient(), userId, organizationId);
  const onError = () => void writer.refresh();
  const create = useMutation({
    mutationFn: createExternalAssistant,
    onSuccess: (saved) =>
      writer.patch((assistants) => [
        ...assistants.filter((assistant) => assistant.id !== saved.id),
        saved,
      ]),
    onError,
  });
  const remove = useMutation({
    mutationFn: deleteExternalAssistant,
    onSuccess: (_, id) =>
      writer.patch((assistants) => assistants.filter((assistant) => assistant.id !== id)),
    onError,
  });
  return { create, remove };
}

/** Ends a sign-in connection. The owner's `agents` hint refreshes every other client. */
export function useDisconnectExternalAssistant(userId: string, organizationId: string) {
  const writer = catalogWriter(useQueryClient(), userId, organizationId);
  return useMutation({
    mutationFn: disconnectExternalAssistant,
    onSuccess: (_, id) =>
      writer.patch((assistants) =>
        assistants.map((assistant) =>
          assistant.id === id
            ? { ...assistant, connection: { ...assistant.connection, connectedAt: null } }
            : assistant,
        ),
      ),
    onError: () => void writer.refresh(),
  });
}

/**
 * The owner's webhook. Saving is not a mutation: the mutation cache would keep the sender key in
 * its variables. Remove and test are mutations; the owner's `agents` hint refreshes the list.
 */
export function useExternalWebhook(userId: string, organizationId: string) {
  const writer = catalogWriter(useQueryClient(), userId, organizationId);
  const setWebhook = (
    id: string,
    webhook: ExternalAssistantConfiguration["connection"]["webhook"],
  ) =>
    writer.patch((assistants) =>
      assistants.map((assistant) =>
        assistant.id === id
          ? { ...assistant, connection: { ...assistant.connection, webhook } }
          : assistant,
      ),
    );
  const save = async (input: SetExternalWebhookInput) => {
    try {
      await setExternalWebhook(input);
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
    mutationFn: deleteExternalWebhook,
    onSuccess: (_, id) => setWebhook(id, null),
    onError: () => void writer.refresh(),
  });
  // The result changes the webhook's status: read the list again for it.
  const test = useMutation({
    mutationFn: testExternalWebhook,
    onSettled: () => void writer.refresh(),
  });
  return { save, remove, test };
}

/**
 * Issues a new key. Not a mutation: the mutation cache would keep the whole key. The caller holds
 * it in local state only; the list learns just the new prefix.
 */
export function useIssueExternalKey(userId: string, organizationId: string) {
  const writer = catalogWriter(useQueryClient(), userId, organizationId);
  return async (id: string) => {
    try {
      const issued = await issueExternalAssistantKey(id);
      writer.patch((assistants) =>
        assistants.map((assistant) =>
          assistant.id === id
            ? {
                ...assistant,
                connection: {
                  ...assistant.connection,
                  keyPrefix: issued.keyPrefix,
                  keyCreatedAt: new Date().toISOString(),
                  lastSeenAt: null,
                },
              }
            : assistant,
        ),
      );
      return issued;
    } catch (error) {
      void writer.refresh();
      throw error;
    }
  };
}
