import type { OperatorWorkspace } from "@substrate/contracts/operator";

import { Link } from "@tanstack/react-router";

import type { ComponentProps } from "react";

import { DirectoryTable } from "@/components/directory/directory-table";
import { Button } from "@/components/ui/button";
// oxlint-disable-next-line no-restricted-imports -- Admin uses an approved lightweight table instead of the web-only AppTable stack.
import { TableCell, TableHead, TableRow } from "@/components/ui/table";
import { ArrowRight } from "lucide-react";

export function OrganizationsTable({
  organizations,
  ...table
}: Omit<
  ComponentProps<typeof DirectoryTable>,
  "name" | "columns" | "columnCount" | "children" | "empty"
> & {
  organizations: OperatorWorkspace[];
}) {
  return (
    <DirectoryTable
      {...table}
      name="organizations"
      columnCount={3}
      empty={organizations.length === 0}
      columns={
        <>
          <TableHead scope="col">Organization</TableHead>
          <TableHead scope="col" columnWidth="w-56">
            Slug
          </TableHead>
          <TableHead scope="col" columnWidth="fit" data-align="end" pinnedEnd>
            Actions
          </TableHead>
        </>
      }
    >
      {organizations.map((organization) => (
        <TableRow key={organization.id}>
          <TableCell>
            <Link
              to="/organizations/$organizationId"
              params={{ organizationId: organization.id }}
              className="block max-w-xs truncate font-medium underline-offset-4 hover:underline"
              title={organization.name}
            >
              {organization.name}
            </Link>
            <p className="max-w-xs truncate text-xs text-muted-foreground" title={organization.id}>
              {organization.id}
            </p>
          </TableCell>
          <TableCell>
            <span
              className="block max-w-56 truncate text-muted-foreground"
              title={organization.slug}
            >
              {organization.slug}
            </span>
          </TableCell>
          <TableCell data-align="end" data-controls="" pinnedEnd>
            <Button asChild variant="outline" size="sm">
              <Link
                to="/organizations/$organizationId"
                params={{ organizationId: organization.id }}
                aria-label={`Open ${organization.name}`}
              >
                Open
                <ArrowRight aria-hidden="true" data-icon="inline-end" />
              </Link>
            </Button>
          </TableCell>
        </TableRow>
      ))}
    </DirectoryTable>
  );
}
