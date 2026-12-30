import {
  filePreviewKind,
  type LibraryRecord,
  type ListLibrary,
} from "@substrate/contracts/files/library";
import { imagePreviewType, videoContentType } from "@substrate/contracts/files/media";

import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";

import type { AppTablePagination } from "@/components/data-table/app-table";
import type { PagerProps } from "@/components/data-table/pagination/table-pagination";
import type { ContentNotice } from "@/components/feedback/content-notice";
import type { FilterField, FilterValue } from "@/components/filters";
import { filesLink, recordLink } from "@/lib/navigation/record-links";
import {
  File,
  Files,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
  Image,
  UserRound,
  Users,
} from "lucide-react";

export const fileViews = [
  { key: "all", label: "All files", icon: Files, search: {} },
  { key: "mine", label: "My files", icon: UserRound, search: { view: "mine" } },
  { key: "shared", label: "Shared with me", icon: Users, search: { view: "shared" } },
] as const;

export type FileKind = NonNullable<ListLibrary["kind"]>;

type FileFilter = "type" | "label";
export const fileFilterFields: FilterField<FileFilter>[] = [
  {
    id: "type",
    label: "Type",
    icon: Files,
    kind: "option",
    options: [
      { value: "file", label: "Files" },
      { value: "folder", label: "Folders" },
    ],
  },
];

export const fileFilterValue = (kind?: FileKind, labelIds?: string[]): FilterValue<FileFilter> => ({
  ...(kind && { type: { operator: "is", values: [kind] } }),
  ...(labelIds && { label: { operator: "is", values: labelIds } }),
});

export function fileKindFromFilterValue(value: FilterValue<FileFilter>): FileKind | undefined {
  const kind = value.type?.values[0];
  return kind === "file" || kind === "folder" ? kind : undefined;
}

export const fileLink = (
  organizationId: string,
  item: LibraryRecord,
  view: ListLibrary["view"] = "all",
) =>
  item.entityType === "file_folder"
    ? fileFolderLink(organizationId, item.entityId, view)
    : recordLink(organizationId, item);

export function fileFolderLink(
  organizationId: string,
  folderId: string,
  view: ListLibrary["view"],
) {
  const link = filesLink(organizationId, folderId);
  return { ...link, search: { ...link.search, view } };
}

export type FilesViewProps = {
  organizationId: string;
  items: LibraryRecord[];
  loading: boolean;
  fetching?: boolean;
  error: Error | null;
  onRetry: () => void;
  empty: ComponentProps<typeof ContentNotice>;
  pager?: PagerProps;
  tablePagination?: AppTablePagination;
  actions: (item: LibraryRecord, children?: ReactElement) => ReactNode;
  view: ListLibrary["view"];
  searching: boolean;
  selected: ReadonlySet<string>;
  onSelect: (item: LibraryRecord, range: boolean) => void;
  onDropItem: (item: LibraryRecord, destination: LibraryRecord) => void;
};

export const fileDragType = "application/x-substrate-file";

export function useFileInteraction(item: LibraryRecord, props: FilesViewProps) {
  const [over, setOver] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const start = useRef<{ x: number; y: number } | undefined>(undefined);
  const pressed = useRef(false);
  const cancel = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  const selectionMode = props.selected.size > 0;
  return {
    over,
    handlers: {
      draggable: true,
      onClickCapture: (event: React.MouseEvent<HTMLElement>) => {
        const target = event.target;
        if (!(target instanceof Element) || target.closest("[data-file-control]")) return;
        const modified = event.ctrlKey || event.metaKey || event.shiftKey;
        if (pressed.current || selectionMode || modified) {
          event.preventDefault();
          event.stopPropagation();
          if (!pressed.current) props.onSelect(item, event.shiftKey);
          pressed.current = false;
        }
      },
      onContextMenu: (event: React.MouseEvent<HTMLElement>) => {
        if (pressed.current) event.preventDefault();
      },
      onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
        pressed.current = false;
        if (event.pointerType !== "touch") return;
        if (event.target instanceof Element && event.target.closest("[data-file-control]")) return;
        start.current = { x: event.clientX, y: event.clientY };
        cancel();
        timer.current = setTimeout(() => {
          pressed.current = true;
          props.onSelect(item, false);
        }, 500);
      },
      onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
        if (
          start.current &&
          Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) > 8
        )
          cancel();
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onPointerLeave: cancel,
      onDragStart: (event: React.DragEvent<HTMLElement>) => {
        cancel();
        event.dataTransfer.setData(fileDragType, item.entityId);
        event.dataTransfer.effectAllowed = "move";
      },
      onDragOver: (event: React.DragEvent<HTMLElement>) => {
        if (item.entityType !== "file_folder" || !event.dataTransfer.types.includes(fileDragType))
          return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        setOver(true);
      },
      onDragLeave: (event: React.DragEvent<HTMLElement>) => {
        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        )
          return;
        setOver(false);
      },
      onDrop: (event: React.DragEvent<HTMLElement>) => {
        setOver(false);
        if (!event.dataTransfer.types.includes(fileDragType)) return;
        event.preventDefault();
        event.stopPropagation();
        if (item.entityType !== "file_folder") return;
        const source = props.items.find(
          (candidate) => candidate.entityId === event.dataTransfer.getData(fileDragType),
        );
        if (source && source.entityId !== item.entityId && source.parentFolderId !== item.entityId)
          props.onDropItem(source, item);
      },
    },
  };
}

export function fileIcon(record: LibraryRecord) {
  if (record.entityType === "file_folder") return Folder;
  if (record.contentType === "text/csv" || record.name.toLowerCase().endsWith(".csv"))
    return FileSpreadsheet;
  if (videoContentType(record.contentType, record.name)) return FileVideo;
  if (record.contentType?.startsWith("image/") || hasThumbnail(record)) return Image;
  return record.contentType?.startsWith("text/") ? FileText : File;
}

export function hasThumbnail(record: LibraryRecord) {
  return (
    record.entityType === "file" && filePreviewKind(record.contentType, record.name) === "image"
  );
}

const mediaLabels = {
  "text/plain": "Text",
  "text/markdown": "Markdown",
  "text/csv": "CSV",
  "application/pdf": "PDF",
  "application/json": "JSON",
  "image/png": "PNG",
  "image/jpeg": "JPEG",
  "image/webp": "WebP",
  "image/gif": "GIF",
} as const;

export function fileType(record: LibraryRecord) {
  if (record.entityType === "file_folder") return "Folder";
  if (videoContentType(record.contentType, record.name)) return "Video";
  const type = imagePreviewType(record.contentType, record.name) ?? record.contentType ?? "";
  // SAFETY: the own-property check proves that type names one of the known media types.
  return Object.hasOwn(mediaLabels, type) ? mediaLabels[type as keyof typeof mediaLabels] : "File";
}
