import type { LibraryRecord } from "@substrate/contracts/files/library";

import { hasThumbnail, useFileInteraction, type FilesViewProps } from "./file-presentation";
import { FileVideoLink } from "./file-video-link";
import { FileGlyph, FileLocation, FileName, FileResultsState, FileSelection } from "./files-list";
import { fileImageUrl } from "@/api/files/library";
import { Pager } from "@/components/data-table/pagination/table-pagination";
import { Timestamp } from "@/components/time/timestamp";
import { Image } from "@/components/ui/image";
import { Item, ItemActions, ItemContent, ItemMedia } from "@/components/ui/item";
import { formatFileSize } from "@/lib/files/format-size";
import { cn } from "cn";

const grid = "grid grid-cols-2 gap-3 @xl:grid-cols-3 @3xl:grid-cols-4 @6xl:grid-cols-5";

function FileTile({ item, props }: { item: LibraryRecord; props: FilesViewProps }) {
  const interaction = useFileInteraction(item, props);
  const folder = item.entityType === "file_folder";
  return props.actions(
    item,
    <li
      {...interaction.handlers}
      className={cn(
        "group/row relative min-w-0 rounded-lg border bg-surface hover:bg-row-hover",
        props.selected.has(item.entityId) &&
          "border-primary bg-row-selected text-row-selected-foreground",
        interaction.over && "bg-row-highlight ring-2 ring-ring",
      )}
    >
      {folder ? (
        <Item size="xs" wrap="never" mediaAlignment="center">
          <FileSelection item={item} props={props} />
          <ItemMedia>
            <FileGlyph item={item} />
          </ItemMedia>
          <ItemContent>
            <FileName item={item} props={props} />
            <FileLocation item={item} props={props} />
          </ItemContent>
          <ItemActions data-file-control>
            <div className="relative z-10">{props.actions(item)}</div>
          </ItemActions>
        </Item>
      ) : (
        <>
          <div
            className={cn(
              "relative flex items-center justify-center overflow-hidden rounded-t-lg bg-inset",
              hasThumbnail(item) ? "aspect-4/3" : "aspect-video max-h-32",
            )}
          >
            {hasThumbnail(item) ? (
              <Image
                src={fileImageUrl(props.organizationId, item.entityId, item.updatedAt)}
                alt=""
                layout="fill"
                fit="cover"
                fallback={<FileGlyph item={item} size="large" />}
              />
            ) : (
              <FileVideoLink organizationId={props.organizationId} item={item} tile>
                <FileGlyph item={item} size="large" />
              </FileVideoLink>
            )}
            <div className="absolute top-1 left-1 z-20 rounded-md">
              <FileSelection item={item} props={props} />
            </div>
            <div data-file-control className="absolute top-1 right-1 z-20 rounded-md bg-surface/90">
              {props.actions(item)}
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-1 p-3">
            <FileName item={item} props={props} />
            <p className="text-xs text-muted-foreground">
              {formatFileSize(item.size)} · <Timestamp value={item.updatedAt} />
            </p>
            <FileLocation item={item} props={props} />
          </div>
        </>
      )}
    </li>,
  );
}

export function FilesGrid(props: FilesViewProps) {
  const folders = props.items.filter((item) => item.entityType === "file_folder");
  const files = props.items.filter((item) => item.entityType !== "file_folder");
  return (
    <div className="@container flex min-w-0 flex-1 flex-col gap-3">
      <FileResultsState {...props}>
        {!!folders.length && (
          <ul
            aria-label="Folders"
            aria-busy={props.loading}
            className="grid grid-cols-1 gap-2 @xl:grid-cols-2 @3xl:grid-cols-3"
          >
            {folders.map((item) => (
              <FileTile key={item.entityId} item={item} props={props} />
            ))}
          </ul>
        )}
        {!!files.length && (
          <ul aria-label="Files" aria-busy={props.loading} className={grid}>
            {files.map((item) => (
              <FileTile key={item.entityId} item={item} props={props} />
            ))}
          </ul>
        )}
      </FileResultsState>
      {props.pager && <Pager {...props.pager} />}
    </div>
  );
}
