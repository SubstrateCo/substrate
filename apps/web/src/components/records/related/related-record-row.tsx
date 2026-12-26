import type { ReactNode } from "react";

import { Tag } from "@/components/feedback/badges/tag";
import { RowActions } from "@/components/layout/actions/row-actions";
import { IntentLink } from "@/components/links/intent-link";
import { entityKinds } from "@/components/records/entity-kinds";
import { Item, ItemActions, ItemContent, ItemMedia, ItemTitle } from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordIntent, recordLink, type RecordTarget } from "@/lib/navigation/record-links";

export function RelatedRecordRow({
  target,
  title,
  archived,
  caption,
  description,
  note,
  actions,
}: {
  target: RecordTarget;
  title: string;
  archived?: boolean;
  caption?: ReactNode;
  description?: string;
  note?: string;
  actions?: ReactNode;
}) {
  const { organizationId } = useWorkspaceScope();
  const Icon = entityKinds[target.entityType].icon;
  return (
    <li className="group/row">
      <Item size="xs">
        <ItemMedia>
          <Icon aria-hidden="true" className="size-3.5 text-muted-foreground" />
        </ItemMedia>
        <ItemContent>
          <div className="flex min-w-0 items-baseline gap-2">
            <ItemTitle>
              <IntentLink
                intent={recordIntent(organizationId, target)}
                {...recordLink(organizationId, target)}
                className="min-w-0 truncate underline-offset-4 hover:underline"
              >
                {title}
              </IntentLink>
              {archived && <Tag>Archived</Tag>}
            </ItemTitle>
            {caption && (
              <span
                title={description}
                className="min-w-0 shrink truncate text-xs text-muted-foreground"
              >
                {caption}
              </span>
            )}
          </div>
          {note && <p className="text-sm whitespace-pre-wrap">{note}</p>}
        </ItemContent>
        {actions && (
          <div className="-my-1">
            <ItemActions>
              <RowActions label={`Actions for ${title}`}>{actions}</RowActions>
            </ItemActions>
          </div>
        )}
      </Item>
    </li>
  );
}
