import type {
  conversationInput,
  editMessageInput,
  messageInput,
  messageTargetInput,
  moveThreadInput,
  removeMemberInput,
} from "@substrate/contracts/messaging/input";

import { result, type WorkspaceClient } from "./api";
import { appOrigin } from "./environment";
import { expect } from "@playwright/test";
import type { z } from "zod";

type Inputs = {
  conversations: typeof conversationInput;
  messages: typeof messageInput;
  "messages/edit": typeof editMessageInput;
  "messages/delete": typeof messageTargetInput;
  "messages/move": typeof moveThreadInput;
  "members/remove": typeof removeMemberInput;
};
type MessagingMutation<K extends keyof Inputs = keyof Inputs> = K extends keyof Inputs
  ? Omit<z.input<Inputs[K]>, "organizationId">
  : never;

export type CreateEndpoint = "conversations" | "messages";
export type CreateInput = MessagingMutation<CreateEndpoint>;

export function writeMessaging<K extends keyof Inputs>(
  actor: WorkspaceClient,
  endpoint: K,
  input: MessagingMutation<K>,
) {
  return actor.request.post(`/api/v1/messaging/${endpoint}`, {
    headers: { origin: appOrigin },
    data: { organizationId: actor.organizationId, ...input },
  });
}

export async function createMessaging<T = { id: string }>(
  actor: WorkspaceClient,
  endpoint: keyof Inputs,
  input: MessagingMutation,
  status?: 200,
) {
  const response = await writeMessaging(actor, endpoint, input);
  if (status !== undefined)
    expect(response.status(), `${endpoint}: ${await response.text()}`).toBe(status);
  return result<T>(response);
}
