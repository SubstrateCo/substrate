import { isDirectConversation, type ConversationKind } from "@substrate/contracts/messaging/input";

/**
 * Where a decision comes from, for an agent of either kind. A direct message is named by its kind:
 * its own name is the other side's, which the row already shows. `label` stands alone in a row;
 * `text` is the link to it.
 */
export function conversationPlace(kind: ConversationKind, name: string) {
  if (isDirectConversation(kind)) return { label: "Direct message", text: "Direct message" };
  return { label: name, text: `In ${name}` };
}
