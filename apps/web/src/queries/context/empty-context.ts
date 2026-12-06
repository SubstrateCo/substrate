import type { QueryClient } from "@tanstack/react-query";

/**
 * New messages this client appended to a history page that cannot have context yet. A message's
 * references, links, people and agents come from the tokens in its body, and every later link
 * sends a context change that names the message. So a new message without a token has none until
 * such a change names it, and a message page shows it as empty without asking the server.
 */
interface Known {
  empty: Set<string>;
  /** Messages a change named, also before they were appended. */
  changed: Set<string>;
}

const known = new WeakMap<QueryClient, Known>();
const kept = 500;

function knownOf(client: QueryClient) {
  let state = known.get(client);
  if (!state) {
    state = { empty: new Set(), changed: new Set() };
    known.set(client, state);
  }
  return state;
}

function add(set: Set<string>, id: string) {
  set.add(id);
  if (set.size > kept) set.delete(set.values().next().value!);
}

/** New messages, as the history page appended them. */
export function appendedMessages(client: QueryClient, messages: { id: string; body: string }[]) {
  const { empty, changed } = knownOf(client);
  for (const message of messages)
    if (!message.body.includes("@[") && !changed.has(message.id)) add(empty, message.id);
}

/**
 * A change to a message's context, or to every message's when it names none. Missed changes,
 * as after a reconnect, count as changes to every message.
 */
export function messageContextChanged(client: QueryClient, messageId?: string) {
  const { empty, changed } = knownOf(client);
  if (!messageId) return empty.clear();
  empty.delete(messageId);
  add(changed, messageId);
}

/**
 * Whether a first page load may show the message as empty, once: from then on its row is cached
 * with the page, and a change that names the message refetches that page.
 */
export function takeEmptyContext(client: QueryClient, messageId: string) {
  return knownOf(client).empty.delete(messageId);
}
