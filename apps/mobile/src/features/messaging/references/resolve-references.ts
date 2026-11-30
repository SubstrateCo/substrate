import type { ReferenceKind } from "@substrate/contracts/messaging/references";

import type { LinkedWork, MessageContext, MessagingConversationTarget } from "../types";
import { referenceKey } from "./reference-tokens";
import { recordTargetFor, type RecordTarget } from "@/lib/navigation";

type ReferenceDestination =
  | { type: "record"; target: RecordTarget }
  | { type: "conversation"; target: MessagingConversationTarget }
  | { type: "profile"; actorId: string };

export type ResolvedReference = {
  kind: ReferenceKind;
  id: string;
  label: string;
  destination?: ReferenceDestination;
};

export function linkedWorkTarget(link: LinkedWork): RecordTarget | undefined {
  return recordTargetFor(link.entityType, link.entityId, link.location) ?? undefined;
}

export function resolveReferences(context: MessageContext | undefined) {
  const resolved = new Map<string, ResolvedReference>();
  if (!context) return resolved;
  const add = (reference: ResolvedReference) =>
    resolved.set(referenceKey(reference.kind, reference.id), reference);
  for (const item of context.messaging) {
    const target: MessagingConversationTarget = { conversationId: item.conversationId };
    if (item.threadId) target.threadId = item.threadId;
    add({
      kind: item.kind,
      id: item.id,
      label: item.title,
      destination: { type: "conversation", target },
    });
  }
  for (const link of context.links) {
    const target = linkedWorkTarget(link);
    add({
      kind: link.entityType,
      id: link.entityId,
      label: link.title,
      destination: target && { type: "record", target },
    });
  }
  for (const person of context.people)
    add({
      kind: "person",
      id: person.id,
      label: person.name,
      destination: { type: "profile", actorId: person.id },
    });
  for (const agent of context.agents)
    add({
      kind: "agent",
      id: agent.id,
      label: agent.name,
      destination: { type: "profile", actorId: agent.id },
    });
  return resolved;
}

export function referenceLabels(resolved: Map<string, ResolvedReference>) {
  return Object.fromEntries([...resolved].map(([key, reference]) => [key, reference.label]));
}
