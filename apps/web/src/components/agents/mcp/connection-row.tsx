import type { McpConnectionView } from "@substrate/contracts/harness-runtime";

import { ConnectionBadge } from "./connection-badge";
import {
  catalogEntryOf,
  connectionDetail,
  connectionStatus,
  needsSignIn,
  usesOAuth,
} from "./connection-labels";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Tag } from "@/components/feedback/badges/tag";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Ellipsis, LogIn, LogOut, Pencil, PlugZap, Trash2, Unplug } from "lucide-react";

export interface ConnectionRowActions {
  onSignIn: (view: McpConnectionView) => void;
  onUse: (view: McpConnectionView) => void;
  onStopUsing: (view: McpConnectionView) => void;
  onTest: (view: McpConnectionView) => void;
  onEdit: (view: McpConnectionView) => void;
  onSignOut: (view: McpConnectionView) => void;
  onDelete: (view: McpConnectionView) => void;
}

export function ConnectionRow({
  view,
  logo,
  used,
  busy,
  full,
  actions,
}: {
  view: McpConnectionView;
  /** The catalog entry's logo, for a server that names no icon of its own. */
  logo?: string;
  /** The agent uses this connection. */
  used: boolean;
  busy: boolean;
  /** The agent has the most connections it can use. */
  full: boolean;
  actions: ConnectionRowActions;
}) {
  const { connection } = view;
  const detail = connectionDetail(connection);
  const status = connectionStatus(view);
  const signIn = needsSignIn(view);
  return (
    <li>
      <Item className="flex-nowrap max-sm:flex-wrap">
        <ItemMedia>
          <ConnectionBadge
            entry={catalogEntryOf(connection)}
            transport={connection.transport}
            icon={view.icon ?? logo}
          />
        </ItemMedia>
        <ItemContent className="min-w-0 basis-48">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <ItemTitle className="max-w-full wrap-anywhere">{connection.name}</ItemTitle>
            {status && (
              <Tag tone={status.tone} size="sm">
                {status.label}
              </Tag>
            )}
          </div>
          <ItemDescription className="wrap-anywhere">
            {detail.kind} · <code className="text-xs">{detail.target}</code>
          </ItemDescription>
        </ItemContent>
        <ItemActions className="ml-auto">
          {used && signIn && (
            <Button
              type="button"
              size="sm"
              aria-label={`Sign in to ${connection.name}`}
              disabled={busy}
              onClick={() => actions.onSignIn(view)}
            >
              Sign in
            </Button>
          )}
          {!used && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label={`Use ${connection.name}`}
              disabled={busy || full}
              onClick={() => actions.onUse(view)}
            >
              Use
            </Button>
          )}
          <ConnectionMenu view={view} used={used} signIn={signIn} busy={busy} actions={actions} />
        </ItemActions>
      </Item>
    </li>
  );
}

function ConnectionMenu({
  view,
  used,
  signIn,
  busy,
  actions,
}: {
  view: McpConnectionView;
  used: boolean;
  signIn: boolean;
  busy: boolean;
  actions: ConnectionRowActions;
}) {
  const label = `Actions for ${view.connection.name}`;
  const signedIn = usesOAuth(view.connection) && view.signIn === "signed-in";
  return (
    <DropdownMenu>
      <ActionTooltip label={label}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" disabled={busy} aria-label={label}>
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
      </ActionTooltip>
      <DropdownMenuContent align="end">
        {!used && signIn && (
          <DropdownMenuItem onSelect={() => actions.onSignIn(view)}>
            <LogIn />
            Sign in
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => actions.onTest(view)}>
          <PlugZap />
          Test connection
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => actions.onEdit(view)}>
          <Pencil />
          Edit
        </DropdownMenuItem>
        {signedIn && (
          <DropdownMenuItem onSelect={() => actions.onSignOut(view)}>
            <LogOut />
            Sign out
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        {used && (
          <DropdownMenuItem onSelect={() => actions.onStopUsing(view)}>
            <Unplug />
            Stop using with this agent
          </DropdownMenuItem>
        )}
        <DropdownMenuItem variant="destructive" onSelect={() => actions.onDelete(view)}>
          <Trash2 />
          Delete from this desktop
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
