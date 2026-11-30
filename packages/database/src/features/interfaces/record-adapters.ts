import type { RecordAdapters } from "../context/records/adapter";

export const interfaceRecordAdapters = {
  interface: { structure: [] },
} as const satisfies Partial<RecordAdapters>;
