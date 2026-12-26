import type { ReactNode } from "react";

import { RelatedRecordRow } from "./related-record-row";
import { relationCaption } from "./relation-label";
import type { getRelatedContext } from "@/api/context/links";
import { recordRows } from "@/components/layout/record-section";
import { entityKinds } from "@/components/records/entity-kinds";

export type RecordRelation = NonNullable<
  Awaited<ReturnType<typeof getRelatedContext>>["links"]
>["items"][number];

export function RelatedRecords({
  records,
  renderActions,
  renderDescription,
}: {
  records: RecordRelation[];
  renderActions?: (record: RecordRelation) => ReactNode;
  renderDescription?: (record: RecordRelation) => ReactNode;
}) {
  const oneKind = records.every((record) => record.entityType === records[0]?.entityType);
  return (
    <ul className={recordRows}>
      {records.map((record) => {
        const kind = entityKinds[record.entityType];
        const tools = renderActions?.(record);
        const caption = renderDescription?.(record) ?? relationCaption(record, kind.label, oneKind);
        return (
          <RelatedRecordRow
            key={`${record.entityType}:${record.entityId}:${record.relation}:${record.fieldId ?? ""}:${record.direction}`}
            target={record}
            title={record.title}
            archived={record.archived}
            caption={caption}
            description={record.description}
            note={record.note}
            actions={tools}
          />
        );
      })}
    </ul>
  );
}
