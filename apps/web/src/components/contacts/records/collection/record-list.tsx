import { useId, type KeyboardEvent } from "react";

import { singularLabels, type ContactKind } from "../record-kinds";
import { useRecordFields } from "../use-record-fields";
import { Pager, type PagerProps } from "@/components/data-table/pagination/table-pagination";
import { ContentNotice } from "@/components/feedback/content-notice";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { IntentLink } from "@/components/links/intent-link";
import { PersonAvatar } from "@/components/people/person-avatar";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Item, ItemContent, ItemMedia, ItemTitle } from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { desktopPlatform } from "@/lib/desktop/bridges";
import { cn } from "cn";
import { Building2, Plus, Users } from "lucide-react";

export type ContactListRow = {
  entityId: string;
  name: string;
  description?: string | null;
};

function groupLetter(name: string) {
  const first = name
    .trim()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .charAt(0)
    .toUpperCase();
  return /^[A-Z]$/.test(first) ? first : "#";
}

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  const command = event.ctrlKey || event.metaKey;
  if (event.altKey || command || event.shiftKey) return;
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const links = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>("[data-contact-row]")];
  const index = links.findIndex((link) => link === event.target);
  if (index === -1) return;
  event.preventDefault();
  let next = index;
  if (event.key === "ArrowDown") next = Math.min(index + 1, links.length - 1);
  if (event.key === "ArrowUp") next = Math.max(index - 1, 0);
  if (event.key === "Home") next = 0;
  if (event.key === "End") next = links.length - 1;
  links[next]?.focus();
}

// Electron on macOS can show blank tiles for a frame on large wheel jumps.
// Scroll by the same distance on the main thread so the new rows paint first.
function syncLargeWheelSteps(list: HTMLDivElement | null) {
  if (!list || desktopPlatform() !== "darwin") return;
  const onWheel = (event: WheelEvent) => {
    const modified = event.ctrlKey || event.metaKey || event.altKey || event.shiftKey;
    if (modified || !event.cancelable || event.defaultPrevented) return;
    if (event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL || event.deltaX !== 0) return;
    if (Math.abs(event.deltaY) < list.clientHeight / 2) return;
    event.preventDefault();
    list.scrollBy({ top: event.deltaY, behavior: "instant" });
  };
  list.addEventListener("wheel", onWheel, { passive: false });
  return () => list.removeEventListener("wheel", onWheel);
}

export function RecordList({
  kind,
  rows,
  selectedId,
  loading = false,
  fetching = false,
  pagination,
  filtered = false,
  archived = false,
  onCreate,
}: {
  kind: ContactKind;
  rows: ContactListRow[];
  selectedId?: string;
  loading?: boolean;
  fetching?: boolean;
  pagination?: PagerProps;
  filtered?: boolean;
  archived?: boolean;
  onCreate?: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const fields = useRecordFields(singularLabels[kind]);
  const showDetail = kind === "contacts" || fields.read("domain");
  const groupId = useId();
  const groups = Map.groupBy(rows, (row) => groupLetter(row.name));
  if (loading)
    return (
      <div role="status" aria-label={`Loading ${kind}`} className="space-y-6 px-2 py-4">
        {[0, 1, 2, 3, 4, 5].map((key) => (
          <div key={key} aria-hidden="true" className="flex items-center gap-2">
            <PersonAvatar size="md" />
            <SkeletonText width="10rem" />
          </div>
        ))}
      </div>
    );
  if (!rows.length && pagination?.canPrevious)
    return (
      <>
        <ContentNotice title={`No more ${kind}`} />
        <Pager {...pagination} />
      </>
    );
  if (!rows.length) {
    const title = archived ? `No archived ${kind}` : `No ${kind} found`;
    const description =
      kind === "contacts"
        ? "Keep the people you work with in one place."
        : "Keep your companies and their people connected.";
    return (
      <ContentNotice
        icon={kind === "companies" ? Building2 : Users}
        title={filtered ? title : `No ${kind} yet`}
        description={filtered ? "Try a different search or filter." : description}
        action={
          !filtered &&
          onCreate && (
            <Button onClick={onCreate}>
              <Plus aria-hidden="true" />
              New {singularLabels[kind]}
            </Button>
          )
        }
      />
    );
  }
  return (
    <>
      <div
        ref={syncLargeWheelSteps}
        aria-label={kind === "contacts" ? "People" : "Companies"}
        aria-busy={fetching}
        onKeyDown={moveFocus}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        {[...groups].map(([letter, group]) => (
          <section key={letter} aria-labelledby={`${groupId}-${letter}`}>
            <div className="sticky top-0 z-10 border-b bg-surface px-3 py-2">
              <Heading id={`${groupId}-${letter}`} level={2} variant="label">
                {letter}
              </Heading>
            </div>
            <ul className="space-y-0.5 py-1">
              {group.map((row) => (
                <li key={row.entityId}>
                  <Item asChild size="xs" wrap="never" mediaAlignment="center">
                    <IntentLink
                      intent={{ organizationId, kind: singularLabels[kind], id: row.entityId }}
                      to="/contacts"
                      search={(previous) => ({
                        ...previous,
                        workspaceId: organizationId,
                        section: kind === "contacts" ? "people" : "companies",
                        recordId: row.entityId,
                      })}
                      resetScroll={false}
                      aria-label={row.name}
                      aria-current={selectedId === row.entityId ? "true" : undefined}
                      data-contact-row={row.entityId}
                      className={cn(
                        selectedId === row.entityId &&
                          "bg-row-selected text-row-selected-foreground",
                      )}
                    >
                      <ItemMedia>
                        {kind === "contacts" ? (
                          // Keep each blended border from creating a pane-sized layer.
                          <PersonAvatar name={row.name} size="md" className="isolate" />
                        ) : (
                          <span className="flex size-8 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                            <Building2 aria-hidden="true" className="size-4" />
                          </span>
                        )}
                      </ItemMedia>
                      <ItemContent>
                        <ItemTitle>
                          <span className="truncate">{row.name}</span>
                        </ItemTitle>
                        {showDetail && row.description && (
                          <p className="truncate text-xs text-muted-foreground">
                            {row.description}
                          </p>
                        )}
                      </ItemContent>
                    </IntentLink>
                  </Item>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {pagination && (
        <div className="shrink-0 border-t px-2 py-3">
          <Pager {...pagination} />
        </div>
      )}
    </>
  );
}
