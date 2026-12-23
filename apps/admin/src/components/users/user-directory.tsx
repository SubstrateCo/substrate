import type { OperatorDirectoryUser } from "@substrate/contracts/operator";

import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { useOperator } from "@/components/auth/operator-context";
import { DirectorySearch } from "@/components/directory/directory-search";
import { PageHeader } from "@/components/layout/page-header";
import { PageBody } from "@/components/layout/page-layout/page-body";
import { BanUserDialog } from "@/components/users/ban-user-dialog";
import { UsersTable } from "@/components/users/users-table";
import { usersQuery } from "@/queries/operator/queries";

export function UserDirectory() {
  const operator = useOperator();
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<OperatorDirectoryUser | null>(null);
  const result = useQuery({
    ...usersQuery(operator.user.id, query, offset),
    placeholderData: keepPreviousData,
  });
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
          setOffset(0);
          if (query === draft.trim() && offset === 0) void result.refetch();
          else setQuery(draft.trim());
        }}
        onClear={() => {
          setDraft("");
          setQuery("");
          setOffset(0);
        }}
      />
      <UsersTable
        users={result.data?.users ?? []}
        viewerId={operator.user.id}
        actionsDisabled={result.isPlaceholderData}
        onBan={setSelected}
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
                onPage: setOffset,
              }
            : undefined
        }
      />
      {selected && (
        <BanUserDialog key={selected.id} user={selected} onClose={() => setSelected(null)} />
      )}
    </PageBody>
  );
}
