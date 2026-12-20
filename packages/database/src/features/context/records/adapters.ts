import { recordTypes } from "@substrate/contracts/records";
import type { TaskStatus } from "@substrate/contracts/tasks";

import { extensionObjectKeys } from "../../../core/objects/extensions/definition";
import { calendarRecordAdapters } from "../../calendar/record-adapters";
import { contactRecordAdapters } from "../../contacts/record-adapters";
import { crmRecordAdapters } from "../../crm/record-adapters";
import { attachedFilesEdge, fileRecordAdapters } from "../../files/record-adapters";
import { interfaceRecordAdapters } from "../../interfaces/record-adapters";
import { messagingRecordAdapters } from "../../messaging/record-adapters";
import {
  extensionReferencesEdge,
  referencingExtensionsEdge,
} from "../../objects/extensions/record-adapters";
import { referencingRowsEdge, tableRecordAdapters } from "../../tables/record-adapters";
import { taskRecordAdapters } from "../../tasks/record-adapters";
import type {
  RecordAdapter,
  RecordAdapters,
  RecordAdapterType,
  RecordKey,
  StructureEdge,
} from "./adapter";
import { sql, type SQLWrapper } from "drizzle-orm";

/**
 * Each record type's adapter. A new entity type does not compile until its domain adds one.
 */
const recordAdapters = {
  ...taskRecordAdapters,
  ...contactRecordAdapters,
  ...crmRecordAdapters,
  ...calendarRecordAdapters,
  ...tableRecordAdapters,
  ...interfaceRecordAdapters,
  ...fileRecordAdapters,
  ...messagingRecordAdapters,
} as const satisfies RecordAdapters;

export function recordAdapter(type: RecordAdapterType): RecordAdapter {
  const adapter: RecordAdapter = recordAdapters[type];
  const structure: StructureEdge[] = [
    ...adapter.structure,
    referencingRowsEdge,
    referencingExtensionsEdge,
  ];
  const extensionKey = extensionObjectKeys.find((key) => key === type);
  if (extensionKey) structure.push(extensionReferencesEdge(extensionKey));
  if (recordTypes[type].attach) structure.push(attachedFilesEdge);
  return { ...adapter, structure };
}

/**
 * The status of a record whose type has one, such as a task's, for a row with the given entity
 * type and ID columns. Null for other types.
 */
export function recordStatus(record: RecordKey & { entityType: SQLWrapper }) {
  const cases = Object.entries(recordAdapters).flatMap(([type, adapter]: [string, RecordAdapter]) =>
    adapter.status ? [sql`WHEN ${type} THEN ${adapter.status(record)}`] : [],
  );
  if (!cases.length) return sql<TaskStatus | null>`NULL::text`;
  return sql<TaskStatus | null>`(CASE ${record.entityType}::text ${sql.join(cases, sql` `)} END)`;
}
