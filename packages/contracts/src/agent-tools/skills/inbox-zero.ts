import type { HarnessSkill } from "../../harness-runtime/local.ts";

export const inboxZeroSkill: HarnessSkill = {
  id: "substrate-inbox-zero",
  name: "substrate-inbox-zero",
  description:
    "Use to read or configure your owner's personal Inbox Zero queue, not event-delivery subscriptions.",
  content: `# Personal Inbox Zero

Use list_inbox_zero to read your owner's current queue, counts and source settings. Follow nextCursor for more items. This is a passive personal view. Reading it does not mark work done, deliver events or wake an agent. Subscriptions deliver events and authorize agent wakes; changing one does not configure the other.

Each item belongs to its first matching enabled source. Put specific scopes before broad ones so the broad source does not absorb their items.

Only a current owner request authorizes configure_inbox_zero. Read the config first. Send requestId, its revision, defaultView and the complete sources list. Preserve unrelated sources and stable source IDs. Removing a source removes it only from this view; it does not delete its records or change subscriptions. After a revision conflict, read again and reconsider the change.

Act on the original work with its existing tools. For a thread the owner calls done, use update_threads with its message ID; settlement affects everyone, not just this queue, and can complete work whose main discussion is that thread. For other work, use its app's existing completion tool. Do not remove a source or mark unrelated work done just to clear the queue.`,
};
