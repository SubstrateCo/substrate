import type { MemoryEntry } from "@substrate/contracts/agent-work";

import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { GroupTitle } from "@/components/layout/settings-section";
import { Timestamp } from "@/components/time/timestamp";
import { Item, ItemActions, ItemContent } from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import type { groupMemories } from "@/lib/agent-work/memory";
import { Brain, Laptop, LockKeyhole, Pencil, Trash2 } from "lucide-react";

export function MemoryLoading() {
  return (
    <div role="status" aria-label="Loading memory" className="grid gap-4">
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-20 w-full" />
    </div>
  );
}

export function AgentMemoryView({
  available,
  device,
  loading,
  error,
  loaded,
  groups,
  onRetry,
  onEdit,
  onDelete,
}: {
  available: boolean;
  device?: string;
  loading: boolean;
  error: Error | null;
  loaded: boolean;
  groups: ReturnType<typeof groupMemories>;
  onRetry: () => void;
  onEdit: (entry: MemoryEntry) => void;
  onDelete: (entry: MemoryEntry) => void;
}) {
  if (loading && !loaded) return <MemoryLoading />;
  if (error && !loaded)
    return <ErrorState variant="compact" title="Couldn't load memory" onRetry={onRetry} />;
  if (!available)
    return (
      <ContentNotice
        variant="compact"
        icon={Laptop}
        title={device ? `Memory is stored on ${device}` : "Memory is stored on its home desktop"}
        description={
          device
            ? `Open Substrate on ${device} to see and edit its memory.`
            : "Open the desktop app that runs this agent to see and edit its memory."
        }
      />
    );
  return (
    <div className="grid min-w-0 gap-6">
      {error && <StaleNotice title="Couldn't refresh memory" onRetry={onRetry} />}
      {groups.length === 0 ? (
        <ContentNotice
          variant="compact"
          icon={Brain}
          title="No memory yet"
          description="What this agent learns about you and its work will appear here."
        />
      ) : (
        groups.map((group) => (
          <section key={group.key} aria-label={group.title} className="grid min-w-0 gap-2">
            <GroupTitle title={group.title} />
            <ul className="divide-y">
              {group.entries.map((entry) => (
                <Item key={entry.id} asChild className="group/row">
                  <li>
                    <ItemContent>
                      <p className="text-sm wrap-anywhere whitespace-pre-wrap">{entry.text}</p>
                      {entry.originPrivate && (
                        <div className="grid gap-1">
                          <Tag
                            size="sm"
                            icon={<LockKeyhole aria-hidden="true" />}
                            className="w-fit"
                          >
                            Private
                          </Tag>
                          <p className="text-xs text-muted-foreground">
                            Uses private context. The agent does not quote it where other people can
                            read.
                          </p>
                        </div>
                      )}
                      {entry.expiresAt && (
                        <p className="text-xs text-muted-foreground">
                          Expires <Timestamp value={entry.expiresAt} format="datetime" />
                        </p>
                      )}
                    </ItemContent>
                    <ItemActions className="self-start">
                      <RowActions label="Memory actions">
                        <RowAction label="Edit memory" onClick={() => onEdit(entry)}>
                          <Pencil />
                        </RowAction>
                        <RowAction
                          label="Delete memory"
                          destructive
                          onClick={() => onDelete(entry)}
                        >
                          <Trash2 />
                        </RowAction>
                      </RowActions>
                    </ItemActions>
                  </li>
                </Item>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
