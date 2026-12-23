import type { OperatorDirectoryUser, OperatorUserStatus } from "@substrate/contracts/operator";

import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { useOperator } from "@/components/auth/operator-context";
import { DirectorySearch } from "@/components/directory/directory-search";
import { PageHeader } from "@/components/layout/page-header";
import { PageBody } from "@/components/layout/page-layout/page-body";
import { Button } from "@/components/ui/button";
import { BanUserDialog } from "@/components/users/ban-user-dialog";
import { BulkBanUsersDialog } from "@/components/users/bulk-ban-users-dialog";
import { UserStatusFilter } from "@/components/users/user-status-filter";
import { UsersTable } from "@/components/users/users-table";
import { usersQuery } from "@/queries/operator/queries";

export function UserDirectory() {
  const operator = useOperator();
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [status, setStatus] = useState<OperatorUserStatus>("all");
  const [selected, setSelected] = useState<OperatorDirectoryUser | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkUsers, setBulkUsers] = useState<OperatorDirectoryUser[] | null>(null);
  const result = useQuery({
    ...usersQuery(operator.user.id, query, offset, status),
    placeholderData: keepPreviousData,
  });
  const selectedUsers = (result.data?.users ?? []).filter(
    (user) => selectedIds.has(user.id) && !user.banned && user.id !== operator.user.id,
  );
  return (
    <PageBody>
      <PageHeader title="Users" description="Manage accounts and organization memberships." />
      <DirectorySearch
        name="users"
        placeholder="Search name, email, or ID…"
        value={draft}
        filtered={query.length > 0}
        pending={result.isFetching}
        onChange={setDraft}
        onSearch={() => {
          setSelectedIds(new Set());
          setOffset(0);
          if (query === draft.trim() && offset === 0) void result.refetch();
          else setQuery(draft.trim());
        }}
        onClear={() => {
          setSelectedIds(new Set());
          setDraft("");
          setQuery("");
          setOffset(0);
        }}
      />
      <UserStatusFilter
        value={status}
        onChange={(next) => {
          setStatus(next);
          setOffset(0);
          setSelectedIds(new Set());
        }}
      />
      {selectedUsers.length > 0 && (
        <div
          className="flex flex-wrap items-center gap-2"
          role="region"
          aria-label="Selected users"
        >
          <p className="mr-auto text-sm text-muted-foreground">
            {selectedUsers.length} selected on this page
          </p>
          <Button variant="ghost" onClick={() => setSelectedIds(new Set())}>
            Clear selection
          </Button>
          <Button
            variant="outline"
            disabled={result.isFetching}
            onClick={() => setBulkUsers(selectedUsers)}
          >
            Ban selected users
          </Button>
        </div>
      )}
      <UsersTable
        users={result.data?.users ?? []}
        viewerId={operator.user.id}
        actionsDisabled={result.isPlaceholderData}
        onBan={setSelected}
        selectedIds={selectedIds}
        onSelect={(user) =>
          setSelectedIds((current) => {
            const next = new Set(current);
            if (next.has(user.id)) next.delete(user.id);
            else next.add(user.id);
            return next;
          })
        }
        onSelectPage={(users) => setSelectedIds(new Set(users.map((user) => user.id)))}
        loading={result.isPending}
        fetching={result.isFetching}
        error={result.error}
        onRetry={() => void result.refetch()}
        pagination={
          result.data
            ? {
                total: result.data.total,
                offset: result.data.offset,
                limit: result.data.limit,
                onPage: (next) => {
                  setSelectedIds(new Set());
                  setOffset(next);
                },
              }
            : undefined
        }
      />
      {selected && (
        <BanUserDialog
          key={selected.id}
          user={selected}
          onClose={() => setSelected(null)}
          onBanned={() => {
            setOffset(0);
            setSelectedIds(new Set());
          }}
        />
      )}
      {bulkUsers && (
        <BulkBanUsersDialog
          users={bulkUsers}
          onClose={() => setBulkUsers(null)}
          onBanned={(ids) => {
            if (ids.length > 0) {
              setOffset(0);
              setSelectedIds(new Set());
            }
          }}
        />
      )}
    </PageBody>
  );
}
