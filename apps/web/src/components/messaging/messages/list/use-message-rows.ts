import { useState } from "react";

type Row = { id: string };
type RowState = { previousId: string | undefined; arriving: boolean };
type Snapshot = {
  messages: readonly Row[];
  conversationId: string;
  watching: boolean;
  rows: Map<string, RowState>;
};

/** Observe IDs at the list boundary, not message timestamps or author kinds. */
export function useMessageRows(
  messages: readonly Row[],
  conversationId: string,
  watching: boolean,
) {
  const [observed, setObserved] = useState(() => snapshot(messages, conversationId, watching));
  if (
    observed.messages === messages &&
    observed.conversationId === conversationId &&
    observed.watching === watching
  )
    return observed.rows;
  const next = snapshot(messages, conversationId, watching, observed);
  setObserved(next);
  return next.rows;
}

function snapshot(
  messages: readonly Row[],
  conversationId: string,
  watching: boolean,
  previous?: Snapshot,
): Snapshot {
  const canArrive = previous?.conversationId === conversationId && previous.watching && watching;
  const lastId = previous?.messages.at(-1)?.id;
  // Prepending history and replacing a window are not arrivals. A rolling latest page can
  // drop its oldest rows, but must still contain the previous tail before any new arrival.
  let afterTail = lastId === undefined;
  const rows = new Map<string, RowState>();
  for (const [index, message] of messages.entries()) {
    rows.set(message.id, {
      previousId: messages[index - 1]?.id,
      arriving: !!canArrive && afterTail && !previous!.rows.has(message.id),
    });
    if (message.id === lastId) afterTail = true;
  }
  return { messages, conversationId, watching, rows };
}
