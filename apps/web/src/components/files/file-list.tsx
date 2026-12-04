import type { LibraryRecord } from "@substrate/contracts/files/library";

import { Link, useNavigate } from "@tanstack/react-router";

import { fileIcon, fileSize, fileType } from "./file-presentation";
import { RowAction } from "@/components/layout/actions/row-actions";
import { AppTable, tableLink } from "@/components/table/app-table";
import { createAppColumnHelper } from "@/components/table/table";
import { Timestamp } from "@/components/time/timestamp";
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { filesLink, recordLink } from "@/lib/navigation/record-links";
import { Folder, Info, LockKeyhole } from "lucide-react";

const column = createAppColumnHelper<LibraryRecord>();
const target = (organizationId: string, item: LibraryRecord) =>
  item.entityType === "file_folder"
    ? filesLink(organizationId, item.entityId)
    : recordLink(organizationId, item);
function fileColumns(organizationId: string) {
  return column.columns([
    column.accessor("name", {
      header: "Name",
      meta: { width: "fill" },
      cell: ({ row }) => {
        const Icon = fileIcon(row.original);
        return (
          <Link
            {...target(organizationId, row.original)}
            className={`${tableLink} flex items-center gap-3`}
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-inset text-muted-foreground">
              <Icon aria-hidden="true" className="size-4" />
            </span>
            <span className="truncate">{row.original.name}</span>
          </Link>
        );
      },
    }),
    column.accessor("entityType", {
      header: "Type",
      meta: { width: "w-28", hideBelow: "@3xl" },
      cell: ({ row }) => fileType(row.original),
    }),
    column.accessor("updatedAt", {
      header: "Modified",
      meta: { width: "w-36" },
      cell: ({ row }) => <Timestamp value={row.original.updatedAt} />,
    }),
    column.accessor("size", {
      header: "Size",
      meta: { width: "w-20", align: "end", hideBelow: "@3xl" },
      cell: ({ row }) => fileSize(row.original.size),
    }),
  ]);
}
export function FileList({
  organizationId,
  items,
  loading,
  error,
  onRetry,
  pageIndex,
  hasNextPage,
  onPageChange,
}: {
  organizationId: string;
  items: LibraryRecord[];
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  pageIndex: number;
  hasNextPage: boolean;
  onPageChange: (index: number) => void;
}) {
  const navigate = useNavigate();
  const columns = fileColumns(organizationId);
  return (
    <AppTable
      name="Files"
      columns={columns}
      data={items}
      getRowId={(item) => item.entityId}
      loading={loading}
      error={error}
      onRetry={onRetry}
      empty={{
        title: "A place for your files",
        description: "Upload a file or create a folder.",
        icon: Folder,
      }}
      pagination={{ mode: "server", pageIndex, pageSize: 50, hasNextPage, onPageChange }}
      rowActions={{
        label: (item) => `Details for ${item.name}`,
        render: (item) => (
          <RowAction
            label={`Details for ${item.name}`}
            onClick={() =>
              void navigate({
                to: ".",
                search: (previous) => ({ ...previous, record: item.entityId }),
              })
            }
          >
            <Info aria-hidden="true" />
          </RowAction>
        ),
      }}
      renderMobileRow={(item) => {
        const Icon = fileIcon(item);
        return (
          <Item asChild>
            <Link {...target(organizationId, item)} aria-label={item.name}>
              <ItemMedia variant="icon">
                <Icon aria-hidden="true" />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>{item.name}</ItemTitle>
                <ItemDescription>
                  {item.entityType === "file_folder" ? "Folder" : fileSize(item.size)} ·{" "}
                  <Timestamp value={item.updatedAt} />
                </ItemDescription>
              </ItemContent>
              <LockKeyhole aria-hidden="true" className="size-4 text-muted-foreground" />
            </Link>
          </Item>
        );
      }}
    />
  );
}
