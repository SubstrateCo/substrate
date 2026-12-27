import type { LibraryRecord } from "@substrate/contracts/files/library";

import { useQueries } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useEffect, useState } from "react";

import { fileIcon, fileLink } from "./file-presentation";
import { fileShortcutPage, toggleFileStar, visitFile } from "./file-shortcut-state";
import { ContentNotice } from "@/components/feedback/content-notice";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Heading } from "@/components/ui/heading";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { preferences, usePreference } from "@/lib/device-preferences";
import { fileRecordOptions } from "@/queries/files/library";
import { ChevronDown, ChevronRight, Clock, Star } from "lucide-react";

// oxlint-disable-next-line react/only-export-components -- The Files integration API exposes this hook beside its shortcut components.
export function useRecentFile(recordId?: string) {
  const { userId, organizationId } = useWorkspaceScope();
  useEffect(() => {
    if (!recordId) return;
    const preference = preferences.recentFiles({ userId, organizationId });
    preference.write(visitFile(preference.read(), recordId));
  }, [recordId, userId, organizationId]);
}

export function FileStarMenuItem({ item }: { item: LibraryRecord }) {
  const scope = useWorkspaceScope();
  const preference = preferences.starredFiles(scope);
  const starred = usePreference(preference).includes(item.entityId);
  return (
    <DropdownMenuItem
      onSelect={() => preference.write(toggleFileStar(preference.read(), item.entityId))}
    >
      <Star aria-hidden="true" />
      {starred ? "Unstar" : "Star"}
    </DropdownMenuItem>
  );
}

export function FileShortcuts({ onNavigate }: { onNavigate?: () => void }) {
  const scope = useWorkspaceScope();
  const recent = usePreference(preferences.recentFiles(scope));
  const starred = usePreference(preferences.starredFiles(scope));
  const preference = preferences.fileShortcutSections(scope);
  const collapsed = usePreference(preference);
  return (
    <div className="space-y-2">
      {(
        [
          { key: "starred", label: "Starred", ids: starred, icon: Star },
          { key: "recent", label: "Recent", ids: recent, icon: Clock },
        ] as const
      ).map(({ key, label, ids, icon: Icon }) => {
        const open = collapsed[key] === false;
        return (
          <Collapsible
            key={`${scope.userId}:${scope.organizationId}:${key}`}
            open={open}
            onOpenChange={(next) => preference.write({ ...preference.read(), [key]: !next })}
          >
            <Heading level={2} variant="label">
              <CollapsibleTrigger asChild>
                <Button variant="disclosure" size="xs" touchTarget="medium">
                  <Icon aria-hidden="true" />
                  {label}
                  {open ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                </Button>
              </CollapsibleTrigger>
            </Heading>
            <CollapsibleContent>
              {open && (
                <ShortcutPages
                  organizationId={scope.organizationId}
                  ids={ids}
                  label={label}
                  onNavigate={onNavigate}
                />
              )}
            </CollapsibleContent>
          </Collapsible>
        );
      })}
    </div>
  );
}

function ShortcutPages({
  organizationId,
  ids,
  label,
  onNavigate,
}: {
  organizationId: string;
  ids: string[];
  label: string;
  onNavigate?: () => void;
}) {
  const [requestedPage, setPage] = useState(0);
  const { ids: visible, page, pages } = fileShortcutPage(ids, requestedPage);
  return (
    <div className="space-y-2">
      <ShortcutRecords
        key={visible.join(":")}
        organizationId={organizationId}
        ids={visible}
        label={label}
        onNavigate={onNavigate}
      />
      {pages > 1 && (
        <div
          role="group"
          aria-label={`${label} file pages`}
          className="flex items-center gap-2 px-2"
        >
          <Button
            variant="ghost"
            size="xs"
            touchTarget="medium"
            aria-label={`Previous ${label.toLowerCase()} files`}
            disabled={page === 0}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </Button>
          <Button
            variant="ghost"
            size="xs"
            touchTarget="medium"
            aria-label={`Next ${label.toLowerCase()} files`}
            disabled={page >= pages - 1}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </div>
  );
}

function ShortcutRecords({
  organizationId,
  ids,
  label,
  onNavigate,
}: {
  organizationId: string;
  ids: string[];
  label: string;
  onNavigate?: () => void;
}) {
  const queries = useQueries({
    queries: ids.map((id) => ({
      ...fileRecordOptions(organizationId, id),
      refetchOnMount: "always" as const,
    })),
  });
  // Recheck access on every expansion. Never paint cached metadata before that check.
  const records = queries.flatMap((query) =>
    query.isSuccess && query.isFetchedAfterMount && !query.isFetching ? [query.data] : [],
  );
  const loading = queries.some((query) => query.isFetching);
  return (
    <nav aria-label={`${label} files`}>
      <ul className="flex flex-col gap-0.5">
        {records.map((item) => {
          const Icon = fileIcon(item);
          return (
            <li key={item.entityId} className="grid grid-cols-1">
              <Button asChild variant="sidebar" touchTarget="medium">
                <Link {...fileLink(organizationId, item)} onClick={onNavigate}>
                  <Icon aria-hidden="true" />
                  <span className="truncate">{item.name}</span>
                </Link>
              </Button>
            </li>
          );
        })}
      </ul>
      {!records.length && (
        <ContentNotice variant="inline" title={loading ? "Loading files…" : "No available files"} />
      )}
    </nav>
  );
}
