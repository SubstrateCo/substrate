import type { LibraryRecord } from "@substrate/contracts/files/library";

import { createElement, type ComponentProps, type ReactNode } from "react";

import { fileIcon, fileLink, hasThumbnail } from "./file-presentation";
import { FileVideoLink } from "./file-video-link";
import { fileImageUrl } from "@/api/files/library";
import { Pager, type PagerProps } from "@/components/data-table/pagination/table-pagination";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { RowActions } from "@/components/layout/actions/row-actions";
import { BoardCard, boardCardTarget } from "@/components/layout/board";
import { IntentLink } from "@/components/links/intent-link";
import { Timestamp } from "@/components/time/timestamp";
import { Image } from "@/components/ui/image";
import { Skeleton } from "@/components/ui/skeleton";
import { useDelayedLoading } from "@/hooks/timing/use-delayed-loading";
import { formatFileSize } from "@/lib/files/format-size";
import { recordIntent } from "@/lib/navigation/record-links";
import { cn } from "cn";

const grid = "grid grid-cols-2 gap-3 @xl:grid-cols-3 @3xl:grid-cols-4 @6xl:grid-cols-5";
const errorTitle = "Couldn’t load results";

/** Files and folders as tiles. Image files show a preview of their content. */
export function FilesGrid({
  organizationId,
  items,
  loading,
  error,
  onRetry,
  empty,
  pager,
  actions,
}: {
  organizationId: string;
  items: LibraryRecord[];
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  empty: ComponentProps<typeof ContentNotice>;
  pager?: PagerProps;
  actions: (item: LibraryRecord) => ReactNode;
}) {
  const initialLoading = loading && !items.length && !error;
  const showLoading = useDelayedLoading(initialLoading);
  let results: ReactNode;
  if (initialLoading)
    results = showLoading && (
      <ul aria-hidden="true" className={grid}>
        {Array.from({ length: 8 }, (_, index) => (
          <li key={index} className="flex flex-col gap-2 rounded-lg border p-3">
            <div className="aspect-4/3 w-full">
              <Skeleton />
            </div>
            <div className="h-4 w-2/3">
              <Skeleton />
            </div>
          </li>
        ))}
      </ul>
    );
  else if (!items.length)
    results = error ? (
      <ErrorState title={errorTitle} onRetry={onRetry} />
    ) : (
      <ContentNotice {...empty} />
    );
  else
    results = (
      <ul aria-label="Files" aria-busy={loading} className={grid}>
        {items.map((item) => (
          <FileTile
            key={item.entityId}
            organizationId={organizationId}
            item={item}
            actions={actions(item)}
          />
        ))}
      </ul>
    );
  return (
    <div className="@container flex min-w-0 flex-1 flex-col gap-3">
      {loading && (
        <span role="status" className="sr-only">
          Loading
        </span>
      )}
      {!!error && !!items.length && (
        <ErrorState variant="compact" title={errorTitle} onRetry={onRetry} />
      )}
      {results}
      {pager && <Pager {...pager} />}
    </div>
  );
}

function FileTile({
  organizationId,
  item,
  actions,
}: {
  organizationId: string;
  item: LibraryRecord;
  actions: ReactNode;
}) {
  const icon = (className: string) =>
    createElement(fileIcon(item), { "aria-hidden": true, className });
  return (
    <BoardCard>
      <div className="flex aspect-4/3 items-center justify-center overflow-hidden rounded-md bg-inset text-muted-foreground">
        {hasThumbnail(item) ? (
          <Image
            src={fileImageUrl(organizationId, item.entityId, item.updatedAt)}
            alt=""
            layout="fill"
            fit="cover"
            fallback={icon("size-8")}
          />
        ) : (
          <FileVideoLink organizationId={organizationId} item={item} tile>
            {icon("size-8")}
          </FileVideoLink>
        )}
      </div>
      <div className="flex min-w-0 items-center gap-2">
        {icon("size-4 shrink-0 text-muted-foreground")}
        <IntentLink
          {...fileLink(organizationId, item)}
          intent={recordIntent(organizationId, item)}
          className={cn(boardCardTarget, "truncate")}
        >
          {item.name}
        </IntentLink>
      </div>
      <p className="text-xs text-muted-foreground">
        {item.entityType === "file_folder" ? "Folder" : formatFileSize(item.size)} ·{" "}
        <Timestamp value={item.updatedAt} />
      </p>
      <div className="absolute end-4 top-4 z-10">
        <RowActions floating label={`Actions for ${item.name}`}>
          {actions}
        </RowActions>
      </div>
    </BoardCard>
  );
}
