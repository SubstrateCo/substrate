import type { Mood } from "@substrate/agent-avatars/config";
import type { PresenceState } from "@substrate/contracts/presence";

import type { ReactNode } from "react";

import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { ActorAvatar } from "@/components/people/actor-avatar";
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
  presence,
  inCall = false,
  level,
  remove,
  disabled = false,
  status,
  mood,
  actions,
}: {
  actor: ActorIdentity;
  meta?: ReactNode;
  presence?: PresenceState | "unknown";
  inCall?: boolean;
  level?: ReactNode;
  remove?: { label: string; icon?: ReactNode; onRemove: () => void };
  disabled?: boolean;
  status?: ReactNode;
  mood?: Mood;
  actions?: ReactNode;
}) {
  const { name } = actor;
  return (
    <Item asChild size="xs" className="group/row min-w-0 flex-nowrap">
      <li>
        <ItemMedia>
          <ActorAvatar actor={actor} presence={presence} mood={mood} />
        </ItemMedia>
        <ItemContent className="min-w-0">
          <ItemTitle className="max-w-full min-w-0">
            <span className="truncate" title={actorLabel(actor)}>
              {name}
            </span>
            {inCall && <CallMark />}
          </ItemTitle>
          {meta && (
            <ItemDescription>
              <span className="block truncate">{meta}</span>
            </ItemDescription>
          )}
          {status && <div className="flex min-w-0 items-center">{status}</div>}
        </ItemContent>
        {(level !== undefined || remove || actions) && (
          <ItemActions>
            {actions}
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
            ) : null}
            {!remove && level !== undefined && <span aria-hidden="true" className="w-7 shrink-0" />}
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
