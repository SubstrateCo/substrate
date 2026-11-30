import type { ReactNode } from "react";

import { RecordRefProperty } from "./record-ref-property";
import { relationLabel } from "./relation-label";
import type { getRelatedContext } from "@/api/context/links";
import { entityKinds } from "@/components/context/entity-kinds";
import { Tag } from "@/components/feedback/tag";
import { recordRows } from "@/components/layout/record-section";
import { RowActions } from "@/components/layout/row-actions";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";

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
  return (
    <ul className={recordRows}>
      {records.map((record) => {
        const Icon = entityKinds[record.entityType].icon;
        const tools = renderActions?.(record);
        return (
          <li key={`${record.entityType}:${record.entityId}:${record.relation}`}>
            <Item size="xs" className="group/row">
              <ItemMedia>
                <Icon aria-hidden="true" className="size-3.5 text-muted-foreground" />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>
                  <RecordRefProperty record={record} />
                  {record.archived && <Tag>Archived</Tag>}
                </ItemTitle>
                <ItemDescription>
                  {renderDescription?.(record) ?? relationLabel(record.relation, record.direction)}
                </ItemDescription>
              </ItemContent>
              {tools && (
                <ItemActions>
                  <RowActions label={`Actions for ${record.title}`}>{tools}</RowActions>
                </ItemActions>
              )}
            </Item>
          </li>
        );
      })}
    </ul>
  );
}
