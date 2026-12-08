import type { PresenceState } from "@substrate/contracts/presence";

import type { ReactNode } from "react";

import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { ActorAvatar, ActorKindTag } from "@/components/people/actor-avatar";
import { CallMark } from "@/components/presence/call-mark";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { actorLabel, type ActorIdentity } from "@/lib/actors/identity";
import { UserMinus } from "lucide-react";

/**
 * One person or agent in a list of people with access or membership. The trailing `level` is the
 * access level or a control that changes it; `remove` adds a row action that ends it.
 */
export function PersonRow({
  actor,
  meta,
  you = false,
  presence,
  inCall = false,
  level,
  remove,
  disabled = false,
}: {
  actor: ActorIdentity;
  meta?: ReactNode;
  you?: boolean;
  presence?: PresenceState | "unknown";
  inCall?: boolean;
  level?: ReactNode;
  remove?: { label: string; icon?: ReactNode; onRemove: () => void };
  disabled?: boolean;
}) {
  const { name } = actor;
  return (
    <Item asChild size="xs" className="group/row min-w-0 flex-nowrap">
      <li>
        <ItemMedia>
          <ActorAvatar actor={actor} presence={presence} />
        </ItemMedia>
        <ItemContent className="min-w-0">
          <ItemTitle className="max-w-full min-w-0">
            <span className="truncate" title={actorLabel(actor)}>
              {name}
              {you && <span className="font-normal text-muted-foreground"> (you)</span>}
            </span>
            {inCall && <CallMark />}
            <ActorKindTag actor={actor} size="sm" className="shrink-0" />
          </ItemTitle>
          {meta && (
            <ItemDescription>
              <span className="block truncate">{meta}</span>
            </ItemDescription>
          )}
        </ItemContent>
        {(level !== undefined || remove) && (
          <ItemActions>
            {level !== undefined && <div className="w-30 shrink-0">{level}</div>}
            {remove ? (
              <RowActions label={`Actions for ${name}`}>
                <RowAction
                  label={remove.label}
                  destructive
                  disabled={disabled}
                  onClick={remove.onRemove}
                >
                  {remove.icon ?? <UserMinus aria-hidden="true" />}
                </RowAction>
              </RowActions>
            ) : (
              <span aria-hidden="true" className="w-7 shrink-0" />
            )}
          </ItemActions>
        )}
      </li>
    </Item>
  );
}

/** A level that the viewer cannot change, aligned with the level controls of other rows. */
export function PersonLevel({ children }: { children: ReactNode }) {
  return <span className="block truncate px-2.5 text-sm text-muted-foreground">{children}</span>;
}
