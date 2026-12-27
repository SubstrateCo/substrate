import {
  isReferenceEntityKind,
  referenceEntityKinds,
  referenceKindOf,
  referenceTokenPattern,
} from "@substrate/contracts/messaging/references";
import { recordTypes } from "@substrate/contracts/records";

import type { DatabaseExecutor } from "../../../core/executor";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { messageAgents, messagePeople, messageWorkLinks } from "./message-metadata";
import { messagingReferencePage } from "./messaging-references";

const unavailableOther = {
  person: "someone",
  agent: "an agent",
  channel: "a channel",
  thread: "a thread",
  message: "a message",
};
const entityToken = new RegExp(`@\\[(${referenceEntityKinds.join("|")}):`, "i");

/** The neutral words for a reference the reader cannot open, such as "a task". */
function unavailable(text: string) {
  const kind = referenceKindOf(text);
  if (!kind) return "a reference";
  if (!isReferenceEntityKind(kind)) return unavailableOther[kind];
  const noun = recordTypes[kind].label.toLowerCase();
  return `${/^[aeiou]/.test(noun) ? "an" : "a"} ${noun}`;
}

/**
 * One line of plain text for a list row. References become the given labels or a neutral word,
 * and light Markdown is dropped. `labels` keys are `kind:id` in lower case.
 */
export function excerptText(body: string, labels: ReadonlyMap<string, string>, length = 160) {
  const text = body
    .replace(referenceTokenPattern, (_, kind: string, id: string) => {
      const key = `${kind.toLowerCase()}:${id.toLowerCase()}`;
      return labels.get(key) ?? unavailable(kind);
    })
    .replace(/```[^\n]*\n?/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= length) return text;
  const cut = text.slice(0, length - 1);
  const word = cut.replace(/\s+\S*$/, "");
  return `${word.length > length / 2 ? word : cut.trimEnd()}…`;
}

/**
 * Excerpts for messages the caller has already authorized. Each reference resolves with the
 * reader's current access; the rest read as neutral words. Queries run only for reference kinds
 * that appear in the bodies.
 */
export async function messageExcerpts(
  ctx: RepositoryContext,
  db: DatabaseExecutor,
  scope: SessionIdentity,
  messages: { id: string; body: string; conversationId: string }[],
  length?: number,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const ids = messages.map((message) => message.id);
  const bodies = messages.map((message) => message.body).join("\n");
  const byMessage = new Map(messages.map((message) => [message.id, new Map<string, string>()]));
  if (ids.length && entityToken.test(bodies))
    for (const [messageId, links] of await messageWorkLinks(ctx, ids))
      for (const link of links)
        byMessage.get(messageId)!.set(`${link.entityType}:${link.entityId}`, link.title);
  signal?.throwIfAborted();
  if (ids.length && /@\[(channel|thread):/i.test(bodies))
    for (const reference of await messagingReferencePage(db, scope, messages)) {
      if (reference.kind === "message") continue;
      const channel = reference.conversationName ? `#${reference.conversationName}` : "a channel";
      byMessage
        .get(reference.messageId)!
        .set(
          `${reference.kind}:${reference.id}`,
          reference.kind === "channel" ? channel : `a thread in ${channel}`,
        );
    }
  signal?.throwIfAborted();
  if (/@\[person:/i.test(bodies))
    for (const [messageId, people] of await messagePeople(db, scope, messages))
      for (const person of people)
        byMessage.get(messageId)!.set(`person:${person.id}`, `@${person.name}`);
  signal?.throwIfAborted();
  if (/@\[agent:/i.test(bodies))
    for (const [messageId, agents] of await messageAgents(db, scope, messages))
      for (const agent of agents)
        byMessage.get(messageId)!.set(`agent:${agent.id}`, `@${agent.name}`);
  signal?.throwIfAborted();
  return new Map(
    messages.map((message) => [
      message.id,
      excerptText(message.body, byMessage.get(message.id)!, length),
    ]),
  );
}
