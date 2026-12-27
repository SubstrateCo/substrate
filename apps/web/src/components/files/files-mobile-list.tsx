import type { ComponentProps, ReactNode } from "react";

import { fileIcon, fileLink } from "./file-presentation";
import { FileVideoLink } from "./file-video-link";
import type { FilesGrid } from "./files-grid";
import { Pager } from "@/components/data-table/pagination/table-pagination";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { RowActions } from "@/components/layout/actions/row-actions";
import { IntentLink } from "@/components/links/intent-link";
import { Timestamp } from "@/components/time/timestamp";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { formatFileSize } from "@/lib/files/format-size";
import { recordIntent } from "@/lib/navigation/record-links";

export function FilesMobileList({
  organizationId,
  items,
  loading,
  error,
  onRetry,
  empty,
  pager,
  actions,
}: ComponentProps<typeof FilesGrid>) {
  const initialLoading = loading && !items.length && !error;
  if (!items.length) {
    let notice: ReactNode;
    if (initialLoading) notice = <LoadingState label="Loading files" />;
    else if (error) notice = <ErrorState title="Couldn’t load files" onRetry={onRetry} />;
    else notice = <ContentNotice {...empty} />;
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {notice}
        {pager && <Pager {...pager} />}
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {error && <ErrorState variant="compact" title="Couldn’t load files" onRetry={onRetry} />}
      <ul aria-label="Files" aria-busy={loading} className="divide-y">
        {items.map((item) => {
          const Icon = fileIcon(item);
          return (
            <li key={item.entityId} className="group/row">
              <Item wrap="never">
                <FileVideoLink organizationId={organizationId} item={item}>
                  <ItemMedia variant="icon">
                    <Icon aria-hidden="true" />
                  </ItemMedia>
                </FileVideoLink>
                <IntentLink
                  {...fileLink(organizationId, item)}
                  intent={recordIntent(organizationId, item)}
                  aria-label={item.name}
                  className="min-w-0 flex-1"
                >
                  <ItemContent>
                    <ItemTitle>{item.name}</ItemTitle>
                    <ItemDescription>
                      {item.entityType === "file_folder" ? "Folder" : formatFileSize(item.size)}
                      {" · "}
                      <Timestamp value={item.updatedAt} />
                    </ItemDescription>
                  </ItemContent>
                </IntentLink>
                <ItemActions>
                  <RowActions alwaysVisible label={`Details for ${item.name}`}>
                    {actions(item)}
                  </RowActions>
                </ItemActions>
              </Item>
            </li>
          );
        })}
      </ul>
      {pager && <Pager {...pager} />}
    </div>
  );
}
