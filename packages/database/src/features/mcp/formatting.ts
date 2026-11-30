import type { JsonValue } from "@substrate/contracts/harness-runtime";

/** The changes an update tool supplied, without the fields it left out. */
export function supplied<T extends { [field: string]: JsonValue | undefined }>(changes: T) {
  // SAFETY: removing undefined values leaves a subset of the same fields.
  return Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}

export function excerpt(body: string, maximum = 1000) {
  return body.length > maximum
    ? { text: body.slice(0, maximum), truncated: true }
    : { text: body, truncated: false };
}

export function iso(value: Date | string) {
  return new Date(value).toISOString();
}

export function messageRef(row: { id: string; conversationId: string; threadId: string | null }) {
  return {
    type: "message" as const,
    id: row.id,
    conversationId: row.conversationId,
    threadId: row.threadId,
  };
}
