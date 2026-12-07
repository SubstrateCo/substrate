import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { relationCaption } from "./relation-label";
import type { getRelatedContext } from "@/api/context/links";
import { entityKinds } from "@/components/context/entity-kinds";
import { Tag } from "@/components/feedback/badges/tag";
import { RowActions } from "@/components/layout/actions/row-actions";
import { recordRows } from "@/components/layout/record-section";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordLink } from "@/lib/navigation/record-links";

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
  const { organizationId } = useWorkspaceScope();
  const oneKind = records.every((record) => record.entityType === records[0]?.entityType);
  return (
    <ul className={recordRows}>
      {records.map((record) => {
        const kind = entityKinds[record.entityType];
        const Icon = kind.icon;
        const tools = renderActions?.(record);
        const caption = renderDescription?.(record) ?? relationCaption(record, kind.label, oneKind);
        return (
          <li key={`${record.entityType}:${record.entityId}:${record.relation}`}>
            <Item size="xs" className="group/row">
              <ItemMedia>
                <Icon aria-hidden="true" className="size-3.5 text-muted-foreground" />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>
                  <Link
                    {...recordLink(organizationId, record)}
                    className="min-w-0 wrap-anywhere underline-offset-4 hover:underline"
                  >
                    {record.title}
                  </Link>
                  {record.archived && <Tag>Archived</Tag>}
                </ItemTitle>
                {caption && <ItemDescription>{caption}</ItemDescription>}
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
