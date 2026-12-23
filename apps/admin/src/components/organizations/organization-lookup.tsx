import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { useOperator } from "@/components/auth/operator-context";
import { DirectorySearch } from "@/components/directory/directory-search";
import { PageHeader } from "@/components/layout/page-header";
import { PageBody } from "@/components/layout/page-layout/page-body";
import { OrganizationsTable } from "@/components/organizations/organizations-table";
import { organizationLookupQuery } from "@/queries/operator/queries";

export function OrganizationLookup() {
  const operator = useOperator();
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const result = useQuery({
    ...organizationLookupQuery(operator.user.id, query, offset),
    placeholderData: keepPreviousData,
  });
  return (
    <PageBody>
      <PageHeader title="Organizations" description="Manage workspaces, billing, and access." />
      <DirectorySearch
        name="organizations"
        placeholder="Search name, slug, or ID…"
        value={draft}
        filtered={query.length > 0}
        pending={result.isFetching}
        onChange={setDraft}
        onSearch={() => {
          const next = draft.trim();
          setOffset(0);
          if (next === query && offset === 0) void result.refetch();
          else setQuery(next);
        }}
        onClear={() => {
          setDraft("");
          setQuery("");
          setOffset(0);
        }}
      />
      <OrganizationsTable
        organizations={result.data?.organizations ?? []}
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
    </PageBody>
  );
}
