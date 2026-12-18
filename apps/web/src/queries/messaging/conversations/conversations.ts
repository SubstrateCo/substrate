import { agentDirectMessage } from "@substrate/contracts/messaging/conversations";
import type { StartableConversationKind } from "@substrate/contracts/messaging/input";
import type { PickedRecipient } from "@substrate/contracts/people/picker";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useInvalidatingMutation, useSettlingMutation } from "../../invalidation";
import { queryKeys } from "../../keys";
import {
  invalidateAddedMembers,
  invalidateConversationLists,
  invalidateDirectMessage,
} from "../mutations";
import { conversationMembersOptions } from "../options";
import { addAgent, addMembers, createConversation } from "@/api/messaging/requests";
import { addConversationRecipients } from "@/lib/messaging/add-members";
import type { Conversation } from "@/lib/messaging/conversations";

type ConversationInput = Omit<
  Parameters<typeof createConversation>[0]["data"],
  "organizationId" | "kind" | "private"
> & { private?: boolean };

/**
 * Every member of a conversation. The conversation list carries them, except a channel's people,
 * which load when a view needs them. Undefined while they load.
 */
export function useConversationMembers(
  organizationId: string,
  conversation: Pick<Conversation, "id" | "kind" | "members">,
  enabled = true,
) {
  const channel = conversation.kind === "channel";
  const members = useQuery({
    ...conversationMembersOptions(organizationId, conversation.id),
    enabled: channel && enabled,
    subscribed: enabled,
  });
  return channel ? members.data : conversation.members;
}

export function useDirectMessage(organizationId: string, options?: { errorMessage?: string }) {
  const client = useQueryClient();
  return useMutation({
    meta: options?.errorMessage ? { errorMessage: options.errorMessage } : undefined,
    mutationFn: async ({ id, ...input }: ConversationInput & { id?: string | null }) => {
      if (id) return { id };
      if (input.agentIds?.length === 1 && !input.emails?.length) {
        const conversations = client.getQueryData<Conversation[]>(
          queryKeys.conversations(organizationId),
        );
        const existing = agentDirectMessage(conversations ?? [], input.agentIds[0]!);
        if (existing) return { id: existing.id };
      }
      return createConversation({
        data: {
          ...input,
          organizationId,
          kind: input.agentIds?.length ? "agent_dm" : "dm",
          private: true,
        },
      });
    },
    onSuccess: (_, input) => {
      if (!input.id) return invalidateDirectMessage(client, organizationId);
    },
  });
}

export function useCreateConversation(organizationId: string, kind: StartableConversationKind) {
  const direct = useDirectMessage(organizationId);
  const create = useInvalidatingMutation(
    (input: ConversationInput) =>
      createConversation({
        data: { ...input, organizationId, kind, private: kind !== "channel" || input.private },
      }),
    (client) => invalidateConversationLists(client, organizationId),
  );
  return kind === "dm" || kind === "agent_dm" ? direct : create;
}

export function useAddMembers(organizationId: string, conversationId: string) {
  return useSettlingMutation(
    ({ recipients }: { recipients: PickedRecipient[] }) =>
      addConversationRecipients(recipients, {
        people: async (emails) => {
          await addMembers({ data: { organizationId, conversationId, emails } });
        },
        agent: async (agentId) => {
          await addAgent({ data: { organizationId, conversationId, agentId } });
        },
      }),
    (client) => invalidateAddedMembers(client, organizationId, conversationId),
  );
}
