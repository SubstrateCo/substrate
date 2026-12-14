import type { RecordAdapters } from "../context/records/adapter";

export const messagingRecordAdapters = {
  channel: { structure: [] },
} as const satisfies RecordAdapters<"channel">;
