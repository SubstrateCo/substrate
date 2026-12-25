import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { useOperator } from "@/components/auth/operator-context";
import { DirectorySearch } from "@/components/directory/directory-search";
import { useDirectorySearch } from "@/components/directory/use-directory-search";
import { PageHeader } from "@/components/layout/page-header";
import { PageBody } from "@/components/layout/page-layout/page-body";
import { OrganizationsTable } from "@/components/organizations/organizations-table";
import { organizationLookupQuery } from "@/queries/operator/queries";

export function OrganizationLookup() {
  const operator = useOperator();
  const directory = useDirectorySearch();
  const result = useQuery({
    ...organizationLookupQuery(operator.user.id, directory.query, directory.offset),
    placeholderData: keepPreviousData,
  });
  return (
    <PageBody>
      <PageHeader title="Organizations" description="Manage workspaces, billing, and access." />
      <DirectorySearch
        name="organizations"
        placeholder="Search name, slug, or ID…"
        value={directory.draft}
        filtered={directory.filtered}
        pending={result.isFetching}
        onChange={directory.setDraft}
        onSearch={() => directory.search(() => void result.refetch())}
        onClear={directory.clear}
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
                onPage: directory.page,
              }
            : undefined
        }
      />
    </PageBody>
  );
}
