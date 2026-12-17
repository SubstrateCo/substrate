import type { ReactNode } from "react";

import { relationCaption } from "./relation-label";
import type { getRelatedContext } from "@/api/context/links";
import { Tag } from "@/components/feedback/badges/tag";
import { RowActions } from "@/components/layout/actions/row-actions";
import { IntentLink } from "@/components/layout/navigation/intent-link";
import { recordRows } from "@/components/layout/record-section";
import { entityKinds } from "@/components/records/entity-kinds";
import { Item, ItemActions, ItemContent, ItemMedia, ItemTitle } from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordIntent, recordLink } from "@/lib/navigation/record-links";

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
          <li
            key={`${record.entityType}:${record.entityId}:${record.relation}`}
            className="group/row"
          >
            <Item size="xs">
              <ItemMedia>
                <Icon aria-hidden="true" className="size-3.5 text-muted-foreground" />
              </ItemMedia>
              {/* One line: the icon names the kind, so the caption only adds the relation. */}
              <ItemContent>
                <div className="flex min-w-0 items-baseline gap-2">
                  <ItemTitle>
                    <IntentLink
                      intent={recordIntent(organizationId, record)}
                      {...recordLink(organizationId, record)}
                      className="min-w-0 truncate underline-offset-4 hover:underline"
                    >
                      {record.title}
                    </IntentLink>
                    {record.archived && <Tag>Archived</Tag>}
                  </ItemTitle>
                  {caption && (
                    <span className="min-w-0 shrink truncate text-xs text-muted-foreground">
                      {caption}
                    </span>
                  )}
                </div>
              </ItemContent>
              {tools && (
                <div className="-my-1">
                  <ItemActions>
                    <RowActions label={`Actions for ${record.title}`}>{tools}</RowActions>
                  </ItemActions>
                </div>
              )}
            </Item>
          </li>
        );
      })}
    </ul>
  );
}
