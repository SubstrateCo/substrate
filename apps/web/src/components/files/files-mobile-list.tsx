import type { LibraryRecord } from "@substrate/contracts/files/library";

import { useFileInteraction, type FilesViewProps } from "./file-presentation";
import { FileItem, FileResultsState } from "./files-list";
import { Pager } from "@/components/data-table/pagination/table-pagination";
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
      <FileItem item={item} props={props} />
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
