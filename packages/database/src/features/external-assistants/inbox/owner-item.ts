import { ownerInboxReasons } from "@substrate/contracts/external-assistants";

import type { DatabaseExecutor } from "../../../core/executor";
import { ValidationError } from "../../../errors";
import type { ExternalAssistantIdentity } from "../identity/repository";
import { externalInboxItems } from "./inbox.schema";
import { and, eq } from "drizzle-orm";

type Item = Pick<typeof externalInboxItems.$inferSelect, "id" | "reason" | "state">;

const ownerItemNeeded = (operation: string) =>
  `${operation} runs only for your owner's own request. Pass itemId: the ID of the open inbox item from your owner that asks for it, from get_inbox. Its reason must be one of ${ownerInboxReasons.join(", ")}, and you must not have handled it yet. A subscription item does not count. If no such item asks for this, tell your owner to do it in Substrate.`;

/**
 * The item rule, an assistant's interactive turn: a call that shares access or creates a place
 * runs only for an open item of this assistant that its owner's own action created. The owner's
 * request is then the approval, as an interactive turn's is for an agent; a subscription item
 * carries other people's activity and is background work.
 *
 * Open means not handled, as a turn is live until it ends. The server cannot end an assistant's
 * work as it ends a turn, so an item that the assistant never marks handled stays usable: the
 * assistant ends it with reply or acknowledge_item.
 */
export function checkOwnerItem(item: Item | null | undefined, operation: string): string {
  if (!item || !ownerInboxReasons.includes(item.reason) || item.state === "handled")
    throw new ValidationError(ownerItemNeeded(operation));
  return item.id;
}

/** checkOwnerItem for an item named by ID. 1 read by primary key, none without an ID. */
export async function requireOwnerItem(
  db: DatabaseExecutor,
  assistant: Pick<ExternalAssistantIdentity, "assistantId">,
  itemId: string | undefined,
  operation: string,
): Promise<string> {
  if (!itemId) return checkOwnerItem(null, operation);
  const [item] = await db
    .select({
      id: externalInboxItems.id,
      reason: externalInboxItems.reason,
      state: externalInboxItems.state,
    })
    .from(externalInboxItems)
    .where(
      and(
        eq(externalInboxItems.id, itemId),
        eq(externalInboxItems.assistantId, assistant.assistantId),
      ),
    );
  return checkOwnerItem(item, operation);
}
