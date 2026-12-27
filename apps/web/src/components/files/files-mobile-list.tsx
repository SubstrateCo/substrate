import type { LibraryRecord } from "@substrate/contracts/files/library";

import { useFileInteraction, type FilesViewProps } from "./file-presentation";
import { FileVideoLink } from "./file-video-link";
import { FileGlyph, FileLocation, FileName, FileResultsState, FileSelection } from "./files-list";
import { Pager } from "@/components/data-table/pagination/table-pagination";
import { Timestamp } from "@/components/time/timestamp";
import { Item, ItemActions, ItemContent, ItemMedia } from "@/components/ui/item";
import { formatFileSize } from "@/lib/files/format-size";
import { cn } from "cn";

function MobileFileRow({ item, props }: { item: LibraryRecord; props: FilesViewProps }) {
  const interaction = useFileInteraction(item, props);
  return (
    <li
      {...interaction.handlers}
      className={cn(
        "group/row relative rounded-md hover:bg-row-hover",
        props.selected.has(item.entityId) && "bg-row-selected text-row-selected-foreground",
        interaction.over && "bg-row-highlight ring-2 ring-ring",
      )}
    >
      <Item wrap="never" mediaAlignment="center">
        <FileSelection item={item} props={props} />
        <ItemMedia>
          <FileVideoLink organizationId={props.organizationId} item={item}>
            <FileGlyph item={item} />
          </FileVideoLink>
        </ItemMedia>
        <ItemContent>
          <FileName item={item} props={props} />
          <p className="text-xs text-muted-foreground">
            {item.entityType === "file_folder" ? "Folder" : formatFileSize(item.size)}
            {" · "}
            <Timestamp value={item.updatedAt} />
          </p>
          <FileLocation item={item} props={props} />
        </ItemContent>
        <ItemActions data-file-control>
          <div className="relative z-10">{props.actions(item)}</div>
        </ItemActions>
      </Item>
    </li>
  );
}

export function FilesMobileList(props: FilesViewProps) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3">
      <FileResultsState {...props}>
        <ul aria-label="Files" aria-busy={props.loading}>
          {props.items.map((item) => (
            <MobileFileRow key={item.entityId} item={item} props={props} />
          ))}
        </ul>
      </FileResultsState>
      {props.pager && <Pager {...props.pager} />}
    </div>
  );
}
