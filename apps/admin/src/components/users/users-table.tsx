import type { OperatorDirectoryUser } from "@substrate/contracts/operator";

import { Link } from "@tanstack/react-router";

import type { ComponentProps } from "react";

import { DirectoryTable } from "@/components/directory/directory-table";
import { Button } from "@/components/ui/button";
// oxlint-disable-next-line no-restricted-imports -- Admin uses an approved lightweight table instead of the web-only AppTable stack.
import { TableCell, TableHead, TableRow } from "@/components/ui/table";
import { Ban, Check, Square, SquareCheck, SquareMinus, UserMinus } from "lucide-react";

export function UsersTable({
  users,
  viewerId,
  actionsDisabled,
  onBan,
  selectedIds,
  onSelect,
  onSelectPage,
  ...table
}: Omit<
  ComponentProps<typeof DirectoryTable>,
  "name" | "columns" | "columnCount" | "children" | "empty"
> & {
  users: OperatorDirectoryUser[];
  viewerId: string;
  actionsDisabled: boolean;
  onBan: (user: OperatorDirectoryUser) => void;
  selectedIds: ReadonlySet<string>;
  onSelect: (user: OperatorDirectoryUser) => void;
  onSelectPage: (users: OperatorDirectoryUser[]) => void;
}) {
  const selectable = users.filter((user) => !user.banned && user.id !== viewerId);
  const selectedCount = selectable.filter((user) => selectedIds.has(user.id)).length;
  const allSelected = selectable.length > 0 && selectedCount === selectable.length;
  let pagePressed: boolean | "mixed" = false;
  let PageSelectionIcon = Square;
  if (allSelected) {
    pagePressed = true;
    PageSelectionIcon = SquareCheck;
  } else if (selectedCount > 0) {
    pagePressed = "mixed";
    PageSelectionIcon = SquareMinus;
  }
  return (
    <DirectoryTable
      {...table}
      name="users"
      columnCount={5}
      empty={users.length === 0}
      columns={
        <>
          <TableHead scope="col" columnWidth="fit">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Select all users on this page"
              aria-pressed={pagePressed}
              disabled={actionsDisabled || selectable.length === 0}
              onClick={() => onSelectPage(allSelected ? [] : selectable)}
            >
              <PageSelectionIcon aria-hidden="true" />
            </Button>
          </TableHead>
          <TableHead scope="col">User</TableHead>
          <TableHead scope="col" columnWidth="w-44">
            Organizations
          </TableHead>
          <TableHead scope="col" columnWidth="w-36">
            Status
          </TableHead>
          <TableHead scope="col" columnWidth="fit" data-align="end" pinnedEnd>
            Actions
          </TableHead>
        </>
      }
    >
      {users.map((person) => (
        <TableRow key={person.id} data-state={selectedIds.has(person.id) ? "selected" : undefined}>
          <TableCell data-controls="">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Select ${person.name}`}
              aria-pressed={selectedIds.has(person.id)}
              disabled={actionsDisabled || person.banned || person.id === viewerId}
              onClick={() => onSelect(person)}
            >
              {selectedIds.has(person.id) ? (
                <SquareCheck aria-hidden="true" />
              ) : (
                <Square aria-hidden="true" />
              )}
            </Button>
          </TableCell>
          <TableCell>
            <p className="max-w-xs truncate font-medium" title={person.id}>
              {person.name}
              {person.id === viewerId && (
                <span className="font-normal text-muted-foreground"> (you)</span>
              )}
            </p>
            <p className="max-w-xs truncate text-xs text-muted-foreground" title={person.email}>
              {person.email}
            </p>
          </TableCell>
          <TableCell>
            {person.memberships.length ? (
              <ul className="space-y-1">
                {person.memberships.map((membership) => (
                  <li key={membership.organizationId}>
                    <Link
                      to="/organizations/$organizationId"
                      params={{ organizationId: membership.organizationId }}
                      className="block max-w-44 truncate font-medium underline-offset-4 hover:underline"
                      title={membership.name}
                    >
                      {membership.name}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      {membership.role
                        .split(",")
                        .map((role) => role.charAt(0).toUpperCase() + role.slice(1))
                        .join(", ")}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <span className="text-xs text-muted-foreground">No memberships</span>
            )}
          </TableCell>
          <TableCell>
            <span className="inline-flex items-center gap-1 rounded-full border bg-surface px-2 py-0.5 text-xs">
              {person.banned ? (
                <Ban aria-hidden="true" className="size-3" />
              ) : (
                <Check aria-hidden="true" className="size-3" />
              )}
              {person.banned ? "Banned" : "Active"}
            </span>
            {person.banned && person.banReason && (
              <p
                className="mt-1 max-w-36 truncate text-xs text-muted-foreground"
                title={person.banReason}
              >
                {person.banReason}
              </p>
            )}
          </TableCell>
          <TableCell data-align="end" data-controls="" pinnedEnd>
            {!person.banned && (
              <Button
                variant="outline"
                size="sm"
                aria-label={`Ban ${person.name}`}
                disabled={actionsDisabled || person.id === viewerId}
                onClick={() => onBan(person)}
              >
                <UserMinus aria-hidden="true" data-icon="inline-start" />
                Ban user
              </Button>
            )}
          </TableCell>
        </TableRow>
      ))}
    </DirectoryTable>
  );
}
